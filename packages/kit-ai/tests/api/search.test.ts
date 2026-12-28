/**
 * `GET /api/search` over real rows: each of the kit's lists shows a reader what they may open and
 * nothing else. A hidden document gives no title, fact or name; another organisation's rows never
 * appear; a chat is its owner's alone; people are for whoever may open Settings → People. Then the
 * two filters it added to document search, `about` and the day written.
 */
import { contracts } from '@kit-app/shared/contracts'
import {
  type SearchEverythingResponse,
  searchEverythingResponseSchema,
} from '@rocketflare/kit-contracts/search'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { groupMembers, groups, groupTypes } from '@rocketflare/kit-core/schema'
import type { SearchContext } from '@rocketflare/kit-core/search/search'
import { searchListsOf } from '@rocketflare/kit-core/search/search'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { chunks, conversations } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()
/** Stands in for the column: these tests find documents by word. */
const EMBEDDING = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0))

interface Person {
  id: string
  cookie: Record<string, string>
}
let tenantId: string
let otherId: string
let admin: Person
let inGroup: Person
let outsider: Person
let stranger: Person
let openId: string
let secretId: string
let courtId: string

async function person(tenant: string, role: 'admin' | 'member', name: string): Promise<Person> {
  const user = await createTestUser(db, { name })
  await linkUserToTenant(db, user.id, tenant, role)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant))
  return { id: user.id, cookie }
}

async function search(who: Person, q: string, more = ''): Promise<SearchEverythingResponse> {
  const path = `/api/search?q=${encodeURIComponent(q)}${more}`
  const res = await request(path, { headers: who.cookie }, { env })
  expect(res.status).toBe(200)
  const answer = searchEverythingResponseSchema.parse(await json(res))
  expect(answer.unanswered).toEqual([])
  return answer
}
const titles = (answer: SearchEverythingResponse, kind: string) =>
  answer.groups.find(g => g.kind === kind)?.items.map(i => i.title) ?? []

async function passage(documentId: string, text: string) {
  await db.insert(chunks).values({
    tenantId,
    documentId,
    seq: 0,
    text,
    tokenCount: 8,
    charStart: 0,
    embedding: EMBEDDING,
  })
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const other = (await createTestTenant(db)).id
  otherId = other
  admin = await person(tenantId, 'admin', 'Ada Larkspur')
  inGroup = await person(tenantId, 'member', 'Ingrid Vale')
  outsider = await person(tenantId, 'member', 'Otis Larkspur')
  stranger = await person(other, 'admin', 'Stella Larkspur')
  for (const t of [tenantId, other])
    await setTenantOverride(db, contracts, 'knowledge-facts', t, true, admin.id)

  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Team' }).returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: 'Finance' })
    .returning()
  const groupId = group?.id ?? ''
  await db.insert(groupMembers).values({ tenantId, groupId, userId: inGroup.id })

  const open = await seedDocument(db, {
    tenantId,
    title: 'Larkspur handbook',
    createdAt: new Date('2025-03-01T09:00:00Z'),
  })
  const secret = await seedDocument(db, {
    tenantId,
    title: 'Larkspur closure plan',
    groupIds: [groupId],
    createdAt: new Date('2026-03-01T09:00:00Z'),
  })
  openId = open.id
  secretId = secret.id
  await passage(openId, 'The Larkspur boiler is inspected every spring.')
  await passage(secretId, 'Larkspur closes in the autumn.')
  courtId = (await seedEntity(db, { tenantId, name: 'Larkspur Court' })).id
  await seedFact(db, {
    tenantId,
    entityId: courtId,
    documentId: openId,
    key: 'boiler_age',
    value: 9,
  })
  await seedFact(db, {
    tenantId,
    entityId: courtId,
    documentId: secretId,
    key: 'closing',
    value: 77,
  })
  const hidden = await seedEntity(db, { tenantId, name: 'Larkspur Holdings' })
  await seedFact(db, {
    tenantId,
    entityId: hidden.id,
    documentId: secretId,
    key: 'price',
    value: 5,
  })
  await db.insert(conversations).values([
    {
      tenantId,
      userId: outsider.id,
      title: 'Larkspur questions',
      provider: 'anthropic',
      model: 'm',
    },
    { tenantId, userId: admin.id, title: 'Larkspur board', provider: 'anthropic', model: 'm' },
  ])
  // The first request loads the search code, which on a busy machine can take a list past its limit.
  await request('/api/search?q=larkspur', { headers: admin.cookie }, { env })
})

describe('GET /api/search', () => {
  it('shows a reader the names, facts and documents they may open, and nothing of the rest', async () => {
    const mine = await search(outsider, 'larkspur')
    expect(titles(mine, 'record')).toEqual(['Larkspur Court'])
    expect(titles(mine, 'fact')).toEqual(['Boiler age: 9'])
    expect(titles(mine, 'document')).toEqual(['Larkspur handbook'])
    expect(JSON.stringify(mine)).not.toMatch(/closure|Holdings|autumn|Closing: 77/)

    const theirs = await search(inGroup, 'larkspur')
    expect(titles(theirs, 'record').sort()).toEqual(['Larkspur Court', 'Larkspur Holdings'])
    expect(titles(theirs, 'fact')).toHaveLength(3)
    expect(titles(theirs, 'document').sort()).toEqual([
      'Larkspur closure plan',
      'Larkspur handbook',
    ])
  })

  it('shows another organisation none of it', async () => {
    const answer = await search(stranger, 'larkspur')
    expect(titles(answer, 'person')).toEqual(['Stella Larkspur'])
    expect(answer.groups.map(g => g.kind)).toEqual(['person'])
  })

  it('filters by organisation in the query itself, not only through row-level security', async () => {
    const asked = { q: 'larkspur', limit: 5, signal: new AbortController().signal }
    // The test's own connection is the database owner's, which no policy binds.
    const as = (tenant: string) =>
      ({ db, tenantId: tenant, userId: outsider.id }) as unknown as SearchContext
    const lists = searchListsOf(testHost.units).map(l => l.list)
    const names = async (kind: string, tenant: string) => {
      const found = await lists.find(l => l.kind === kind)?.find(as(tenant), asked)
      return found?.map(i => i.title)
    }
    expect(await names('person', tenantId)).toEqual(['Ada Larkspur', 'Otis Larkspur'])
    expect(await names('person', otherId)).toEqual(['Stella Larkspur'])
    expect(await names('chat', tenantId)).toEqual(['Larkspur questions'])
    expect(await names('chat', otherId)).toEqual([])
  })

  it('keeps chats to their owner, and people to whoever manages them', async () => {
    const member = await search(outsider, 'larkspur')
    expect(titles(member, 'chat')).toEqual(['Larkspur questions'])
    expect(titles(member, 'person')).toEqual([])
    const manager = await search(admin, 'larkspur')
    expect(titles(manager, 'chat')).toEqual(['Larkspur board'])
    expect(titles(manager, 'person')).toEqual(['Ada Larkspur', 'Otis Larkspur'])
  })

  it('finds what a whole question names, and answers only the kinds asked for', async () => {
    const answer = await search(
      outsider,
      'how old is the boiler at Larkspur Court?',
      '&kinds=record'
    )
    expect(answer.groups).toHaveLength(1)
    expect(answer.groups[0]?.items[0]).toMatchObject({
      title: 'Larkspur Court',
      href: `/knowledge/entities/crm.customer/${courtId}`,
    })
  })

  it('lists documents without asking a model, so it works where none is configured', async () => {
    const run = vi.fn(async () => Promise.reject(new Error('no model')))
    const path = '/api/search?q=boiler&kinds=document'
    const res = await request(
      path,
      { headers: outsider.cookie },
      { env: createTestEnv({ AI: { run } as never }) }
    )
    expect(titles(searchEverythingResponseSchema.parse(await json(res)), 'document')).toEqual([
      'Larkspur handbook',
    ])
    expect(run).not.toHaveBeenCalled()
  })

  it('finds a document by part of its title, and lists none for what matches nothing', async () => {
    expect(titles(await search(outsider, 'handb'), 'document')).toEqual(['Larkspur handbook'])
    expect(titles(await search(outsider, 'clos'), 'document')).toEqual([])
    expect(titles(await search(inGroup, 'clos'), 'document')).toEqual(['Larkspur closure plan'])
    expect((await search(inGroup, 'zzzz')).groups).toEqual([])
  })

  it('matches % and _ as themselves', async () => {
    // Records and documents are left out: they also find what is spelled nearly the same.
    const byName = '&kinds=person,chat,fact'
    for (const q of ['%', 'L_rkspur']) {
      expect((await search(admin, q, byName)).groups).toEqual([])
    }
  })

  it('has no records or facts while facts are off', async () => {
    const dark = (await createTestTenant(db)).id
    const someone = await person(dark, 'admin', 'Dora Dim')
    await seedEntity(db, { tenantId: dark, name: 'Dim Larkspur' })
    expect((await search(someone, 'larkspur')).groups).toEqual([])
    const res = await documents(someone, { about: { type: 'crm.customer', id: courtId } })
    expect(res.status).toBe(404)
  })
})

function documents(who: Person, filters: object) {
  return request(
    '/api/ai/documents/search',
    { method: 'POST', headers: who.cookie },
    { env, json: { query: 'larkspur', filters } }
  )
}
async function found(who: Person, filters: object) {
  const res = await documents(who, filters)
  expect(res.status).toBe(200)
  const { hits } = await json<{ hits: { title: string }[] }>(res)
  return hits.map(h => h.title).sort()
}

describe('the document filters', () => {
  it('`about` keeps the documents a fact about it was read from, of those the reader may open', async () => {
    const about = { type: 'crm.customer', id: courtId }
    expect(await found(inGroup, { about })).toEqual(['Larkspur closure plan', 'Larkspur handbook'])
    expect(await found(outsider, { about })).toEqual(['Larkspur handbook'])
    expect(await found(inGroup, { about: { ...about, id: crypto.randomUUID() } })).toEqual([])
  })

  it('the day written takes both ends, and refuses a range that ends first', async () => {
    const day = '2025-03-01'
    expect(await found(inGroup, { writtenFrom: day, writtenTo: day })).toEqual([
      'Larkspur handbook',
    ])
    expect(await found(inGroup, { writtenFrom: '2025-03-02' })).toEqual(['Larkspur closure plan'])
    const res = await documents(inGroup, { writtenFrom: '2026-01-01', writtenTo: day })
    expect(res.status).toBe(400)
  })
})
