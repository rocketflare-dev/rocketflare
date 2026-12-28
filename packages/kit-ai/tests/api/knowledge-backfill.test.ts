/**
 * Reading facts from the documents already stored (`POST /api/ai/knowledge/facts/read`, the
 * `knowledge.backfill` job): what counts as unread, that nothing is paid for twice, that one
 * organisation's request leaves another's documents alone, and what a claim ends in.
 */
import { loadConfig } from '@kit-app/config'
import { WORKERS_AI_FACTS_MODEL } from '@rocketflare/kit-contracts/ai/config'
import {
  documentFactsResponseSchema,
  type FactState,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import {
  type KnowledgeSettings,
  knowledgeSettingsSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-settings'
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import { listDocumentsRoute } from '@rocketflare/kit-contracts/routes/documents'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { seedEntity, seedFact } from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { extractDocumentFacts } from '../../src/knowledge/facts/internal/extract'
import { overrideKnowledgeEntityTypesForTests } from '../../src/knowledge/facts/internal/registry'
import {
  BACKFILL_PAGE,
  handleKnowledgeBackfill,
} from '../../src/knowledge/facts/knowledge-backfill'
import type { EntityTypeRegistration } from '../../src/knowledge/facts/types'
import { claimDocuments, claimedDocuments } from '../../src/knowledge/facts/unread'
import { kitKnowledgeUnit } from '../../src/knowledge/unit'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import { documents, knowledgeFacts } from '../../src/schema'

const customer: EntityTypeRegistration = {
  type: 'crm.customer',
  label: 'Customer',
  facts: z.object({ visit_day: z.string() }),
}
let types: EntityTypeRegistration[] = [customer]
overrideKnowledgeEntityTypesForTests(() => types)

const db = setupTestDatabase()
let env = createTestEnv()
let asked = 0
let model: string = WORKERS_AI_FACTS_MODEL

beforeEach(() => {
  env = createTestEnv()
  types = [customer]
  asked = 0
  model = WORKERS_AI_FACTS_MODEL
  overrideResolveChatForTests(async () => {
    asked += 1
    return {
      client: new FakeChatClient([{ toolUses: [{ name: 'submit_facts', input: { facts: [] } }] }]),
      // What the test environment's `AI` binding resolves to.
      provider: 'workers_ai',
      model,
      source: 'platform',
      billedToPlatform: true,
      maxOutputTokens: 4096,
    }
  })
})

/** An organisation whose documents were stored while facts were off, then turned them on. */
async function org(texts: string[], on = true) {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  const ids: string[] = []
  for (const text of texts) {
    const { document } = await ingestText(
      db,
      loadConfig(env),
      testPlatform(env),
      { tenantId: tenant.id, userId: user.id, title: text, text },
      { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
    )
    ids.push(document.id)
  }
  if (on) {
    await setTenantOverride(db, testHost.contracts, 'knowledge-facts', tenant.id, true, user.id)
  }
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  return { tenantId: tenant.id, ids, headers }
}
type Org = Awaited<ReturnType<typeof org>>

const ask = (o: Pick<Org, 'headers'>, e = env, body = {}) =>
  request(
    '/api/ai/knowledge/facts/read',
    { method: 'POST', headers: o.headers },
    { env: e, json: body }
  )
const documentsOf = async (o: Org) =>
  knowledgeSettingsSchema.parse(
    await json(await request('/api/ai/knowledge', { headers: o.headers }, { env }))
  ).facts.documents
const counts = ({ total, unread, waiting }: KnowledgeSettings['facts']['documents']) => ({
  total,
  unread,
  waiting,
})
const reading = async (o: Org) => counts(await documentsOf(o))
const sent = (type: string) =>
  stubs(env)
    .queue.messages.map(m => m.body as JobEnvelope)
    .filter(job => job.type === type)
const backfill = (payload: { tenantId: string; after?: string }) =>
  handleKnowledgeBackfill(
    { type: 'knowledge.backfill', payload } as never,
    { db, platform: testPlatform(env), logger: { info: () => {} } } as never
  )
const extract = (o: Org, documentId: string, cfg = loadConfig(env)) =>
  extractDocumentFacts(
    db,
    cfg,
    testPlatform(env),
    testHost,
    { tenantId: o.tenantId, documentId, unreadOnly: true },
    { jobs: testPlatform(env).jobs }
  )

describe('reading the documents already stored', () => {
  it('claims every unread document once, and queues a reading of each', async () => {
    const mine = await org(['Visits on Monday', 'Visits on Friday'])
    const other = await org(['Theirs'])
    expect(await reading(mine)).toEqual({ total: 2, unread: 2, waiting: 0 })

    const res = await ask(mine)
    expect(res.status).toBe(202)
    const body = (await json(res)) as KnowledgeSettings
    expect(counts(body.facts.documents)).toEqual({ total: 2, unread: 0, waiting: 2 })
    expect((await ask(mine)).status).toBe(202)
    expect(sent('knowledge.backfill')).toHaveLength(1)

    await backfill({ tenantId: mine.tenantId })
    const queued = sent('knowledge.extract').map(j => j.payload as { documentId: string })
    expect(queued.map(p => p.documentId).sort()).toEqual([...mine.ids].sort())
    expect(queued[0]).toMatchObject({ tenantId: mine.tenantId, unreadOnly: true })
    expect(await reading(other)).toEqual({ total: 1, unread: 1, waiting: 0 })
  })

  it('a document read is read once, even with no facts in it, until its text changes', async () => {
    const mine = await org(['Nothing here'])
    const [id] = mine.ids as [string]
    const [before] = await db.select().from(documents).where(eq(documents.id, id))
    await ask(mine)
    expect((await extract(mine, id)).status).toBe('extracted')
    expect(await reading(mine)).toEqual({ total: 1, unread: 0, waiting: 0 })
    const calls = asked
    expect(await extract(mine, id)).toMatchObject({ status: 'skipped', reason: 'already_read' })
    expect(asked).toBe(calls)
    const [after] = await db.select().from(documents).where(eq(documents.id, id))
    expect(after?.updatedAt).toEqual(before?.updatedAt)

    await db.update(documents).set({ contentHash: 'changed' }).where(eq(documents.id, id))
    expect((await reading(mine)).unread).toBe(1)
  })

  it('pages through more documents than one message queues', async () => {
    const mine = await org(['first'])
    const [row] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, mine.ids[0] as string))
    if (!row) throw new Error('no document')
    await db.insert(documents).values(
      Array.from({ length: BACKFILL_PAGE }, (_, i) => {
        const { id: _id, ...rest } = row
        return { ...rest, contentHash: `hash-${i}` }
      })
    )
    await ask(mine)
    await backfill({ tenantId: mine.tenantId })
    const next = sent('knowledge.backfill').at(-1)?.payload as { tenantId: string; after: string }
    expect(next.after).toBeTruthy()
    await backfill(next)
    const ids = sent('knowledge.extract').map(j => (j.payload as { documentId: string }).documentId)
    expect(new Set(ids).size).toBe(BACKFILL_PAGE + 1)
    expect(ids).toHaveLength(BACKFILL_PAGE + 1)
  })

  it('one put off by the daily limit keeps waiting; one that cannot be read is let go', async () => {
    const mine = await org(['Visits on Monday'])
    const [id] = mine.ids as [string]
    await ask(mine)
    const capped = { ...loadConfig(env), KNOWLEDGE_TENANT_DAILY_COST_USD: 0 }
    expect((await extract(mine, id, capped)).status).toBe('paused')
    expect(sent('knowledge.extract').at(-1)?.payload).toMatchObject({ unreadOnly: true })
    expect(await reading(mine)).toMatchObject({ unread: 0, waiting: 1 })
    types = []
    expect((await extract(mine, id)).status).toBe('skipped')
    expect(await reading(mine)).toMatchObject({ unread: 1, waiting: 0 })
  })

  it('a dropped message lets go of what it held, for its own organisation only', async () => {
    const mine = await org(['a', 'b'])
    const other = await org(['c'])
    await ask(mine)
    await ask(other)
    const drop = (type: string, payload: object) =>
      kitKnowledgeUnit.onJobDropped(db, { type, payload } as never)
    await drop('knowledge.extract', { tenantId: mine.tenantId, documentId: mine.ids[0] })
    expect(await reading(mine)).toMatchObject({ unread: 1, waiting: 1 })
    await drop('knowledge.backfill', { tenantId: mine.tenantId })
    expect(await reading(mine)).toMatchObject({ unread: 2, waiting: 0 })
    expect(await reading(other)).toMatchObject({ unread: 0, waiting: 1 })
  })
})

describe('who may, and when', () => {
  it('a member 403, facts off 404, no chat model 503: nothing is claimed', async () => {
    const mine = await org(['a'], false)
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, mine.tenantId, 'member')
    const headers = sessionCookieHeader(await createTestSession(db, member.id, mine.tenantId))
    expect((await ask({ headers })).status).toBe(403)

    const off = await ask(mine)
    expect(off.status).toBe(404)
    expect(await json(off)).toMatchObject({ code: 'feature_disabled' })

    const on = await org(['a'])
    const res = await ask(on, createTestEnv({ ANTHROPIC_API_KEY: '', AI: undefined }))
    expect(res.status).toBe(503)
    expect(await json(res)).toMatchObject({ code: 'ai_not_configured' })
    expect(await claimedDocuments(db, on.tenantId, undefined, 10)).toEqual([])
    expect(await claimedDocuments(db, mine.tenantId, undefined, 10)).toEqual([])
  })

  it('with nothing to collect facts about, nothing is claimed', async () => {
    const mine = await org(['a'])
    types = []
    expect((await ask(mine)).status).toBe(202)
    expect(await reading(mine)).toMatchObject({ unread: 1, waiting: 0 })
    expect(sent('knowledge.backfill')).toEqual([])
  })
})

describe('reading again', () => {
  const readAgain = (headers: Record<string, string>, id: string) =>
    request(`/api/knowledge/documents/${id}/facts/read`, { method: 'POST', headers }, { env })
  const facts = async (headers: Record<string, string>, id: string) =>
    documentFactsResponseSchema.parse(
      await json(await request(`/api/knowledge/documents/${id}/facts`, { headers }, { env }))
    )
  /** One document, read. */
  const readOrg = async (texts = ['Visits on Monday']) => {
    const o = await org(texts)
    for (const id of o.ids) expect((await extract(o, id)).status).toBe('extracted')
    expect(await reading(o)).toMatchObject({ unread: 0, waiting: 0 })
    return o
  }
  const member = async (o: Org) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, o.tenantId, 'member')
    return {
      user,
      headers: sessionCookieHeader(await createTestSession(db, user.id, o.tenantId)),
    }
  }

  it('other fact types, or another model, make a read document unread', async () => {
    const mine = await readOrg()
    types = [{ ...customer, facts: z.object({ visit_day: z.string(), fee: z.number() }) }]
    expect((await reading(mine)).unread).toBe(1)
    types = [customer]
    expect((await reading(mine)).unread).toBe(0)

    // Read by a model that is not the one that would read it now.
    model = 'another-model'
    await ask(mine, env, { again: true })
    await extract(mine, mine.ids[0] as string)
    expect((await reading(mine)).unread).toBe(1)
    // What read it was never recorded: nothing says it is out of date.
    await db
      .update(documents)
      .set({ factsReadWith: null })
      .where(eq(documents.id, mine.ids[0] as string))
    expect((await reading(mine)).unread).toBe(0)
  })

  it('all again: claims what was read too, once, and names a cost', async () => {
    const mine = await readOrg(['Visits on Monday', 'Visits on Friday'])
    const other = await readOrg()
    const before = await documentsOf(mine)
    expect(before.unreadCostMicrocents).toBe(0)
    expect(before.allCostMicrocents).toBeGreaterThan(0)
    await ask(mine)
    expect(await reading(mine)).toMatchObject({ waiting: 0 })
    await ask(mine, env, { again: true })
    await ask(mine, env, { again: true })
    expect(await reading(mine)).toEqual({ total: 2, unread: 0, waiting: 2 })
    expect(sent('knowledge.backfill')).toHaveLength(1)
    expect(await reading(other)).toMatchObject({ waiting: 0 })
    expect((await extract(mine, mine.ids[0] as string)).status).toBe('extracted')
    expect(await reading(mine)).toEqual({ total: 2, unread: 0, waiting: 1 })
  })

  it('a claim stays in its organisation with no row security to help', async () => {
    const mine = await readOrg()
    const other = await readOrg()
    expect(await claimDocuments(db, mine.tenantId, null, { again: true })).toBe(1)
    expect(await reading(other)).toMatchObject({ waiting: 0 })
  })

  it('one document again: queued once, and read though nothing changed', async () => {
    const mine = await readOrg(['Visits on Monday', 'Visits on Friday'])
    const id = mine.ids[0] as string
    expect((await facts(mine.headers, id)).reading).toEqual({ waiting: false, mayAsk: true })
    const res = await readAgain(mine.headers, id)
    expect(res.status).toBe(202)
    expect(documentFactsResponseSchema.parse(await json(res)).reading?.waiting).toBe(true)
    expect((await readAgain(mine.headers, id)).status).toBe(202)
    const queued = sent('knowledge.extract').filter(
      j => (j.payload as { unreadOnly?: boolean }).unreadOnly
    )
    expect(queued).toHaveLength(1)
    // The other document was not asked for.
    expect(await reading(mine)).toEqual({ total: 2, unread: 0, waiting: 1 })
    expect((await extract(mine, id)).status).toBe('extracted')
    expect((await facts(mine.headers, id)).reading?.waiting).toBe(false)
  })

  it.each(['confirmed', 'rejected'] as const)(
    'keeps a %s fact the new reading missed, until the text changes',
    async decision => {
      const mine = await readOrg()
      const id = mine.ids[0] as string
      const entity = await seedEntity(db, { tenantId: mine.tenantId, name: 'Northwind' })
      const fact = await seedFact(db, {
        tenantId: mine.tenantId,
        entityId: entity.id,
        documentId: id,
        key: 'visit_day',
        value: 'Monday',
        state: decision === 'rejected' ? 'rejected' : 'accepted',
      })
      const undecided = await seedFact(db, {
        tenantId: mine.tenantId,
        entityId: entity.id,
        documentId: id,
        key: 'visit_day',
        value: 'Friday',
      })
      if (decision === 'confirmed') {
        await db
          .update(knowledgeFacts)
          .set({ confirmedAt: new Date() })
          .where(eq(knowledgeFacts.id, fact.id))
      }
      const left = async () =>
        (await db.select().from(knowledgeFacts).where(eq(knowledgeFacts.documentId, id))).map(
          f => f.id
        )
      await readAgain(mine.headers, id)
      await extract(mine, id)
      expect(await left()).toEqual([fact.id])
      expect(undecided.id).not.toBe(fact.id)
      await db.update(documents).set({ contentHash: 'new text' }).where(eq(documents.id, id))
      await extract(mine, id)
      expect(await left()).toEqual([])
    }
  )

  it('only whoever may edit the document: its owner, never another member; hidden is 404', async () => {
    const mine = await readOrg()
    const id = mine.ids[0] as string
    const owner = await member(mine)
    const other = await member(mine)
    await db.update(documents).set({ ownerUserId: owner.user.id }).where(eq(documents.id, id))
    expect((await facts(other.headers, id)).reading?.mayAsk).toBe(false)
    expect((await readAgain(other.headers, id)).status).toBe(403)
    const stranger = await readOrg()
    expect((await readAgain(stranger.headers, id)).status).toBe(404)
    await db.update(documents).set({ visibility: 'groups' }).where(eq(documents.id, id))
    expect((await readAgain(other.headers, id)).status).toBe(404)
    expect(await reading(mine)).toMatchObject({ waiting: 0 })
    expect((await readAgain(owner.headers, id)).status).toBe(202)
    expect(await reading(mine)).toMatchObject({ waiting: 1 })
  })

  it('no text 409, no chat model 503, and nothing is claimed', async () => {
    const mine = await readOrg()
    const id = mine.ids[0] as string
    const bare = createTestEnv({ ANTHROPIC_API_KEY: '', AI: undefined })
    const none = await request(
      `/api/knowledge/documents/${id}/facts/read`,
      { method: 'POST', headers: mine.headers },
      { env: bare }
    )
    expect(none.status).toBe(503)
    expect(await reading(mine)).toMatchObject({ waiting: 0, unread: 0 })
    await db.update(documents).set({ status: 'failed' }).where(eq(documents.id, id))
    const failed = await readAgain(mine.headers, id)
    expect(failed.status).toBe(409)
    expect(await json(failed)).toMatchObject({ code: 'document_not_indexed' })
  })
})

describe('the document list says where reading each document stands', () => {
  const statuses = async (o: Pick<Org, 'headers'>) => {
    const page = listDocumentsRoute.response.parse(
      await json(await request('/api/ai/documents', { headers: o.headers }, { env }))
    )
    return Object.fromEntries(page.items.map(d => [d.id, d.facts]))
  }
  const none = { count: 0, review: 0 }

  it('unread, waiting, read, then outdated when another model would read it', async () => {
    const o = await org(['Visits on Monday'])
    const id = o.ids[0] as string
    expect((await statuses(o))[id]).toEqual({ state: 'unread', ...none })
    await ask(o)
    expect((await statuses(o))[id]).toEqual({ state: 'waiting', ...none })
    await extract(o, id)
    expect((await statuses(o))[id]).toEqual({ state: 'read', ...none })
    await db
      .update(documents)
      .set({ factsReadWith: 'workers_ai/another-model 0000' })
      .where(eq(documents.id, id))
    expect((await statuses(o))[id]).toEqual({ state: 'outdated', ...none })
  })

  it('says nothing while facts are off, with no fact types, or before the text is indexed', async () => {
    const off = await org(['Visits on Monday'], false)
    expect(Object.values(await statuses(off))).toEqual([undefined])
    const o = await org(['Visits on Monday'])
    await db.update(documents).set({ status: 'pending' }).where(eq(documents.tenantId, o.tenantId))
    expect(Object.values(await statuses(o))).toEqual([undefined])
    await db.update(documents).set({ status: 'indexed' }).where(eq(documents.tenantId, o.tenantId))
    expect(Object.values(await statuses(o))).toEqual([{ state: 'unread', ...none }])
    types = []
    expect(Object.values(await statuses(o))).toEqual([undefined])
  })

  it('counts current facts, and a conflict only for somebody who may open both sides', async () => {
    const o = await org(['Open to all', 'Restricted'])
    const [open, hidden] = o.ids as [string, string]
    await db.update(documents).set({ visibility: 'groups' }).where(eq(documents.id, hidden))
    const { tenantId } = o
    const entity = await seedEntity(db, { tenantId, name: 'Acme' })
    const fact = (documentId: string, state: FactState) =>
      seedFact(db, { tenantId, entityId: entity.id, documentId, value: 'Monday', state })
    const theirs = await fact(hidden, 'conflicting')
    const mine = await fact(open, 'conflicting')
    await db
      .update(knowledgeFacts)
      .set({ conflictsWith: [theirs.id] })
      .where(eq(knowledgeFacts.id, mine.id))
    await fact(open, 'accepted')
    await fact(open, 'rejected')

    expect((await statuses(o))[open]).toMatchObject({ count: 2, review: 1 })
    const reader = await createTestUser(db)
    await linkUserToTenant(db, reader.id, tenantId, 'member')
    const headers = sessionCookieHeader(await createTestSession(db, reader.id, tenantId))
    const seen = await statuses({ headers })
    expect(seen[open]).toMatchObject({ count: 2, review: 0 })
    expect(Object.keys(seen)).not.toContain(hidden)
  })
})
