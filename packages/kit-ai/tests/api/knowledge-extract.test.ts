/**
 * Knowledge-fact extraction (D43) against real Postgres, with a scripted `FakeChatClient` as the
 * model: when `knowledge.extract` is enqueued (flag, registered types, a text that changed — never
 * the unchanged upsert or a dedupe), the verifier, dates resolved against the document's date,
 * every row of the state table, validity → superseded, entity resolution (a registered resolver's
 * row, a staging entity, a possible match), tenant isolation, the daily cap's delayed re-enqueue,
 * re-extraction replacing a document's facts while a person's decisions on them survive, and the
 * `entity.changed { entity: 'knowledge' }` nudge a run sends (and the badge count to its reviewers). The pure halves are
 * `tests/config/knowledge-extraction.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { aiUsage } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { contracts } from '@kit-app/shared/contracts'
import type { JobEnvelope } from '@kit-app/shared/jobs'
import { preferredFact } from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import type { JobContext } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { EMPTY_PLATFORM } from '@rocketflare/kit-core/platform/types'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  stubs,
  type TestEnv,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { handleDocumentIndex } from '../../src/knowledge/documents/document-index'
import { ingestText } from '../../src/knowledge/documents/ingest'
import {
  extractDocumentFacts,
  type FactCandidate,
} from '../../src/knowledge/facts/internal/extract'
import type { ReviewReader } from '../../src/knowledge/facts/internal/facts-read'
import type {
  EntityQuestion,
  JudgeAnswer,
  KnowledgeJudge,
  ValueQuestion,
} from '../../src/knowledge/facts/internal/judge'
import { overrideKnowledgeEntityTypesForTests } from '../../src/knowledge/facts/internal/registry'
import { reviewFact } from '../../src/knowledge/facts/internal/review'
import { handleKnowledgeExtract } from '../../src/knowledge/facts/knowledge-extract'
import type { EntityTypeRegistration } from '../../src/knowledge/facts/types'
import { valueKey } from '../../src/knowledge/facts/values'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import {
  overrideResolveChatForTests,
  overrideResolveDecisionsForTests,
} from '../../src/models/internal/resolve'
import {
  documents,
  knowledgeEntities,
  knowledgeFacts,
  knowledgeValueJudgements,
} from '../../src/schema'

const state: {
  client: FakeChatClient | null
  types: EntityTypeRegistration[]
  resolved: { name: string; tenantId: string }[]
} = { client: null, types: [], resolved: [] }

overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    source: 'tenant',
    billedToPlatform: false,
    maxOutputTokens: 4096,
  }
})

// No decision engine unless a test passes its own judge: the literal rules decide.
overrideResolveDecisionsForTests(async () => {
  throw new AiNotConfiguredError('chat')
})

overrideKnowledgeEntityTypesForTests(() => state.types)

const db = setupTestDatabase()

const customer: EntityTypeRegistration = {
  type: 'crm.customer',
  label: 'Customer',
  facts: z.object({
    monthly_fee_gbp: z.number().describe('Monthly fee in pounds'),
    visit_day: z.string().describe('Day of the routine visit'),
    contract_renewal_date: z.iso.date().describe('When the contract renews'),
    primary_contact: z.string().describe('Main contact person'),
  }),
}

/** A domain type whose rows come from a registered resolver (as a table-backed type would). */
const account: EntityTypeRegistration = {
  type: 'crm.account',
  label: 'Account',
  facts: z.object({ monthly_fee_gbp: z.number() }),
  resolve: async (name, scope) => {
    state.resolved.push({ name, tenantId: scope.access.tenantId })
    return name.toLowerCase().includes('harbour view')
      ? [{ id: 'acct-42', label: 'Harbour View Dental', score: 0.95 }]
      : []
  },
}

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as JobContext['logger']
}

/** The model answers every section with these candidates. */
function model(...turns: Partial<FactCandidate>[][]) {
  state.client = new FakeChatClient(
    turns.map(facts => ({
      toolUses: [
        {
          name: 'submit_facts',
          input: {
            facts: facts.map(f => ({
              entityType: 'crm.customer',
              entityName: 'Harbour View Dental',
              confidence: 0.95,
              ...f,
            })),
          },
        },
      ],
    }))
  )
  return state.client
}

let env: TestEnv
let cfg: ReturnType<typeof loadConfig>

beforeEach(() => {
  env = createTestEnv()
  cfg = loadConfig(env)
  state.client = null
  state.types = [customer, account]
  state.resolved = []
})

async function world(options: { flag?: boolean } = {}) {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  if (options.flag !== false) {
    await setTenantOverride(db, contracts, 'knowledge-facts', tenant.id, true, user.id)
  }
  return { tenantId: tenant.id, userId: user.id }
}

async function addDoc(
  w: { tenantId: string; userId: string },
  text: string,
  options: { date?: string; origin?: 'upload' | 'integration'; title?: string } = {}
) {
  const { document } = await ingestText(
    db,
    cfg,
    testPlatform(env),
    {
      tenantId: w.tenantId,
      userId: w.userId,
      title: options.title ?? 'A document',
      text,
      origin: options.origin,
    },
    { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
  )
  if (options.date) {
    const at = new Date(`${options.date}T09:00:00Z`)
    await db
      .update(documents)
      .set({ createdAt: at, writtenAt: at })
      .where(and(eq(documents.id, document.id), eq(documents.tenantId, w.tenantId)))
  }
  return document.id
}

const extract = (w: { tenantId: string }, documentId: string, extra = {}) =>
  extractDocumentFacts(
    db,
    cfg,
    testPlatform(env),
    testHost,
    { tenantId: w.tenantId, documentId },
    { jobs: testPlatform(env).jobs, ...extra }
  )

const factsOf = (tenantId: string, documentId?: string) =>
  db
    .select()
    .from(knowledgeFacts)
    .where(
      documentId
        ? and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.documentId, documentId))
        : eq(knowledgeFacts.tenantId, tenantId)
    )

const extractMessages = (e: TestEnv) =>
  stubs(e).queue.messages.filter(m => (m.body as JobEnvelope).type === 'knowledge.extract')

const HVD = `# Harbour View Dental — maintenance contract

4.2 Monthly Fee: £285 per month, ex VAT.
Routine visits take place on Tuesdays.
This agreement renews on 31 January 2027.`

describe('enqueue: only for a changed text, with the flag and a registered type', () => {
  it('enqueues after an inline index when the tenant has the flag', async () => {
    const w = await world()
    const id = await addDoc(w, HVD)
    const [message] = extractMessages(env)
    expect(message?.body).toMatchObject({
      type: 'knowledge.extract',
      payload: { tenantId: w.tenantId, documentId: id },
    })
    const doc = await db.query.documents.findFirst({ where: eq(documents.id, id) })
    const body = message?.body as (JobEnvelope & { payload: { contentHash?: string } }) | undefined
    expect(body?.payload.contentHash).toBe(doc?.contentHash)
  })

  it('does not enqueue with the flag off (the default) or with no entity types', async () => {
    const off = await world({ flag: false })
    await addDoc(off, HVD)
    expect(extractMessages(env)).toHaveLength(0)
    state.types = []
    const none = await world()
    await addDoc(none, `${HVD}\n\nno types`)
    expect(extractMessages(env)).toHaveLength(0)
  })

  it('does not enqueue for an unchanged upsert or a dedupe', async () => {
    const w = await world()
    const ingest = (text: string, source: string, externalId?: string) =>
      ingestText(
        db,
        cfg,
        testPlatform(env),
        { tenantId: w.tenantId, userId: w.userId, title: 't', text, source, externalId },
        { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
      )
    await ingest(HVD, 'crm', 'item-1')
    expect(extractMessages(env)).toHaveLength(1)
    const unchanged = await ingest(HVD, 'crm', 'item-1')
    expect(unchanged.mode).toBe('unchanged')
    expect(extractMessages(env)).toHaveLength(1)
    await ingest(HVD, 'paste') // a plain ingest: new text for this source…
    expect(extractMessages(env)).toHaveLength(2)
    const dup = await ingest(HVD, 'paste') // …and the same again is a dedupe
    expect(dup.deduplicated).toBe(true)
    expect(extractMessages(env)).toHaveLength(2)
    await ingest(`${HVD}\nChanged.`, 'crm', 'item-1')
    expect(extractMessages(env)).toHaveLength(3)
  })

  it('a queued index enqueues afterwards unless the producer said the text is unchanged', async () => {
    const w = await world()
    const id = await addDoc(w, HVD)
    stubs(env).queue.clear()
    const ctx: JobContext = {
      env,
      config: cfg,
      logger: fakeLogger(),
      db,
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      actor: systemActor(KIT_UNIT_IDS.core),
    }
    await handleDocumentIndex(
      buildJobEnvelope({
        type: 'document.index',
        payload: { tenantId: w.tenantId, documentId: id, skipExtraction: true },
      }) as never,
      ctx
    )
    expect(extractMessages(env)).toHaveLength(0)
    await handleDocumentIndex(
      buildJobEnvelope({
        type: 'document.index',
        payload: { tenantId: w.tenantId, documentId: id },
      }) as never,
      ctx
    )
    expect(extractMessages(env)).toHaveLength(1)
  })

  it('the job re-checks the gates: flag off, no types, a changed text are skipped', async () => {
    const w = await world({ flag: false })
    const id = await addDoc(w, HVD)
    model([{ key: 'visit_day', value: 'Tuesday', quote: 'Routine visits take place on Tuesdays' }])
    expect(await extract(w, id)).toMatchObject({ status: 'skipped', reason: 'feature_off' })
    await setTenantOverride(db, contracts, 'knowledge-facts', w.tenantId, true, w.userId)
    state.types = []
    expect(await extract(w, id)).toMatchObject({ status: 'skipped', reason: 'no_entity_types' })
    state.types = [customer]
    const report = await extractDocumentFacts(db, cfg, testPlatform(env), testHost, {
      tenantId: w.tenantId,
      documentId: id,
      contentHash: 'not-the-current-hash',
    })
    expect(report).toMatchObject({ status: 'skipped', reason: 'content_changed' })
    expect(state.client?.calls ?? []).toHaveLength(0)
  })
})

describe('the pass: prompt, verifier, values, dates, provenance', () => {
  it('drops a quote that is not verbatim and stores the span of the one that is', async () => {
    const w = await world()
    const id = await addDoc(w, HVD, { date: '2026-02-03' })
    const client = model([
      { key: 'monthly_fee_gbp', value: '£285', quote: '4.2 Monthly Fee: £285 per month, ex VAT.' },
      { key: 'visit_day', value: 'Tuesday', quote: 'Visits are every Tuesday' },
    ])
    const report = await extract(w, id)
    expect(report).toMatchObject({
      status: 'extracted',
      candidates: 2,
      dropped: { quote_not_found: 1 },
    })
    const [fact] = await factsOf(w.tenantId, id)
    const doc = await db.query.documents.findFirst({ where: eq(documents.id, id) })
    expect(fact).toMatchObject({
      key: 'monthly_fee_gbp',
      value: 285,
      valueText: '285',
      state: 'accepted',
      sourceKind: 'upload',
    })
    expect(doc?.content?.slice(fact?.charStart ?? 0, fact?.charEnd ?? 0)).toBe(fact?.quote)
    expect(fact?.chunkId).not.toBeNull()
    expect(fact?.observedAt.toISOString()).toBe('2026-02-03T09:00:00.000Z')
    // The prompt: the registered prompt key, the types' schemas with descriptions, the doc date.
    const call = client.calls[0]
    expect(call?.toolChoice).toEqual({ type: 'tool', name: 'submit_facts' })
    const user = JSON.stringify(call?.messages)
    expect(user).toContain('monthly_fee_gbp')
    expect(user).toContain('Monthly fee in pounds')
    expect(user).toContain('2026-02-03 (Tuesday)')
    // Metered as knowledge.extraction.
    const usage = await db.select().from(aiUsage).where(eq(aiUsage.tenantId, w.tenantId))
    expect(usage.map(u => u.feature)).toContain('knowledge.extraction')
  })

  it('resolves dates in code against the document date; an unreadable one drops the fact', async () => {
    const w = await world()
    const id = await addDoc(w, `${HVD}\nFiona Marsh is the contact from next Monday.`, {
      date: '2026-05-18',
    })
    model([
      {
        key: 'contract_renewal_date',
        value: '31 January 2027',
        quote: 'This agreement renews on 31 January 2027.',
      },
      {
        key: 'primary_contact',
        value: 'Fiona Marsh',
        validFrom: 'next Monday',
        quote: 'Fiona Marsh is the contact from next Monday.',
      },
      {
        key: 'visit_day',
        value: 'Tuesday',
        validFrom: 'when the builders leave',
        quote: 'Routine visits take place on Tuesdays.',
      },
    ])
    const report = await extract(w, id)
    expect(report.dropped).toEqual({ bad_date: 1 })
    const facts = await factsOf(w.tenantId, id)
    expect(facts.find(f => f.key === 'contract_renewal_date')?.value).toBe('2027-01-31')
    expect(facts.find(f => f.key === 'primary_contact')?.validFrom?.toISOString()).toBe(
      '2026-05-25T00:00:00.000Z'
    )
  })

  it('takes trust and the reviewer from the document: an integration names its reviewer', async () => {
    const w = await world()
    const { user: connector } = await createTestTenantWithUser(db, 'owner')
    const { document } = await ingestText(
      db,
      cfg,
      testPlatform(env),
      {
        tenantId: w.tenantId,
        userId: null,
        title: 'Synced',
        text: HVD,
        origin: 'integration',
        reviewerUserId: connector.id,
      },
      { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
    )
    model([
      { key: 'monthly_fee_gbp', value: 285, confidence: 0.4, quote: 'Monthly Fee: £285 per month' },
    ])
    await extract(w, document.id)
    const [fact] = await factsOf(w.tenantId, document.id)
    expect(fact).toMatchObject({
      sourceKind: 'integration',
      state: 'unconfirmed',
      reviewerUserId: connector.id,
    })
  })
})

describe('state against what is held', () => {
  it('same value corroborates (and confirms an unconfirmed one); a different value conflicts', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, confidence: 0.5, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    expect((await factsOf(w.tenantId, a))[0]?.state).toBe('unconfirmed')

    const b = await addDoc(w, `${HVD}\nAgain: £285 per month.`, { date: '2026-03-01' })
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Again: £285 per month.' }])
    await extract(w, b)
    expect((await factsOf(w.tenantId, a))[0]?.state).toBe('accepted')
    expect((await factsOf(w.tenantId, b))[0]?.state).toBe('accepted')

    const c = await addDoc(w, 'Re: HVD direct debit — Harbour View Dental now pay £310 a month.', {
      date: '2026-06-10',
      origin: 'integration',
    })
    model([{ key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }])
    await extract(w, c)
    const all = await factsOf(w.tenantId)
    const newer = all.find(f => f.documentId === c)
    expect(newer?.state).toBe('conflicting')
    expect(new Set(newer?.conflictsWith)).toEqual(
      new Set(all.filter(f => f.documentId !== c).map(f => f.id))
    )
    for (const f of all.filter(f => f.documentId !== c)) {
      expect(f.state).toBe('conflicting')
      expect(f.conflictsWith).toContain(newer?.id)
    }
    // The integration is newest but LESS trusted: the newest upload stays preferred in answers.
    expect(preferredFact(all)?.documentId).toBe(b)
    // All three are about one staging entity.
    expect(new Set(all.map(f => f.entityId)).size).toBe(1)
  })

  it('a newer, as-trusted source is preferred', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental: the fee is now £300 a month.', {
      date: '2026-06-01',
    })
    model([{ key: 'monthly_fee_gbp', value: 300, quote: 'the fee is now £300 a month' }])
    await extract(w, b)
    const all = await factsOf(w.tenantId)
    expect(all.every(f => f.state === 'conflicting')).toBe(true)
    expect(preferredFact(all)?.documentId).toBe(b)
  })

  it('disjoint validity windows are a change over time: the earlier is superseded', async () => {
    const w = await world()
    const a = await addDoc(w, 'Harbour View Dental contact: Helen until 10 July 2026.', {
      date: '2026-06-01',
    })
    model([
      {
        key: 'primary_contact',
        value: 'Helen',
        validTo: '10 July 2026',
        quote: 'contact: Helen until 10 July 2026',
      },
    ])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental: Raj is the contact from 13 July 2026.', {
      date: '2026-07-08',
    })
    model([
      {
        key: 'primary_contact',
        value: 'Raj',
        validFrom: '13 July 2026',
        quote: 'Raj is the contact from 13 July 2026',
      },
    ])
    await extract(w, b)
    const [helen] = await factsOf(w.tenantId, a)
    const [raj] = await factsOf(w.tenantId, b)
    expect(raj).toMatchObject({ state: 'accepted', conflictsWith: [] })
    expect(helen).toMatchObject({ state: 'superseded', supersededById: raj?.id })
  })
  it('two values for one key over one window in one section are a misreading: neither is written', async () => {
    const w = await world()
    const id = await addDoc(
      w,
      'Harbour View Dental — | Monthly fee | £285 | Call-out | £85 |. Contact Helen until 10 July 2026, Raj from 13 July 2026.',
      { date: '2026-06-01' }
    )
    model([
      { key: 'monthly_fee_gbp', value: '£285', quote: '| Monthly fee | £285 |' },
      { key: 'monthly_fee_gbp', value: '£85', quote: '| Call-out | £85 |' },
      // Different windows in one section: a change over time, both kept.
      {
        key: 'primary_contact',
        value: 'Helen',
        validTo: '10 July 2026',
        quote: 'Helen until 10 July 2026',
      },
      {
        key: 'primary_contact',
        value: 'Raj',
        validFrom: '13 July 2026',
        quote: 'Raj from 13 July 2026',
      },
    ])
    const report = await extract(w, id)
    expect(report.dropped).toEqual({ ambiguous: 2 })
    const facts = await factsOf(w.tenantId, id)
    expect(facts.map(f => `${f.key}=${f.valueText}`).sort()).toEqual([
      'primary_contact=Helen',
      'primary_contact=Raj',
    ])
  })
})

describe('entity resolution', () => {
  it('links to a registered resolver’s row, in the extracting tenant', async () => {
    const w = await world()
    const id = await addDoc(w, HVD)
    model([
      { entityType: 'crm.account', key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' },
    ])
    await extract(w, id)
    const [fact] = await factsOf(w.tenantId, id)
    expect(fact).toMatchObject({
      entityKind: 'domain',
      entityType: 'crm.account',
      entityId: 'acct-42',
    })
    expect(state.resolved.every(r => r.tenantId === w.tenantId)).toBe(true)
  })

  it('links a fuller name to a staging entity (as an alias); a near twin becomes a possible match', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([
      {
        key: 'visit_day',
        value: 'Tuesday',
        aliases: ['HVD'],
        quote: 'Routine visits take place on Tuesdays.',
      },
    ])
    await extract(w, a)
    const b = await addDoc(
      w,
      'Harbour View Dental Practice Ltd — visits on Tuesdays. Harbourside Dental Lab — Thursdays.'
    )
    model([
      {
        entityName: 'Harbour View Dental Practice Ltd',
        key: 'visit_day',
        value: 'Tuesday',
        quote: 'visits on Tuesdays',
      },
      {
        entityName: 'Harbourside Dental Lab',
        key: 'visit_day',
        value: 'Thursday',
        quote: 'Harbourside Dental Lab — Thursdays',
      },
    ])
    const report = await extract(w, b)
    expect(report).toMatchObject({ entitiesCreated: 1, possibleMatches: 1 })
    const entities = await db
      .select()
      .from(knowledgeEntities)
      .where(eq(knowledgeEntities.tenantId, w.tenantId))
    const hvd = entities.find(e => e.name === 'Harbour View Dental')
    expect(hvd?.aliases).toEqual(
      expect.arrayContaining(['HVD', 'Harbour View Dental Practice Ltd'])
    )
    const twin = entities.find(e => e.name === 'Harbourside Dental Lab')
    expect(twin?.possibleMatches?.map(c => c.id)).toEqual([hvd?.id])
    expect(twin?.reviewerUserId).toBe(w.userId)
    // The twin's fact is on the twin, so it does not conflict with HVD's Tuesday.
    const facts = await factsOf(w.tenantId)
    expect(facts.every(f => f.state === 'accepted')).toBe(true)
  })

  it('never resolves across tenants', async () => {
    const other = await world()
    const o = await addDoc(other, HVD)
    model([{ key: 'monthly_fee_gbp', value: 999, quote: 'Monthly Fee: £285' }])
    // A fact the OTHER tenant holds (value deliberately different).
    await extract(other, o)
    const w = await world()
    const id = await addDoc(w, HVD)
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    const report = await extract(w, id)
    expect(report.entitiesCreated).toBe(1)
    const [mine] = await factsOf(w.tenantId, id)
    const [theirs] = await factsOf(other.tenantId, o)
    expect(mine?.state).toBe('accepted')
    expect(mine?.entityId).not.toBe(theirs?.entityId)
    expect(theirs?.state).toBe('accepted')
  })
})

describe('cost, retries and re-extraction', () => {
  it('at the daily cap the job re-enqueues itself for the next UTC day and does nothing else', async () => {
    const capped = createTestEnv({ KNOWLEDGE_TENANT_DAILY_COST_USD: '0.01' } as never)
    const cappedCfg = loadConfig(capped)
    const w = await world()
    const id = await addDoc(w, HVD)
    await db.insert(aiUsage).values({
      tenantId: w.tenantId,
      feature: 'knowledge.extraction',
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      inputTokens: 1,
      outputTokens: 1,
      costMicrocents: 5_000_000, // $0.05
    })
    const client = model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    const ctx: JobContext = {
      env: capped,
      config: cappedCfg,
      logger: fakeLogger(),
      db,
      platform: testPlatform(capped),
      units: kit.units,
      contracts: kit.contracts,
      actor: systemActor(KIT_UNIT_IDS.core),
    }
    await handleKnowledgeExtract(
      buildJobEnvelope({
        type: 'knowledge.extract',
        payload: { tenantId: w.tenantId, documentId: id },
      }) as never,
      ctx
    )
    const [again] = extractMessages(capped)
    expect(again?.body).toMatchObject({ payload: { tenantId: w.tenantId, documentId: id } })
    const delay = (again?.options as { delaySeconds?: number } | undefined)?.delaySeconds ?? 0
    expect(delay).toBeGreaterThan(0)
    expect(delay).toBeLessThanOrEqual(12 * 3600)
    expect(client.calls).toHaveLength(0)
    expect(await factsOf(w.tenantId, id)).toHaveLength(0)
  })

  it('re-extracting a document replaces its facts and undoes the conflicts they caused', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental now pay £310 a month.', { date: '2026-06-10' })
    model([{ key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }])
    await extract(w, b)
    expect((await factsOf(w.tenantId, a))[0]?.state).toBe('conflicting')
    // B is extracted again and this time the model reads no fee from it.
    model([{ key: 'visit_day', value: 'Tuesday', quote: 'Harbour View Dental now pay' }])
    const report = await extract(w, b)
    expect(report.replaced).toBe(1)
    const [onlyB] = await factsOf(w.tenantId, b)
    expect(onlyB?.key).toBe('visit_day')
    expect((await factsOf(w.tenantId, a))[0]).toMatchObject({
      state: 'accepted',
      conflictsWith: [],
    })
  })

  it('a model that never answers validly skips the section, not the document', async () => {
    const w = await world()
    const id = await addDoc(w, HVD)
    state.client = new FakeChatClient([{ text: 'no tool call' }])
    const report = await extract(w, id)
    expect(report).toMatchObject({ status: 'extracted', failedSections: 1 })
    expect(state.client.calls).toHaveLength(2) // callStructuredTool's one retry
  })
})

describe('a person’s decision survives re-extracting its own document', () => {
  const reader = (w: { tenantId: string; userId: string }): ReviewReader => ({
    scope: { tenantId: w.tenantId, userId: w.userId, groupIds: [], bypass: true },
    userId: w.userId,
    canManage: true,
  })

  it('a confirmed fact read again keeps its row, its confirmation and a fresh citation', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, confidence: 0.5, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const [before] = await factsOf(w.tenantId, a)
    expect(before?.state).toBe('unconfirmed')
    await reviewFact(db, reader(w), before?.id ?? '', { action: 'confirm' })
    const confirmedAt = (await factsOf(w.tenantId, a))[0]?.confirmedAt

    model([{ key: 'monthly_fee_gbp', value: 285, confidence: 0.4, quote: '£285 per month' }])
    const report = await extract(w, a)
    expect(report).toMatchObject({ decisionsKept: 1, replaced: 0, factIds: [before?.id] })
    const [after] = await factsOf(w.tenantId, a)
    expect(after).toMatchObject({
      id: before?.id,
      state: 'accepted',
      confirmedBy: w.userId,
      quote: '£285 per month',
      confidence: 0.4,
    })
    expect(confirmedAt).toBeInstanceOf(Date)
    expect(after?.confirmedAt?.getTime()).toBe(confirmedAt?.getTime())
  })

  it('a confirmed value re-read in other words keeps its decision when the pair was judged the same', async () => {
    const w = await world()
    const a = await addDoc(w, `${HVD}\nMain contact: Marcus Bell.`, { date: '2026-02-03' })
    model([{ key: 'primary_contact', value: 'Marcus Bell', quote: 'Main contact: Marcus Bell.' }])
    await extract(w, a)
    const [before] = await factsOf(w.tenantId, a)
    await reviewFact(db, reader(w), before?.id ?? '', { action: 'confirm' })
    // A decision model already said these two readings are one value.
    const [x, y] = [valueKey('Marcus Bell'), valueKey('Mr M. Bell')].sort()
    await db.insert(knowledgeValueJudgements).values({
      tenantId: w.tenantId,
      entityKind: before?.entityKind ?? 'staging',
      entityType: before?.entityType ?? 'crm.customer',
      entityId: before?.entityId ?? '',
      key: 'primary_contact',
      valueA: x ?? '',
      valueB: y ?? '',
      verdict: 'same',
      confidence: 0.95,
      method: 'llm_self_report',
      model: 'fake-judge',
    })

    model([{ key: 'primary_contact', value: 'Mr M. Bell', quote: 'Main contact: Marcus Bell.' }])
    const report = await extract(w, a)
    expect(report).toMatchObject({ decisionsKept: 1, factIds: [before?.id] })
    expect((await factsOf(w.tenantId, a))[0]).toMatchObject({
      id: before?.id,
      confirmedBy: w.userId,
      valueText: 'Mr M. Bell',
    })
  })

  it('a replace survives re-reading either side: one was right until the other', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    const fee285 = { key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }
    model([fee285])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental now pay £310 a month.', { date: '2026-06-10' })
    const fee310 = { key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }
    model([fee310])
    await extract(w, b)
    const [now] = await factsOf(w.tenantId, b)
    await reviewFact(db, reader(w), now?.id ?? '', { action: 'replace', since: '2026-06-01' })
    const settled = async () => {
      const [was] = await factsOf(w.tenantId, a)
      const [is] = await factsOf(w.tenantId, b)
      expect(was).toMatchObject({ state: 'superseded', supersededById: now?.id, conflictsWith: [] })
      expect(is).toMatchObject({
        id: now?.id,
        state: 'accepted',
        validFrom: new Date('2026-06-01T00:00:00Z'),
        conflictsWith: [],
      })
    }
    await settled()
    // Neither text gives a date, so without the person's own the disagreement would be back.
    model([fee285])
    expect((await extract(w, a)).decisionsKept).toBe(1)
    await settled()
    model([fee310])
    expect((await extract(w, b)).decisionsKept).toBe(1)
    await settled()
  })

  it('a prefer survives re-reading either side: the loser stays rejected, the winner confirmed', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    const fee285 = { key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }
    model([fee285])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental now pay £310 a month.', { date: '2026-06-10' })
    const fee310 = { key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }
    model([fee310])
    await extract(w, b)
    const [winner] = await factsOf(w.tenantId, b)
    await reviewFact(db, reader(w), winner?.id ?? '', { action: 'prefer' })
    expect((await factsOf(w.tenantId, a))[0]?.state).toBe('rejected')

    // The loser's document again: without the carry-over it would come back `conflicting`.
    model([fee285])
    expect((await extract(w, a)).decisionsKept).toBe(1)
    // …and the winner's: still confirmed, no new conflict with the rejected side.
    model([fee310])
    expect((await extract(w, b)).decisionsKept).toBe(1)
    const [loser] = await factsOf(w.tenantId, a)
    const [kept] = await factsOf(w.tenantId, b)
    expect(loser).toMatchObject({ state: 'rejected', conflictsWith: [] })
    expect(kept).toMatchObject({
      id: winner?.id,
      state: 'accepted',
      confirmedBy: w.userId,
      conflictsWith: [],
    })
  })

  it('a decided fact the new text no longer states is deleted with the rest', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, confidence: 0.5, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const [fact] = await factsOf(w.tenantId, a)
    await reviewFact(db, reader(w), fact?.id ?? '', { action: 'reject' })
    await db.update(documents).set({ contentHash: 'new text' }).where(eq(documents.id, a))
    model([{ key: 'visit_day', value: 'Tuesday', quote: 'Routine visits take place on Tuesdays' }])
    const report = await extract(w, a)
    expect(report).toMatchObject({ decisionsKept: 0, replaced: 1 })
    const facts = await factsOf(w.tenantId, a)
    expect(facts.map(f => f.key)).toEqual(['visit_day'])
  })

  it('keeps a decided fact when a section failed: an incomplete reading is no evidence', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, confidence: 0.5, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const [fact] = await factsOf(w.tenantId, a)
    await reviewFact(db, reader(w), fact?.id ?? '', { action: 'confirm' })
    state.client = new FakeChatClient([{ text: 'no tool call' }])
    const report = await extract(w, a)
    expect(report).toMatchObject({ failedSections: 1, replaced: 0, decisionsKept: 0 })
    expect(await factsOf(w.tenantId, a)).toEqual([
      expect.objectContaining({ id: fact?.id, state: 'accepted', confirmedBy: w.userId }),
    ])
  })
})

describe('the nudge', () => {
  const knowledgeNudges = (tenantId: string) =>
    stubs(env)
      .hub.broadcasts.filter(b => b.tenantId === tenantId)
      .map(b => ({
        method: b.args[0],
        to: b.args.length > 2 ? b.args[1] : undefined,
        event: b.args.at(-1) as { type: string; payload?: unknown },
      }))

  it('a run that wrote facts nudges the pages tenant-wide and the badge to its reviewer only, once', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    const realtime = collectingRealtime(testHub(env))
    await extract(w, a, { realtime })
    await realtime.flush()
    expect(knowledgeNudges(w.tenantId)).toEqual([
      {
        method: 'broadcast',
        to: undefined,
        event: expect.objectContaining({
          type: 'entity.changed',
          payload: { entity: 'knowledge' },
        }),
      },
      {
        method: 'broadcastToUsers',
        to: [w.userId],
        event: expect.objectContaining({
          type: 'entity.changed',
          payload: { entity: 'knowledge-review-count' },
        }),
      },
    ])
  })

  it('a run that wrote and removed nothing sends none', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([])
    const realtime = collectingRealtime(testHub(env))
    await extract(w, a, { realtime })
    await realtime.flush()
    expect(knowledgeNudges(w.tenantId)).toEqual([])
  })

  it('the job handler sends it before it returns', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    const job = buildJobEnvelope({
      type: 'knowledge.extract',
      payload: { tenantId: w.tenantId, documentId: a },
    })
    await handleKnowledgeExtract(job as never, {
      env,
      config: cfg,
      logger: fakeLogger(),
      db,
      platform: { ...EMPTY_PLATFORM, realtime: testHub(env) },
      units: kit.units,
      contracts: kit.contracts,
      actor: systemActor(KIT_UNIT_IDS.core),
    })
    expect(knowledgeNudges(w.tenantId).map(n => n.method)).toEqual([
      'broadcast',
      'broadcastToUsers',
    ])
  })
})

describe('the decision model: same value? same entity?', () => {
  /** A judge that answers from scripts and records what it was asked. */
  function scriptedJudge(script: {
    values?: (q: ValueQuestion) => JudgeAnswer<'same' | 'compatible'>
    entities?: (q: EntityQuestion) => JudgeAnswer<string>
  }) {
    const asked = { values: [] as ValueQuestion[], entities: [] as EntityQuestion[] }
    const judge: KnowledgeJudge = {
      engine: async () => ({ method: 'llm_self_report', model: 'fake-judge' }),
      values: async qs => {
        asked.values.push(...qs)
        return qs.map(q => script.values?.(q) ?? null)
      },
      entities: async qs => {
        asked.entities.push(...qs)
        return qs.map(q => script.entities?.(q) ?? null)
      },
    }
    return { judge, asked }
  }
  const verdict = <T>(answer: T) => ({
    answer,
    confidence: 0.95,
    method: 'llm_self_report' as const,
    model: 'fake-judge',
  })

  it('a pair judged the same corroborates instead of conflicting, and is never asked again', async () => {
    const w = await world()
    const a = await addDoc(w, `${HVD}\nMain contact: Marcus Bell.`, { date: '2026-02-03' })
    model([{ key: 'primary_contact', value: 'Marcus Bell', quote: 'Main contact: Marcus Bell.' }])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental: spoke to Marcus about the hedges.', {
      date: '2026-03-01',
    })
    const { judge, asked } = scriptedJudge({ values: () => verdict('compatible') })
    model([{ key: 'primary_contact', value: 'Marcus', quote: 'spoke to Marcus' }])
    const report = await extract(w, b, { judge })
    expect(asked.values).toHaveLength(1)
    expect(asked.values[0]).toMatchObject({
      key: 'primary_contact',
      a: { value: 'Marcus Bell' },
      b: { value: 'Marcus', quote: 'spoke to Marcus' },
    })
    expect(report.judged).toMatchObject({ valuePairs: 1, valuesAgreed: 1 })
    const facts = await factsOf(w.tenantId)
    expect(facts.map(f => f.state)).toEqual(['accepted', 'accepted'])
    expect(facts.every(f => f.conflictsWith.length === 0)).toBe(true)
    const stored = await db
      .select()
      .from(knowledgeValueJudgements)
      .where(eq(knowledgeValueJudgements.tenantId, w.tenantId))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ verdict: 'compatible', method: 'llm_self_report' })

    // Re-reading the document answers from the stored verdict.
    model([{ key: 'primary_contact', value: 'Marcus', quote: 'spoke to Marcus' }])
    await extract(w, b, { judge })
    expect(asked.values).toHaveLength(1)
    expect((await factsOf(w.tenantId)).every(f => f.state === 'accepted')).toBe(true)
  })

  it('an unsure answer keeps the conflict (stored as different); no engine stores nothing', async () => {
    const w = await world()
    const a = await addDoc(w, HVD, { date: '2026-02-03' })
    model([{ key: 'monthly_fee_gbp', value: 285, quote: 'Monthly Fee: £285' }])
    await extract(w, a)
    const b = await addDoc(w, 'Harbour View Dental now pay £310 a month.', { date: '2026-06-10' })
    model([{ key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }])
    await extract(w, b) // the file's default: no engine at all
    expect(
      await db
        .select()
        .from(knowledgeValueJudgements)
        .where(eq(knowledgeValueJudgements.tenantId, w.tenantId))
    ).toHaveLength(0)
    const { judge } = scriptedJudge({ values: () => null })
    model([{ key: 'monthly_fee_gbp', value: 310, quote: 'now pay £310 a month' }])
    await extract(w, b, { judge })
    const facts = await factsOf(w.tenantId)
    expect(facts.map(f => f.state)).toEqual(['conflicting', 'conflicting'])
    const [stored] = await db
      .select()
      .from(knowledgeValueJudgements)
      .where(eq(knowledgeValueJudgements.tenantId, w.tenantId))
    expect(stored).toMatchObject({ verdict: 'different', confidence: 0 })
  })

  it('a mention the judge places on a nearby entity links to it — no new entity, no review item', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([{ key: 'visit_day', value: 'Tuesday', quote: 'Routine visits take place on Tuesdays.' }])
    await extract(w, a)
    const b = await addDoc(w, 'The Quay Street dental practice — £285 a month.')
    const { judge, asked } = scriptedJudge({
      entities: q => (q.candidates[0] ? verdict(q.candidates[0].id) : null),
    })
    model([
      {
        entityName: 'Harbour View practice',
        key: 'monthly_fee_gbp',
        value: 285,
        quote: '£285 a month',
      },
    ])
    const report = await extract(w, b, { judge })
    expect(asked.entities).toHaveLength(1)
    expect(asked.entities[0]?.candidates.map(c => c.name)).toContain('Harbour View Dental')
    expect(asked.entities[0]?.candidates[0]?.facts).toContain('visit_day = Tuesday')
    expect(report).toMatchObject({ entitiesCreated: 0, judged: { entitiesLinked: 1 } })
    const entities = await db
      .select()
      .from(knowledgeEntities)
      .where(eq(knowledgeEntities.tenantId, w.tenantId))
    expect(entities).toHaveLength(1)
    expect(entities[0]?.aliases).toContain('Harbour View practice')
    expect(new Set((await factsOf(w.tenantId)).map(f => f.entityId))).toEqual(
      new Set([entities[0]?.id])
    )
  })

  it('a confident "new" creates the entity without the possible-match item', async () => {
    const w = await world()
    const a = await addDoc(w, HVD)
    model([{ key: 'visit_day', value: 'Tuesday', quote: 'Routine visits take place on Tuesdays.' }])
    await extract(w, a)
    const b = await addDoc(w, 'Harbourside Dental Lab — visits on Thursdays.')
    const { judge } = scriptedJudge({ entities: () => verdict('new') })
    model([
      {
        entityName: 'Harbourside Dental Lab',
        key: 'visit_day',
        value: 'Thursday',
        quote: 'visits on Thursdays',
      },
    ])
    const report = await extract(w, b, { judge })
    expect(report).toMatchObject({
      entitiesCreated: 1,
      possibleMatches: 0,
      judged: { entitiesNew: 1 },
    })
    const twin = await db.query.knowledgeEntities.findFirst({
      where: and(
        eq(knowledgeEntities.tenantId, w.tenantId),
        eq(knowledgeEntities.name, 'Harbourside Dental Lab')
      ),
    })
    expect(twin?.possibleMatches).toBeNull()
  })

  it('an ambiguous section leaves no empty staging entity behind', async () => {
    const w = await world()
    const id = await addDoc(w, 'Brand New Ltd: £100 a month. Brand New Ltd: £200 a month.')
    model([
      { entityName: 'Brand New Ltd', key: 'monthly_fee_gbp', value: 100, quote: '£100 a month' },
      { entityName: 'Brand New Ltd', key: 'monthly_fee_gbp', value: 200, quote: '£200 a month' },
    ])
    const report = await extract(w, id)
    expect(report).toMatchObject({ dropped: { ambiguous: 2 }, entitiesCreated: 0 })
    expect(
      await db.select().from(knowledgeEntities).where(eq(knowledgeEntities.tenantId, w.tenantId))
    ).toHaveLength(0)
  })
})

describe('a key that names an entity (refs)', () => {
  const person: EntityTypeRegistration = {
    type: 'crm.person',
    label: 'Person',
    facts: z.object({ role: z.string().describe('Their job title') }),
  }
  const client: EntityTypeRegistration = {
    type: 'crm.client',
    label: 'Client',
    facts: z.object({ account_manager: z.string().describe('Who manages the account') }),
    refs: { account_manager: 'crm.person' },
  }
  const am = (value: string, quote: string) => ({
    entityType: 'crm.client',
    entityName: 'Quayside Bakery',
    key: 'account_manager',
    value,
    quote,
  })
  const linkToFullName = (): KnowledgeJudge => ({
    engine: async () => ({ method: 'llm_self_report', model: 'fake-judge' }),
    values: async qs => qs.map(() => null),
    entities: async qs =>
      qs.map(q => {
        const full = q.candidates.find(c => c.name === 'Marcus Bell')
        return full
          ? { answer: full.id, confidence: 0.9, method: 'llm_self_report', model: 'fake-judge' }
          : null
      }),
  })

  it('resolves the value to an entity, and two names for one person agree', async () => {
    state.types = [person, client]
    const w = await world()
    const a = await addDoc(w, 'Quayside Bakery — account manager: Marcus Bell.', {
      date: '2026-02-01',
    })
    model([am('Marcus Bell', 'account manager: Marcus Bell')])
    await extract(w, a)
    const b = await addDoc(w, 'Quayside Bakery: Marcus will look after the account.', {
      date: '2026-03-01',
    })
    model([am('Marcus', 'Marcus will look after the account')])
    const report = await extract(w, b, { judge: linkToFullName() })
    expect(report.judged.entitiesLinked).toBe(1)

    const people = await db
      .select()
      .from(knowledgeEntities)
      .where(
        and(eq(knowledgeEntities.tenantId, w.tenantId), eq(knowledgeEntities.type, 'crm.person'))
      )
    expect(people).toHaveLength(1)
    expect(people[0]?.aliases).toContain('Marcus')
    const facts = await factsOf(w.tenantId)
    expect(facts.map(f => f.value).sort()).toEqual(['Marcus', 'Marcus Bell'])
    expect(new Set(facts.map(f => f.valueRef))).toEqual(
      new Set([`staging:crm.person:${people[0]?.id}`])
    )
    expect(facts.every(f => f.state === 'accepted' && f.conflictsWith.length === 0)).toBe(true)

    // A different person is a disagreement.
    const c = await addDoc(w, 'Quayside Bakery — account manager: Sophie Tran.', {
      date: '2026-04-01',
    })
    model([am('Sophie Tran', 'account manager: Sophie Tran')])
    await extract(w, c, { judge: linkToFullName() })
    const after = await factsOf(w.tenantId)
    expect(after.find(f => f.value === 'Sophie Tran')?.state).toBe('conflicting')
  })

  it('without a decision model a short name stays its own (possible-match) person and conflicts', async () => {
    state.types = [person, client]
    const w = await world()
    const a = await addDoc(w, 'Quayside Bakery — account manager: Marcus Bell.', {
      date: '2026-02-01',
    })
    model([am('Marcus Bell', 'account manager: Marcus Bell')])
    await extract(w, a)
    const b = await addDoc(w, 'Quayside Bakery: Marcus will look after the account.', {
      date: '2026-03-01',
    })
    model([am('Marcus', 'Marcus will look after the account')])
    await extract(w, b)
    const facts = await factsOf(w.tenantId)
    expect(facts.map(f => f.state)).toEqual(['conflicting', 'conflicting'])
  })

  it('a ref to an unregistered type, or on a non-string key, does not compose', async () => {
    const { entityTypeIssues } = await import('../../src/knowledge/facts/internal/registry')
    expect(entityTypeIssues([{ owner: 'crm', types: [client] }]).join('\n')).toMatch(
      /names crm\.person, which is not registered/
    )
    const bad: EntityTypeRegistration = {
      ...client,
      facts: z.object({ account_manager: z.number() }),
    }
    expect(entityTypeIssues([{ owner: 'crm', types: [person, bad] }]).join('\n')).toMatch(
      /must be a string/
    )
  })
})
