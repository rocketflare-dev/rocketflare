/**
 * Changing a fact by hand and undoing a decision (`facts/fact-change.ts`), over
 * `POST /api/knowledge/facts/:id/review`: what is set aside and how, what the value typed may be, who
 * may, what a reader who cannot open the document sees, and that neither a new reading nor deleting
 * a document loses it.
 */
import { loadConfig } from '@kit-app/config'
import { contracts } from '@kit-app/shared/contracts'
import {
  type EntityCard,
  entityCardSchema,
  factReviewResponseSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { groupMembers, groups, groupTypes } from '@rocketflare/kit-core/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  linkConflict,
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { extractDocumentFacts } from '../../src/knowledge/facts/internal/extract'
import { lookupFacts } from '../../src/knowledge/facts/internal/lookup'
import { overrideKnowledgeEntityTypesForTests } from '../../src/knowledge/facts/internal/registry'
import { deleteDocumentsWithFacts } from '../../src/knowledge/facts/remove'
import { redateDocument } from '../../src/knowledge/facts/unread'
import { valueRefOf } from '../../src/knowledge/facts/values'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import {
  overrideResolveChatForTests,
  overrideResolveDecisionsForTests,
} from '../../src/models/internal/resolve'
import { documents, knowledgeEntities, knowledgeFacts } from '../../src/schema'

overrideKnowledgeEntityTypesForTests(() => [
  {
    type: 'crm.customer',
    label: 'Customer',
    facts: z.object({
      monthly_fee_gbp: z.number(),
      renews: z.iso.date(),
      signed: z.boolean(),
      billing: z.enum(['monthly', 'annual']),
      visit_day: z.string(),
      manager: z.string(),
    }),
    refs: { manager: 'crm.person' },
  },
  { type: 'crm.person', label: 'Person', facts: z.object({ phone: z.string() }) },
])
overrideResolveDecisionsForTests(async () => {
  throw new AiNotConfiguredError('chat')
})

const db = setupTestDatabase()
const env = createTestEnv()

interface Person {
  userId: string
  name: string
  groupIds: string[]
  cookie: Record<string, string>
}

let tenantId: string
let foreignTenant: string
let reviewer: Person
let bystander: Person
let admin: Person
let foreigner: Person
let contract: string
let minutes: string
let restricted: string

async function person(tenant: string, role: 'admin' | 'member'): Promise<Person> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant, role)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant))
  return { userId: user.id, name: user.name ?? '', groupIds: [], cookie }
}

const review = (id: string, who: Person, body: unknown) =>
  request(
    `/api/knowledge/facts/${id}/review`,
    { method: 'POST', headers: who.cookie },
    { env, json: body }
  )

async function settle(id: string, who: Person, body: unknown) {
  const res = await review(id, who, body)
  const answer = await json(res)
  expect(res.status, JSON.stringify(answer)).toBe(200)
  return factReviewResponseSchema.parse(answer)
}

async function refused(id: string, who: Person, body: unknown, status: number, code?: string) {
  const res = await review(id, who, body)
  expect(res.status).toBe(status)
  if (code) expect(await json(res)).toMatchObject({ code })
}

async function card(entityId: string, who: Person): Promise<EntityCard> {
  const path = `/api/knowledge/entities/crm.customer/${entityId}`
  return entityCardSchema.parse(await json(await request(path, { headers: who.cookie }, { env })))
}

/** `[value, state]` of every fact the reader sees, oldest first. */
const seen = async (entityId: string, who: Person) =>
  (await card(entityId, who)).facts.map(f => [f.value, f.state])

const rowOf = async (id: string) =>
  db.query.knowledgeFacts.findFirst({
    where: and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, id)),
  })

const lookup = (who: Person, entity: string, asOf?: string) =>
  lookupFacts(
    db,
    testHost.units,
    { tenantId, userId: who.userId, groupIds: who.groupIds, bypass: who === admin },
    { entity, asOf }
  )

/** One entity whose documents each say one value of a key, all of them the reviewer's to settle. */
async function about(
  name: string,
  says: { value: unknown; in?: string; reviewer?: string; valueRef?: string }[],
  key = 'monthly_fee_gbp'
) {
  const entity = await seedEntity(db, { tenantId, name })
  const ids: string[] = []
  for (const [i, s] of says.entries()) {
    const fact = await seedFact(db, {
      tenantId,
      entityId: entity.id,
      documentId: s.in ?? contract,
      key,
      value: s.value,
      valueRef: s.valueRef,
      reviewerUserId: s.reviewer ?? reviewer.userId,
      observedAt: new Date(Date.UTC(2025, i, 1)),
    })
    ids.push(fact.id)
  }
  return { entity, ids, first: ids[0] as string }
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  foreignTenant = (await createTestTenant(db)).id
  reviewer = await person(tenantId, 'member')
  bystander = await person(tenantId, 'member')
  admin = await person(tenantId, 'admin')
  foreigner = await person(foreignTenant, 'admin')
  for (const t of [tenantId, foreignTenant]) {
    await setTenantOverride(db, contracts, 'knowledge-facts', t, true, admin.userId)
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id as string, name: 'Finance' })
    .returning()
  const groupId = group?.id as string
  await db.insert(groupMembers).values({ tenantId, groupId, userId: reviewer.userId })
  reviewer.groupIds = [groupId]
  const doc = async (title: string, groupIds?: string[]) =>
    (await seedDocument(db, { tenantId, title, groupIds })).id
  contract = await doc('Contract')
  minutes = await doc('Minutes')
  restricted = await doc('Board paper', [groupId])
})

describe('change', () => {
  it('writes the typed value beside every document that said the old one', async () => {
    const { entity, ids, first } = await about('Two Papers Ltd', [
      { value: 100 },
      { value: 100, in: minutes },
    ])
    const { fact, affected } = await settle(first, reviewer, { action: 'change', value: 120 })
    expect(fact).toMatchObject({
      value: 120,
      state: 'accepted',
      validFrom: null,
      confirmedBy: reviewer.userId,
      source: { kind: 'person', quote: '', setBy: { name: reviewer.name } },
      decision: { by: { id: reviewer.userId, name: reviewer.name } },
    })
    expect(affected.map(f => [f.id, f.state]).sort()).toEqual(
      ids.map(id => [id, 'rejected']).sort()
    )
    expect(new Set([fact, ...affected].map(f => f.decision?.id)).size).toBe(1)
    expect(await seen(entity.id, bystander)).toContainEqual([120, 'accepted'])
  })

  it('with a day keeps the old value as true until then', async () => {
    const { entity, first } = await about('Until Ltd', [{ value: 100 }])
    const { affected } = await settle(first, reviewer, {
      action: 'change',
      value: 120,
      since: '2026-03-01',
    })
    expect(affected).toMatchObject([
      { id: first, state: 'superseded', validTo: new Date('2026-02-28T00:00:00Z') },
    ])
    const on = async (day: string) =>
      (await lookup(reviewer, entity.name, day)).entities.flatMap(g => g.facts.map(f => f.value))
    expect(await on('2026-02-28')).toEqual([100])
    expect(await on('2026-03-01')).toEqual([120])
  })

  it('with nothing known leaves no value, and it can be typed later', async () => {
    const { entity, first } = await about('Blank Ltd', [
      { value: 100 },
      { value: 100, in: minutes },
    ])
    await settle(first, reviewer, { action: 'change', value: null })
    expect(await seen(entity.id, reviewer)).toEqual([
      [100, 'rejected'],
      [100, 'rejected'],
    ])
    await refused(first, reviewer, { action: 'change', value: null }, 409, 'fact_not_reviewable')
    await settle(first, reviewer, { action: 'change', value: 90 })
    expect(await seen(entity.id, reviewer)).toContainEqual([90, 'accepted'])
  })

  it('settles a disagreement neither side of which is right', async () => {
    const { entity, ids, first } = await about('Neither Ltd', [
      { value: 1 },
      { value: 2, in: minutes },
    ])
    await linkConflict(db, tenantId, ...ids)
    await settle(first, reviewer, { action: 'change', value: 3 })
    expect((await seen(entity.id, reviewer)).sort()).toEqual([
      [1, 'rejected'],
      [2, 'rejected'],
      [3, 'accepted'],
    ])
  })

  it.each([
    ['monthly_fee_gbp', 'lots', '£1,250', 1250],
    ['renews', 'when it snows', '2027-02-06', '2027-02-06'],
    ['signed', 'perhaps', true, true],
    ['billing', 'weekly', 'annual', 'annual'],
  ])('holds %s to its schema: %s is refused', async (key, wrong, right, stored) => {
    const { first } = await about(`Typed ${key}`, [{ value: 'x' }], key)
    await refused(first, reviewer, { action: 'change', value: wrong }, 400, 'fact_value_invalid')
    expect((await rowOf(first))?.state).toBe('accepted')
    expect((await settle(first, reviewer, { action: 'change', value: right })).fact.value).toBe(
      stored
    )
  })

  it('refuses what a document says already, and a body that makes no sense', async () => {
    const { first } = await about('Same Ltd', [{ value: 100 }])
    await refused(first, reviewer, { action: 'change', value: 100 }, 400, 'fact_value_unchanged')
    for (const body of [
      { action: 'change' },
      { action: 'confirm', value: 1 },
      { action: 'change', value: null, since: '2026-01-01' },
      { action: 'change', value: '' },
    ]) {
      await refused(first, reviewer, body, 400)
    }
    expect((await rowOf(first))?.state).toBe('accepted')
  })

  it('tells the page how each key is typed', async () => {
    const { entity } = await about('Fields Ltd', [{ value: 100 }])
    const said = { tenantId, entityId: entity.id, documentId: contract, value: 'x' }
    for (const key of ['renews', 'signed', 'billing', 'visit_day', 'manager']) {
      await seedFact(db, { ...said, key })
    }
    expect((await card(entity.id, reviewer)).fields).toEqual({
      monthly_fee_gbp: { input: 'number' },
      renews: { input: 'date' },
      signed: { input: 'boolean' },
      billing: { input: 'choice', options: ['monthly', 'annual'] },
      visit_day: { input: 'text' },
      manager: { input: 'entity', entityType: 'crm.person' },
    })
  })

  it.each([
    ['a number', 12, 'lots', 14, { input: 'number' }],
    ['a day', '2027-01-06', 'soon', '2027-02-06', { input: 'date' }],
    ['a yes', true, 'perhaps', false, { input: 'boolean' }],
    ['words', 'blue', null, 'green', { input: 'text' }],
  ])(
    'types a key nobody declares any more as what it has: %s',
    async (name, has, wrong, right, field) => {
      const { entity, first } = await about(`Undeclared ${name}`, [{ value: has }], 'old_key')
      expect((await card(entity.id, reviewer)).fields).toEqual({ old_key: field })
      if (wrong) {
        await refused(
          first,
          reviewer,
          { action: 'change', value: wrong },
          400,
          'fact_value_invalid'
        )
      }
      expect((await settle(first, reviewer, { action: 'change', value: right })).fact.value).toBe(
        right
      )
    }
  )

  it('and as a name, when it names somebody', async () => {
    const ann = await seedEntity(db, { tenantId, type: 'crm.person', name: 'Ann Old' })
    const valueRef = valueRefOf({ kind: 'staging', type: 'crm.person', id: ann.id })
    const { entity, first } = await about(
      'Undeclared name',
      [{ value: 'Ann Old', valueRef }],
      'old_key'
    )
    expect((await card(entity.id, reviewer)).fields).toEqual({
      old_key: { input: 'entity', entityType: 'crm.person' },
    })
    const { fact } = await settle(first, reviewer, { action: 'change', value: 'Bea New' })
    expect(fact.valueEntity).toMatchObject({ type: 'crm.person' })
  })
})

describe('a value that names somebody', () => {
  const refTo = (id: string) => valueRefOf({ kind: 'staging', type: 'crm.person', id })

  it('links the one chosen, else the one of exactly that name, else a new one', async () => {
    const priya = await seedEntity(db, { tenantId, type: 'crm.person', name: 'Priya Shah' })
    const callum = await seedEntity(db, { tenantId, type: 'crm.person', name: 'Callum Reid' })
    // Known to the reviewer because a fact they can read is about them.
    for (const e of [priya, callum]) {
      const said = { entityType: 'crm.person', key: 'phone', value: '1', documentId: contract }
      await seedFact(db, { tenantId, entityId: e.id, ...said })
    }
    const { first } = await about('Manager Ltd', [{ value: 'Ann' }], 'manager')
    const chosen = await settle(first, reviewer, {
      action: 'change',
      value: 'Priya',
      valueEntity: { kind: 'staging', type: 'crm.person', id: priya.id },
    })
    expect(chosen.fact).toMatchObject({ value: 'Priya Shah', valueEntity: { id: priya.id } })
    const typed = await settle(chosen.fact.id, reviewer, { action: 'change', value: 'callum reid' })
    expect(typed.fact).toMatchObject({ value: 'Callum Reid', valueEntity: { id: callum.id } })
    const fresh = await settle(typed.fact.id, reviewer, { action: 'change', value: 'Ines Duarte' })
    const made = await db.query.knowledgeEntities.findFirst({
      where: and(
        eq(knowledgeEntities.tenantId, tenantId),
        eq(knowledgeEntities.name, 'Ines Duarte')
      ),
    })
    expect((await rowOf(fresh.fact.id))?.valueRef).toBe(refTo(made?.id as string))
  })

  it('never links or confirms one only a hidden document names', async () => {
    const hidden = await seedEntity(db, { tenantId, type: 'crm.person', name: 'Quiet Hire' })
    const said = { entityType: 'crm.person', key: 'phone', value: '1', documentId: restricted }
    await seedFact(db, { tenantId, entityId: hidden.id, ...said })
    const theirs = { value: 'Ann', reviewer: bystander.userId }
    const { first } = await about('Hidden Manager Ltd', [theirs], 'manager')
    const chosen = { kind: 'staging', type: 'crm.person', id: hidden.id }
    await refused(
      first,
      bystander,
      { action: 'change', value: 'Quiet Hire', valueEntity: chosen },
      400,
      'fact_value_invalid'
    )
    const { fact } = await settle(first, bystander, { action: 'change', value: 'Quiet Hire' })
    expect(fact.valueEntity?.id).not.toBe(hidden.id)
  })
})

describe('who may', () => {
  it('the reviewer or an admin, and never another organisation', async () => {
    const { first } = await about('Whose Ltd', [{ value: 100 }])
    const change = { action: 'change', value: 5 }
    await refused(first, bystander, change, 403)
    await refused(first, foreigner, change, 404)
    await refused(first, foreigner, { action: 'undo' }, 404)
    expect((await rowOf(first))?.state).toBe('accepted')
    await settle(first, admin, change)
  })

  it('not a member, when another person answers for one of the documents', async () => {
    const { ids, first } = await about('Shared Ltd', [
      { value: 100 },
      { value: 100, in: minutes, reviewer: bystander.userId },
    ])
    const change = { action: 'change', value: 5 }
    await refused(first, reviewer, change, 403, 'fact_conflict_needs_admin')
    for (const id of ids) expect((await rowOf(id))?.state).toBe('accepted')
    await settle(first, admin, change)
  })
})

describe('documents some people cannot open', () => {
  it('a value changed from a restricted document stays hidden with it', async () => {
    const { entity, first } = await about('Secret Ltd', [{ value: 777, in: restricted }])
    await about('Secret Ltd', [])
    const { fact } = await settle(first, reviewer, { action: 'change', value: 888 })
    await refused(fact.id, bystander, { action: 'undo' }, 404)
    expect(JSON.stringify(await lookup(bystander, entity.name))).not.toMatch(/888|777/)
    expect(JSON.stringify(await lookup(reviewer, entity.name))).toMatch(/888/)
  })

  it('one the person cannot see is not set aside: an admin gets the disagreement', async () => {
    const { ids, first } = await about('Half Seen Ltd', [
      { value: 100, reviewer: bystander.userId },
      { value: 100, in: restricted },
    ])
    const { fact } = await settle(first, bystander, { action: 'change', value: 5 })
    expect(fact).toMatchObject({ state: 'accepted', conflictsWith: [] })
    const written = await rowOf(fact.id)
    expect(written).toMatchObject({ state: 'conflicting', conflictsWith: [ids[1]] })
    expect((await rowOf(ids[1] as string))?.state).toBe('conflicting')
  })

  it('is read through the document most people may open', async () => {
    const { first } = await about('Widest Ltd', [{ value: 100, in: restricted }, { value: 100 }])
    const { fact } = await settle(first, reviewer, { action: 'change', value: 5 })
    expect(await rowOf(fact.id)).toMatchObject({ documentId: contract, visibility: 'tenant' })
  })
})

describe('undo', () => {
  it('puts everything back as it was, and works on any fact of the decision', async () => {
    const { entity, ids, first } = await about('Back Ltd', [
      { value: 100 },
      { value: 100, in: minutes },
    ])
    await settle(first, reviewer, { action: 'confirm' })
    const before = await card(entity.id, reviewer)
    await settle(first, reviewer, { action: 'change', value: 5, since: '2026-03-01' })
    await settle(ids[1] as string, reviewer, { action: 'undo' })
    const strip = (c: EntityCard) => c.facts.map(({ updatedAt: _u, ...f }) => f)
    expect(strip(await card(entity.id, reviewer))).toEqual(strip(before))
  })

  it('takes decisions back one at a time', async () => {
    const { entity, first } = await about('Steps Ltd', [{ value: 1 }])
    const two = await settle(first, reviewer, { action: 'change', value: 2 })
    const three = await settle(two.fact.id, reviewer, { action: 'change', value: 3 })
    await settle(three.fact.id, reviewer, { action: 'undo' })
    expect(await seen(entity.id, reviewer)).toEqual([
      [1, 'rejected'],
      [2, 'accepted'],
    ])
    expect((await settle(two.fact.id, reviewer, { action: 'undo' })).fact).toMatchObject({
      id: first,
      state: 'accepted',
      confirmedBy: null,
    })
    await refused(first, admin, { action: 'undo' }, 409, 'fact_nothing_to_undo')
  })

  it.each([
    ['prefer', {}],
    ['replace', { since: '2026-03-01' }],
  ])('brings a disagreement back after %s', async (action, extra) => {
    const { entity, ids } = await about(`Reopened by ${action}`, [
      { value: 1 },
      { value: 2, in: minutes },
    ])
    await linkConflict(db, tenantId, ...ids)
    const chosen = ids[1] as string
    await settle(chosen, reviewer, { action, ...extra })
    await settle(chosen, reviewer, { action: 'undo' })
    expect(await seen(entity.id, reviewer)).toEqual([
      [1, 'conflicting'],
      [2, 'conflicting'],
    ])
    expect(await rowOf(chosen)).toMatchObject({ validFrom: null, confirmedAt: null })
  })

  it('counts a document that arrived since', async () => {
    const { entity, first } = await about('Since Then Ltd', [{ value: 1 }])
    const { fact } = await settle(first, reviewer, { action: 'change', value: 2 })
    const later = await seedFact(db, {
      tenantId,
      entityId: entity.id,
      documentId: minutes,
      value: 9,
    })
    await linkConflict(db, tenantId, fact.id, later.id)
    await settle(fact.id, reviewer, { action: 'undo' })
    expect(await rowOf(first)).toMatchObject({ state: 'conflicting', conflictsWith: [later.id] })
    expect(await rowOf(later.id)).toMatchObject({ state: 'conflicting', conflictsWith: [first] })
  })

  it('is for whoever decided it, or an admin', async () => {
    const { first } = await about('Not Yours Ltd', [{ value: 1 }])
    const { fact } = await settle(first, admin, { action: 'change', value: 2 })
    await refused(fact.id, reviewer, { action: 'undo' }, 403)
    await settle(fact.id, admin, { action: 'undo' })
  })
})

describe('what comes later', () => {
  it('chat is told who set it, and that the documents say something out of date', async () => {
    const { entity, first } = await about('Told Ltd', [{ value: 100 }])
    await settle(first, reviewer, { action: 'change', value: 5 })
    const found = await lookup(bystander, entity.name)
    expect(found.entities[0]?.facts).toMatchObject([
      { value: 5, setBy: reviewer.name, confirmed: true },
    ])
    expect(found.entities[0]?.settled).toMatchObject([{ valueText: '100', state: 'rejected' }])
    expect(found.note).toContain('setBy')
  })

  it('deleting its document moves it to another it was changed from, and the last one takes it', async () => {
    const [a, b] = [
      await seedDocument(db, { tenantId, title: 'A' }),
      await seedDocument(db, { tenantId, title: 'B' }),
    ]
    const { first } = await about('Moved Ltd', [
      { value: 1, in: a.id },
      { value: 1, in: b.id },
    ])
    const { fact } = await settle(first, reviewer, { action: 'change', value: 2 })
    await deleteDocumentsWithFacts(db, tenantId, eq(documents.id, a.id))
    expect(await rowOf(fact.id)).toMatchObject({ documentId: b.id, state: 'accepted' })
    await deleteDocumentsWithFacts(db, tenantId, eq(documents.id, b.id))
    expect(await rowOf(fact.id)).toBeUndefined()
  })

  it('reading the document again neither brings the old value back nor touches the new one', async () => {
    const cfg = loadConfig(env)
    const store = (text: string) =>
      ingestText(
        db,
        cfg,
        testPlatform(env),
        {
          tenantId,
          userId: admin.userId,
          title: 'Terms',
          text,
          source: 'crm',
          externalId: 'terms',
        },
        { units: testHost.units, contracts: testHost.contracts, jobs: testPlatform(env).jobs }
      )
    const { document: doc } = await store('Read Again Ltd pays £100 a month.')
    const { entity, first } = await about('Read Again Ltd', [{ value: 100, in: doc.id }])
    const { fact } = await settle(first, reviewer, { action: 'change', value: 5 })
    const read = async (value: number, quote: string) => {
      const facts = [
        {
          entityType: 'crm.customer',
          entityName: 'Read Again Ltd',
          key: 'monthly_fee_gbp',
          value,
          quote,
          confidence: 0.95,
        },
      ]
      overrideResolveChatForTests(async () => ({
        client: new FakeChatClient([{ toolUses: [{ name: 'submit_facts', input: { facts } }] }]),
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        source: 'tenant',
        billedToPlatform: false,
        maxOutputTokens: 4096,
      }))
      const report = await extractDocumentFacts(
        db,
        cfg,
        testPlatform(env),
        testHost,
        { tenantId, documentId: doc.id },
        { jobs: testPlatform(env).jobs }
      )
      expect(report).toMatchObject({ status: 'extracted', failedSections: 0 })
    }
    await read(100, 'pays £100 a month')
    expect(await seen(entity.id, reviewer)).toEqual([
      [100, 'rejected'],
      [5, 'accepted'],
    ])
    await redateDocument(db, tenantId, doc.id, new Date('2024-01-01T00:00:00Z'))
    expect((await rowOf(fact.id))?.observedAt.getFullYear()).toBeGreaterThan(2024)
    // A new text with a third value is a disagreement for a person, never an overwrite.
    await store('Read Again Ltd pays £300 a month.')
    await read(300, 'pays £300 a month')
    expect((await seen(entity.id, reviewer)).sort()).toEqual([
      [300, 'conflicting'],
      [5, 'conflicting'],
    ])
  })
})
