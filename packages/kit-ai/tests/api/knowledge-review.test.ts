/**
 * `/api/knowledge` (D43): the review list, `confirm` / `reject` / `prefer`, the entity card, and
 * merge / keep-separate, against real Postgres. Facts are seeded as the state each case needs
 * (`packages/kit-testkit/src/fixtures/knowledge-facts.ts`) rather than extracted — extraction is
 * `knowledge-extract.test.ts`. Promote needs a registered type with a table, so it lives in the
 * isolated `knowledge-promote.test.ts`; what restricted documents do to all of this is
 * `knowledge-facts-visibility.test.ts`. Every action nudges `entity.changed { entity: 'knowledge' }` (and `knowledge-review-count` to the reviewers)
 * after it commits; a refused one sends nothing.
 */

import { activityEvents } from '@kit-app/db/schema'
import { contracts } from '@kit-app/shared/contracts'
import type {
  EntityActionResponse,
  EntityCard,
  FactReviewResponse,
  KnowledgeReviewList,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import {
  entityActionResponseSchema,
  entityCardSchema,
  factReviewResponseSchema,
  knowledgeReviewListSchema,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { lookupFacts } from '../../src/knowledge/facts/internal/lookup'
import { valueRefOf } from '../../src/knowledge/facts/values'
import { knowledgeEntities, knowledgeFacts } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()

interface Person {
  userId: string
  cookie: Record<string, string>
}

let tenantId: string
let otherTenantId: string
let reviewer: Person
let bystander: Person
let admin: Person
let outsiderTenantMember: Person
let docId: string
let docB: string

async function person(tenant: string, role: 'owner' | 'admin' | 'member'): Promise<Person> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant, role)
  return {
    userId: user.id,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)),
  }
}

const get = (path: string, who: Person) => request(path, { headers: who.cookie }, { env })
const post = (path: string, who: Person, body?: unknown) =>
  request(path, { method: 'POST', headers: who.cookie }, { env, json: body ?? {} })

async function review(path: string, who: Person): Promise<KnowledgeReviewList> {
  const res = await get(path, who)
  expect(res.status).toBe(200)
  return knowledgeReviewListSchema.parse(await json(res))
}

const stateOf = async (id: string) =>
  (
    await db.query.knowledgeFacts.findFirst({
      where: and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.id, id)),
    })
  )?.state

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id
  reviewer = await person(tenantId, 'member')
  bystander = await person(tenantId, 'member')
  admin = await person(tenantId, 'admin')
  outsiderTenantMember = await person(otherTenantId, 'member')
  await setTenantOverride(db, contracts, 'knowledge-facts', tenantId, true, admin.userId)
  // The other tenant has the flag too, so its 404s are about tenancy, not the gate.
  await setTenantOverride(db, contracts, 'knowledge-facts', otherTenantId, true, admin.userId)
  docId = (
    await seedDocument(db, {
      tenantId,
      title: 'Contract 2025',
      ownerUserId: reviewer.userId,
      createdAt: new Date('2025-01-10T09:00:00Z'),
    })
  ).id
  docB = (
    await seedDocument(db, {
      tenantId,
      title: 'Email 2026',
      ownerUserId: reviewer.userId,
      createdAt: new Date('2026-02-01T09:00:00Z'),
    })
  ).id
})

describe('the gate and the guards', () => {
  it('is a 404 feature_disabled for a tenant without the flag', async () => {
    // Asked as the highest role the app does not run ahead of rollout (`aheadOfRollout` on its
    // role contracts; none in the kit, so the owner there): one in that cohort sees the flag.
    const ahead = (role: string) => runsAheadOfRolloutIn(contracts.roles, role)
    const darkRole = (['owner', 'admin', 'member'] as const).find(role => !ahead(role)) ?? 'member'
    const dark = await createTestTenant(db)
    const someone = await person(dark.id, darkRole)
    const res = await get('/api/knowledge/review', someone)
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ statusCode: 404, code: 'feature_disabled' })
    if (ahead('owner')) {
      expect((await get('/api/knowledge/review', await person(dark.id, 'owner'))).status).toBe(200)
    }
  })

  it('is a 401 without a session', async () => {
    const res = await request('/api/knowledge/review', {}, { env })
    expect(res.status).toBe(401)
  })

  it('validates the action', async () => {
    const entity = await seedEntity(db, { tenantId, name: 'Validation Ltd' })
    const fact = await seedFact(db, { tenantId, entityId: entity.id, documentId: docId, value: 1 })
    const res = await post(`/api/knowledge/facts/${fact.id}/review`, admin, { action: 'maybe' })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ statusCode: 400, code: 'validation_failed' })
  })
})

describe('GET /api/knowledge/review', () => {
  let open: string
  let elsewhere: string
  let possible: string

  beforeAll(async () => {
    const entity = await seedEntity(db, { tenantId, name: 'Listing Bakery' })
    open = (
      await seedFact(db, {
        tenantId,
        entityId: entity.id,
        documentId: docId,
        value: 120,
        state: 'unconfirmed',
        confidence: 0.5,
        reviewerUserId: reviewer.userId,
      })
    ).id
    // Accepted: not an item.
    await seedFact(db, {
      tenantId,
      entityId: entity.id,
      documentId: docId,
      key: 'visit_day',
      value: 'Monday',
      reviewerUserId: reviewer.userId,
    })
    elsewhere = (
      await seedFact(db, {
        tenantId,
        entityId: entity.id,
        documentId: docB,
        key: 'contact_phone',
        value: '0100',
        state: 'unconfirmed',
        confidence: 0.4,
        reviewerUserId: admin.userId,
      })
    ).id
    const twin = await seedEntity(db, { tenantId, name: 'Listing Bakers' })
    possible = (
      await seedEntity(db, {
        tenantId,
        name: 'Listing Bakery Ltd',
        reviewerUserId: reviewer.userId,
        possibleMatches: [
          { kind: 'staging', id: entity.id, label: entity.name, score: 0.55 },
          { kind: 'staging', id: twin.id, label: twin.name, score: 0.5 },
        ],
      })
    ).id
    await seedFact(db, { tenantId, entityId: possible, documentId: docId, value: 99 })
    // The candidate twin has a fact too, so a member may see it.
    await seedFact(db, { tenantId, entityId: twin.id, documentId: docId, value: 98 })
  })

  it('lists the reviewer their own open facts and possible matches', async () => {
    const list = await review('/api/knowledge/review?pageSize=200', reviewer)
    const ids = list.items.map(i => (i.kind === 'fact' ? i.fact.id : i.entity.id))
    expect(ids).toContain(open)
    expect(ids).toContain(possible)
    expect(ids).not.toContain(elsewhere)
    const match = list.items.find(i => i.kind === 'possibleMatch' && i.entity.id === possible)
    expect(match?.kind === 'possibleMatch' && match.candidates).toHaveLength(2)
    expect(list.pagination.total).toBe(list.items.length)
    // A fact item names its entity, so the list can link to the entity page.
    const item = list.items.find(i => i.kind === 'fact' && i.fact.id === open)
    expect(item?.kind === 'fact' && item.entity).toMatchObject({
      kind: 'staging',
      name: 'Listing Bakery',
    })
  })

  it('lists another member nothing of theirs', async () => {
    const list = await review('/api/knowledge/review', bystander)
    expect(list.items).toEqual([])
    expect(list.pagination.total).toBe(0)
  })

  it('lists an admin everyone’s, and only theirs with mine=true', async () => {
    const all = await review('/api/knowledge/review?pageSize=200', admin)
    const ids = all.items.map(i => (i.kind === 'fact' ? i.fact.id : i.entity.id))
    expect(ids).toEqual(expect.arrayContaining([open, elsewhere, possible]))
    const mine = await review('/api/knowledge/review?mine=true&pageSize=200', admin)
    expect(mine.items.map(i => (i.kind === 'fact' ? i.fact.id : i.entity.id))).toEqual([elsewhere])
  })

  it('filters by kind and paginates', async () => {
    const facts = await review('/api/knowledge/review?kind=fact&pageSize=200', admin)
    expect(facts.items.every(i => i.kind === 'fact')).toBe(true)
    const page = await review('/api/knowledge/review?pageSize=1&page=2', admin)
    expect(page.items).toHaveLength(1)
    expect(page.pagination).toMatchObject({ page: 2, pageSize: 1 })
    expect(page.pagination.total).toBeGreaterThanOrEqual(3)
  })

  it('never lists another tenant’s items', async () => {
    const list = await review('/api/knowledge/review?pageSize=200', outsiderTenantMember)
    expect(list.items).toEqual([])
  })
})

describe('POST /api/knowledge/facts/:id/review', () => {
  async function fresh(name: string) {
    return seedEntity(db, { tenantId, name })
  }

  it('confirm: accepted, confirmed by me, trust unchanged', async () => {
    const e = await fresh('Confirm Co')
    const f = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 5,
      state: 'unconfirmed',
      confidence: 0.4,
      sourceKind: 'integration',
      reviewerUserId: reviewer.userId,
    })
    const res = await post(`/api/knowledge/facts/${f.id}/review`, reviewer, { action: 'confirm' })
    expect(res.status).toBe(200)
    const body: FactReviewResponse = factReviewResponseSchema.parse(await json(res))
    expect(body.fact).toMatchObject({ state: 'accepted', confirmedBy: reviewer.userId })
    expect(body.fact.source.kind).toBe('integration')
    expect(body.fact.confirmedAt).not.toBeNull()
  })

  it('confirm on a conflicting fact is a 409 fact_conflicting', async () => {
    const e = await fresh('Conflict Confirm Co')
    const a = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    const b = await seedFact(db, { tenantId, entityId: e.id, documentId: docB, value: 2 })
    await linkConflict(db, tenantId, a.id, b.id)
    const res = await post(`/api/knowledge/facts/${a.id}/review`, admin, { action: 'confirm' })
    expect(res.status).toBe(409)
    expect(await json(res)).toMatchObject({ statusCode: 409, code: 'fact_conflicting' })
  })

  it('reject: rejected and unlinked; the other side goes back to accepted', async () => {
    const e = await fresh('Reject Co')
    const a = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    const b = await seedFact(db, { tenantId, entityId: e.id, documentId: docB, value: 2 })
    await linkConflict(db, tenantId, a.id, b.id)
    const res = await post(`/api/knowledge/facts/${b.id}/review`, admin, { action: 'reject' })
    expect(res.status).toBe(200)
    const body = factReviewResponseSchema.parse(await json(res))
    expect(body.fact).toMatchObject({ state: 'rejected', conflictsWith: [] })
    expect(body.affected.map(f => [f.id, f.state, f.conflictsWith])).toEqual([
      [a.id, 'accepted', []],
    ])
  })

  it('reject leaves a side that still disagrees with a third fact conflicting', async () => {
    const e = await fresh('Three Way Co')
    const a = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    const b = await seedFact(db, { tenantId, entityId: e.id, documentId: docB, value: 2 })
    const c = await seedFact(db, { tenantId, entityId: e.id, documentId: docB, value: 3 })
    await linkConflict(db, tenantId, a.id, b.id, c.id)
    await post(`/api/knowledge/facts/${c.id}/review`, admin, { action: 'reject' })
    expect(await stateOf(a.id)).toBe('conflicting')
    expect(await stateOf(b.id)).toBe('conflicting')
  })

  it('reject restores an unconfirmed side as unconfirmed, a confirmed one as accepted', async () => {
    const e = await fresh('Restore Co')
    const low = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 1,
      confidence: 0.3,
    })
    const b = await seedFact(db, { tenantId, entityId: e.id, documentId: docB, value: 2 })
    await linkConflict(db, tenantId, low.id, b.id)
    await post(`/api/knowledge/facts/${b.id}/review`, admin, { action: 'reject' })
    expect(await stateOf(low.id)).toBe('unconfirmed')
  })

  it('prefer: accepted and confirmed; every side it conflicted with is rejected', async () => {
    const e = await fresh('Prefer Co')
    const a = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 1,
      reviewerUserId: reviewer.userId,
    })
    // The other sides are the reviewer's own items too: a member sets aside only those.
    const theirs = { documentId: docB, reviewerUserId: reviewer.userId }
    const b = await seedFact(db, { tenantId, entityId: e.id, ...theirs, value: 2 })
    const c = await seedFact(db, { tenantId, entityId: e.id, ...theirs, value: 3 })
    await linkConflict(db, tenantId, a.id, b.id, c.id)
    const res = await post(`/api/knowledge/facts/${a.id}/review`, reviewer, { action: 'prefer' })
    expect(res.status).toBe(200)
    const body = factReviewResponseSchema.parse(await json(res))
    expect(body.fact).toMatchObject({
      state: 'accepted',
      confirmedBy: reviewer.userId,
      conflictsWith: [],
    })
    expect(Object.fromEntries(body.affected.map(f => [f.id, f.state]))).toEqual({
      [b.id]: 'rejected',
      [c.id]: 'rejected',
    })
  })

  describe('replace: it changed', () => {
    /** Two sides of one disagreement, the reviewer's: £1 in the 2025 contract, £2 in the 2026 email. */
    async function changed(name: string, older: { validFrom?: Date } = {}) {
      const e = await fresh(name)
      const side = { tenantId, entityId: e.id, reviewerUserId: reviewer.userId }
      const was = await seedFact(db, { ...side, documentId: docId, value: 1, ...older })
      const is = await seedFact(db, {
        ...side,
        documentId: docB,
        value: 2,
        observedAt: new Date('2026-02-01T09:00:00Z'),
      })
      await linkConflict(db, tenantId, was.id, is.id)
      return { entity: e, was, is }
    }
    const settle = (id: string, body: unknown, who = reviewer) =>
      post(`/api/knowledge/facts/${id}/review`, who, body)

    it('the new value holds from its document’s date, the old one until the day before', async () => {
      const { was, is } = await changed('Changed Co')
      const res = await settle(is.id, { action: 'replace' })
      expect(res.status).toBe(200)
      const body = factReviewResponseSchema.parse(await json(res))
      expect(body.fact).toMatchObject({
        state: 'accepted',
        confirmedBy: reviewer.userId,
        conflictsWith: [],
        validFrom: new Date('2026-02-01T00:00:00Z'),
      })
      expect(body.affected).toMatchObject([
        {
          id: was.id,
          state: 'superseded',
          supersededById: is.id,
          validTo: new Date('2026-01-31T00:00:00Z'),
        },
      ])
    })

    it('takes the reviewer’s own date, and answers each day with what was true then', async () => {
      const { entity, is } = await changed('Since Co')
      expect((await settle(is.id, { action: 'replace', since: '2025-11-01' })).status).toBe(200)
      const scope = { tenantId, userId: admin.userId, groupIds: [], bypass: true }
      const on = async (asOf: string) => {
        const found = await lookupFacts(db, testHost.units, scope, { entity: entity.name, asOf })
        return found.entities.flatMap(g => g.facts.map(f => f.value))
      }
      expect(await on('2025-10-31')).toEqual([1])
      expect(await on('2025-11-01')).toEqual([2])
    })

    it('rejecting the new value gives the old one back whole', async () => {
      const { entity, was, is } = await changed('Undone Co')
      await settle(is.id, { action: 'replace' })
      expect((await settle(is.id, { action: 'reject' })).status).toBe(200)
      const card = entityCardSchema.parse(
        await json(await get(`/api/knowledge/entities/crm.customer/${entity.id}`, reviewer))
      )
      expect(card.facts.find(f => f.id === was.id)).toMatchObject({
        state: 'accepted',
        validTo: null,
        supersededById: null,
      })
    })

    it('refuses a day the old value had not begun by, and changes nothing', async () => {
      const { was, is } = await changed('Too Early Co', { validFrom: new Date('2026-01-01') })
      const res = await settle(is.id, { action: 'replace', since: '2026-01-01' })
      expect(res.status).toBe(400)
      expect(await json(res)).toMatchObject({ code: 'fact_since_invalid' })
      expect(await stateOf(was.id)).toBe('conflicting')
      expect(await stateOf(is.id)).toBe('conflicting')
    })

    it('needs a disagreement (409), and takes a date for nothing else (400)', async () => {
      const e = await fresh('Alone Co')
      const f = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
      const res = await settle(f.id, { action: 'replace' }, admin)
      expect(res.status).toBe(409)
      expect(await json(res)).toMatchObject({ code: 'fact_not_conflicting' })
      expect((await settle(f.id, { action: 'confirm', since: '2026-01-01' }, admin)).status).toBe(
        400
      )
    })

    it('sets aside only what the reviewer may settle: another person’s side is a 403', async () => {
      const { was, is } = await changed('Theirs Co')
      await db
        .update(knowledgeFacts)
        .set({ reviewerUserId: bystander.userId })
        .where(eq(knowledgeFacts.id, was.id))
      const res = await settle(is.id, { action: 'replace' })
      expect(res.status).toBe(403)
      expect(await json(res)).toMatchObject({ code: 'fact_conflict_needs_admin' })
      expect(await stateOf(was.id)).toBe('conflicting')
    })
  })

  it('is a 403 for a member who is not the reviewer, and the envelope says so', async () => {
    const e = await fresh('Not Yours Co')
    const f = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 1,
      state: 'unconfirmed',
      confidence: 0.4,
      reviewerUserId: reviewer.userId,
    })
    const res = await post(`/api/knowledge/facts/${f.id}/review`, bystander, { action: 'confirm' })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'forbidden' })
    expect(await stateOf(f.id)).toBe('unconfirmed')
  })

  it('lets an admin settle anyone’s item', async () => {
    const e = await fresh('Admin Settles Co')
    const f = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 1,
      state: 'unconfirmed',
      confidence: 0.4,
      reviewerUserId: reviewer.userId,
    })
    const res = await post(`/api/knowledge/facts/${f.id}/review`, admin, { action: 'reject' })
    expect(res.status).toBe(200)
    expect(
      await db
        .select({ type: activityEvents.type, userId: activityEvents.userId })
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.subjectId, f.id)))
    ).toEqual([{ type: 'knowledge.fact.reviewed', userId: admin.userId }])
  })

  it('is a 409 fact_not_reviewable on a rejected fact', async () => {
    const e = await fresh('Settled Co')
    const f = await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docId,
      value: 1,
      state: 'rejected',
    })
    const res = await post(`/api/knowledge/facts/${f.id}/review`, admin, { action: 'prefer' })
    expect(res.status).toBe(409)
    expect(await json(res)).toMatchObject({ code: 'fact_not_reviewable' })
  })

  it('is a 404 for another tenant’s fact and for a non-uuid', async () => {
    const e = await fresh('Foreign Co')
    const f = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    const res = await post(`/api/knowledge/facts/${f.id}/review`, outsiderTenantMember, {
      action: 'reject',
    })
    expect(res.status).toBe(404)
    expect(await stateOf(f.id)).toBe('accepted')
    expect(
      (await post('/api/knowledge/facts/nope/review', admin, { action: 'reject' })).status
    ).toBe(404)
    for (const [act, body] of [
      ['merge', { into: { kind: 'staging', id: e.id } }],
      ['promote', { id: 'row-1' }],
      ['keep-separate', {}],
    ] as const) {
      const malformed = await post(`/api/knowledge/entities/nope/${act}`, admin, body)
      expect(malformed.status, act).toBe(404)
      // The id's own 404: it is refused before anything is looked up.
      expect(await json(malformed), act).toMatchObject({ error: 'Not found: id' })
    }
  })
})

describe('GET /api/knowledge/entities/:type/:id', () => {
  it('answers a staging entity with every fact and its source', async () => {
    const e = await seedEntity(db, { tenantId, name: 'Card Co', aliases: ['CC'] })
    const a = await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 10 })
    await seedFact(db, {
      tenantId,
      entityId: e.id,
      documentId: docB,
      key: 'visit_day',
      value: 'Friday',
      state: 'rejected',
    })
    const res = await get(`/api/knowledge/entities/crm.customer/${e.id}`, bystander)
    expect(res.status).toBe(200)
    const card: EntityCard = entityCardSchema.parse(await json(res))
    // `customer` is not registered in this file, so there is nothing to promote it to.
    expect(card.entity).toMatchObject({
      kind: 'staging',
      name: 'Card Co',
      aliases: ['CC'],
      promotable: false,
    })
    expect(card.facts).toHaveLength(2)
    expect(card.facts.find(f => f.id === a.id)?.source).toMatchObject({
      documentId: docId,
      documentTitle: 'Contract 2025',
      kind: 'upload',
    })
  })

  it('is a 404 across tenants, for the wrong type, and for an unregistered domain type', async () => {
    const e = await seedEntity(db, { tenantId, name: 'Hidden Card Co' })
    await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    expect(
      (await get(`/api/knowledge/entities/crm.customer/${e.id}`, outsiderTenantMember)).status
    ).toBe(404)
    expect((await get(`/api/knowledge/entities/crm.supplier/${e.id}`, admin)).status).toBe(404)
    expect((await get('/api/knowledge/entities/crm.no_such_type/123', admin)).status).toBe(404)
  })

  it('refuses a bare type in the path with a 400, before any lookup', async () => {
    const e = await seedEntity(db, { tenantId, name: 'Bare Path Co' })
    await seedFact(db, { tenantId, entityId: e.id, documentId: docId, value: 1 })
    for (const path of [
      `/api/knowledge/entities/customer/${e.id}`,
      '/api/knowledge/entities/x/1',
    ]) {
      const res = await get(path, admin)
      expect(res.status, path).toBe(400)
      expect(await json(res)).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    }
  })

  it('answers a staging entity whose type is prefixed with its unit id (a dot in the path)', async () => {
    const e = await seedEntity(db, { tenantId, name: 'Dotted Co', type: 'crm.customer' })
    await seedFact(db, {
      tenantId,
      entityId: e.id,
      entityType: 'crm.customer',
      documentId: docId,
      value: 7,
    })
    const res = await get(`/api/knowledge/entities/crm.customer/${e.id}`, bystander)
    expect(res.status).toBe(200)
    const card: EntityCard = entityCardSchema.parse(await json(res))
    expect(card.entity).toMatchObject({ kind: 'staging', type: 'crm.customer', name: 'Dotted Co' })
    expect(card.facts).toHaveLength(1)
    expect((await get(`/api/knowledge/entities/crm.supplier/${e.id}`, admin)).status).toBe(404)
  })
})

describe('merge and keep-separate', () => {
  it('moves the facts, unions the names, and decides the shared keys again', async () => {
    const target = await seedEntity(db, { tenantId, name: 'Winter gritting (annual plan)' })
    const source = await seedEntity(db, {
      tenantId,
      name: 'Car park gritting — annual plan',
      aliases: ['gritting plan'],
      reviewerUserId: reviewer.userId,
      possibleMatches: [{ kind: 'staging', id: target.id, label: target.name, score: 0.5 }],
    })
    // price: the two disagree → a new conflict. unit: they agree → corroboration.
    // included_in_plans: only the source has it → keeps its state.
    const tPrice = await seedFact(db, {
      tenantId,
      entityId: target.id,
      entityType: 'crm.customer',
      documentId: docId,
      key: 'price_gbp',
      value: 1140,
      observedAt: new Date('2025-01-10T09:00:00Z'),
    })
    const sPrice = await seedFact(db, {
      tenantId,
      entityId: source.id,
      documentId: docB,
      key: 'price_gbp',
      value: 1195,
      observedAt: new Date('2026-02-01T09:00:00Z'),
    })
    const tUnit = await seedFact(db, {
      tenantId,
      entityId: target.id,
      documentId: docId,
      key: 'unit',
      value: 'per site per year',
      state: 'unconfirmed',
      confidence: 0.5,
      observedAt: new Date('2025-01-10T09:00:00Z'),
    })
    await seedFact(db, {
      tenantId,
      entityId: source.id,
      documentId: docB,
      key: 'unit',
      value: 'Per site, per year',
      observedAt: new Date('2026-02-01T09:00:00Z'),
    })
    const sOnly = await seedFact(db, {
      tenantId,
      entityId: source.id,
      documentId: docB,
      key: 'included_in_plans',
      value: 'Premium',
      state: 'unconfirmed',
      confidence: 0.5,
    })

    const res = await post(`/api/knowledge/entities/${source.id}/merge`, reviewer, {
      into: { kind: 'staging', id: target.id },
    })
    expect(res.status).toBe(200)
    const body: EntityActionResponse = entityActionResponseSchema.parse(await json(res))
    expect(body).toMatchObject({
      into: { kind: 'staging', id: target.id },
      movedFacts: 3,
      recomputedKeys: ['price_gbp', 'unit'],
    })
    expect(body.entity.mergedInto).toBe(target.id)

    const facts = await db.query.knowledgeFacts.findMany({
      where: and(eq(knowledgeFacts.tenantId, tenantId), eq(knowledgeFacts.entityId, target.id)),
    })
    expect(facts).toHaveLength(5)
    const byId = new Map(facts.map(f => [f.id, f]))
    expect(byId.get(tPrice.id)).toMatchObject({ state: 'conflicting', conflictsWith: [sPrice.id] })
    expect(byId.get(sPrice.id)).toMatchObject({ state: 'conflicting', conflictsWith: [tPrice.id] })
    expect(byId.get(tUnit.id)?.state).toBe('accepted')
    expect(byId.get(sOnly.id)?.state).toBe('unconfirmed')

    const merged = await db.query.knowledgeEntities.findFirst({
      where: and(eq(knowledgeEntities.tenantId, tenantId), eq(knowledgeEntities.id, target.id)),
    })
    expect(merged?.aliases).toEqual(['Car park gritting — annual plan', 'gritting plan'])

    // Settled: no longer a review item, and a second merge is a 409.
    const list = await review('/api/knowledge/review?kind=possibleMatch&pageSize=200', reviewer)
    expect(list.items.some(i => i.kind === 'possibleMatch' && i.entity.id === source.id)).toBe(
      false
    )
    const again = await post(`/api/knowledge/entities/${source.id}/merge`, reviewer, {
      into: { kind: 'staging', id: target.id },
    })
    expect(again.status).toBe(409)
    expect(await json(again)).toMatchObject({ code: 'entity_settled' })
  })

  it('re-points the facts that NAME the merged entity, and decides their keys again', async () => {
    const people = async (tenant: string) => {
      const short = await seedEntity(db, {
        tenantId: tenant,
        name: 'Marcus',
        type: 'crm.person',
        reviewerUserId: reviewer.userId,
      })
      const full = await seedEntity(db, {
        tenantId: tenant,
        name: 'Marcus Bell',
        type: 'crm.person',
      })
      const other = await seedEntity(db, { tenantId: tenant, name: 'Sophie', type: 'crm.person' })
      return { short, full, other }
    }
    const ref = (id: string) => valueRefOf({ kind: 'staging', type: 'crm.person', id })
    const { short, full, other } = await people(tenantId)
    const manager = (entityId: string, value: string, id: string, documentId: string) =>
      seedFact(db, {
        tenantId,
        entityId,
        documentId,
        key: 'account_manager',
        value,
        valueRef: ref(id),
      })
    // One customer's two sources name the same person two ways; another's really disagree.
    const agrees = await seedEntity(db, { tenantId, name: 'Quayside' })
    const a1 = await manager(agrees.id, 'Marcus Bell', full.id, docId)
    const a2 = await manager(agrees.id, 'Marcus', short.id, docB)
    await linkConflict(db, tenantId, a1.id, a2.id)
    const differs = await seedEntity(db, { tenantId, name: 'Riverside' })
    const b1 = await manager(differs.id, 'Sophie', other.id, docId)
    const b2 = await manager(differs.id, 'Marcus', short.id, docB)
    await linkConflict(db, tenantId, b1.id, b2.id)
    // Another organisation's fact holding the same reference text is never touched.
    const foreignDoc = await seedDocument(db, { tenantId: otherTenantId, title: 'Theirs' })
    const foreignCustomer = await seedEntity(db, { tenantId: otherTenantId, name: 'Theirs' })
    const foreign = await seedFact(db, {
      tenantId: otherTenantId,
      entityId: foreignCustomer.id,
      documentId: foreignDoc.id,
      key: 'account_manager',
      value: 'Marcus',
      valueRef: ref(short.id),
    })

    const res = await post(`/api/knowledge/entities/${short.id}/merge`, reviewer, {
      into: { kind: 'staging', id: full.id },
    })
    expect(res.status).toBe(200)

    const factOf = (id: string) =>
      db.query.knowledgeFacts.findFirst({ where: eq(knowledgeFacts.id, id) })
    expect(await factOf(a1.id)).toMatchObject({ state: 'accepted', conflictsWith: [] })
    expect(await factOf(a2.id)).toMatchObject({
      state: 'accepted',
      conflictsWith: [],
      value: 'Marcus',
      valueRef: ref(full.id),
    })
    expect(await factOf(b1.id)).toMatchObject({ state: 'conflicting', conflictsWith: [b2.id] })
    expect(await factOf(b2.id)).toMatchObject({
      state: 'conflicting',
      conflictsWith: [b1.id],
      valueRef: ref(full.id),
    })
    expect((await factOf(foreign.id))?.valueRef).toBe(ref(short.id))
  })

  it('refuses another type, itself, another tenant’s target, and a non-reviewer', async () => {
    const supplier = await seedEntity(db, { tenantId, name: 'Grit Supplier', type: 'crm.supplier' })
    await seedFact(db, {
      tenantId,
      entityId: supplier.id,
      entityType: 'crm.supplier',
      documentId: docId,
      value: 1,
    })
    const foreign = await seedEntity(db, { tenantId: otherTenantId, name: 'Foreign target' })
    const source = await seedEntity(db, {
      tenantId,
      name: 'Merge Guard Co',
      reviewerUserId: reviewer.userId,
    })
    await seedFact(db, { tenantId, entityId: source.id, documentId: docId, value: 1 })
    for (const into of [
      { kind: 'staging', id: supplier.id },
      { kind: 'staging', id: source.id },
      { kind: 'staging', id: foreign.id },
    ]) {
      const res = await post(`/api/knowledge/entities/${source.id}/merge`, reviewer, { into })
      expect(res.status).toBe(400)
      expect(await json(res)).toMatchObject({ code: 'entity_target_not_found' })
    }
    const res = await post(`/api/knowledge/entities/${source.id}/merge`, bystander, {
      into: { kind: 'staging', id: supplier.id },
    })
    expect(res.status).toBe(403)
  })

  it('promote on an unregistered type is a 400 entity_type_not_promotable', async () => {
    const source = await seedEntity(db, { tenantId, name: 'Promote Me Co' })
    await seedFact(db, { tenantId, entityId: source.id, documentId: docId, value: 1 })
    const res = await post(`/api/knowledge/entities/${source.id}/promote`, admin, { id: 'row-1' })
    expect(res.status).toBe(400)
    expect(await json(res)).toMatchObject({ code: 'entity_type_not_promotable' })
  })

  it('keep-separate closes the possible match and nothing moves', async () => {
    const other = await seedEntity(db, { tenantId, name: 'Separate Co' })
    const source = await seedEntity(db, {
      tenantId,
      name: 'Separate Co Ltd',
      reviewerUserId: reviewer.userId,
      possibleMatches: [{ kind: 'staging', id: other.id, label: other.name, score: 0.5 }],
    })
    await seedFact(db, { tenantId, entityId: source.id, documentId: docId, value: 1 })
    const res = await post(`/api/knowledge/entities/${source.id}/keep-separate`, reviewer)
    expect(res.status).toBe(200)
    const body = entityActionResponseSchema.parse(await json(res))
    expect(body).toMatchObject({ into: null, movedFacts: 0 })
    const row = await db.query.knowledgeEntities.findFirst({
      where: and(eq(knowledgeEntities.tenantId, tenantId), eq(knowledgeEntities.id, source.id)),
    })
    expect(row?.possibleMatches).toBeNull()
    expect(row?.mergedInto).toBeNull()
  })
})

describe('the realtime nudge', () => {
  const nudgesFor = (id: string) =>
    stubs(env)
      .hub.broadcasts.filter(b => b.tenantId === tenantId)
      .filter(b => b.args[0] === 'broadcast')
      .map(b => b.args[1] as { type: string; payload?: { entity?: string; id?: string } })
      .filter(e => e.payload?.id === id)

  it('a review action nudges entity.changed { entity: knowledge, id } tenant-wide', async () => {
    const entity = await seedEntity(db, { tenantId, name: 'Nudge Bakery' })
    const fact = await seedFact(db, {
      tenantId,
      entityId: entity.id,
      documentId: docId,
      value: 7,
      state: 'unconfirmed',
      confidence: 0.4,
      reviewerUserId: reviewer.userId,
    })
    const res = await post(`/api/knowledge/facts/${fact.id}/review`, reviewer, {
      action: 'confirm',
    })
    expect(res.status).toBe(200)
    expect(nudgesFor(fact.id)).toEqual([
      expect.objectContaining({
        type: 'entity.changed',
        payload: { entity: 'knowledge', id: fact.id },
      }),
    ])
    // The badge count goes to the fact's reviewer only — never tenant-wide.
    const counts = stubs(env).hub.broadcasts.filter(
      b =>
        b.tenantId === tenantId &&
        (b.args.at(-1) as { payload?: { entity?: string } }).payload?.entity ===
          'knowledge-review-count'
    )
    expect(counts.at(-1)?.args.slice(0, 2)).toEqual(['broadcastToUsers', [reviewer.userId]])
    expect(counts.every(b => b.args[0] === 'broadcastToUsers')).toBe(true)
  })

  it('merge and keep-separate nudge with the entity id; a refused action sends nothing', async () => {
    const target = await seedEntity(db, { tenantId, name: 'Nudge Target' })
    // A fact the reviewer can see, so the target is visible to them.
    await seedFact(db, { tenantId, entityId: target.id, documentId: docId, value: 2 })
    const merged = await seedEntity(db, {
      tenantId,
      name: 'Nudge Target Ltd',
      reviewerUserId: reviewer.userId,
      possibleMatches: [{ kind: 'staging', id: target.id, label: target.name, score: 0.5 }],
    })
    await seedFact(db, { tenantId, entityId: merged.id, documentId: docId, value: 1 })
    const res = await post(`/api/knowledge/entities/${merged.id}/merge`, reviewer, {
      into: { kind: 'staging', id: target.id },
    })
    expect(res.status).toBe(200)
    expect(nudgesFor(merged.id)).toHaveLength(1)

    const separate = await seedEntity(db, {
      tenantId,
      name: 'Nudge Apart',
      reviewerUserId: reviewer.userId,
      possibleMatches: [{ kind: 'staging', id: target.id, label: target.name, score: 0.5 }],
    })
    await seedFact(db, { tenantId, entityId: separate.id, documentId: docId, value: 1 })
    // Somebody else's item first: a 403, and no nudge.
    expect(
      (await post(`/api/knowledge/entities/${separate.id}/keep-separate`, bystander)).status
    ).toBe(403)
    expect(nudgesFor(separate.id)).toEqual([])
    expect(
      (await post(`/api/knowledge/entities/${separate.id}/keep-separate`, reviewer)).status
    ).toBe(200)
    expect(nudgesFor(separate.id)).toHaveLength(1)
  })
})
