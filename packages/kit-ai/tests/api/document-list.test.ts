/**
 * `GET /api/ai/documents` as the documents list asks it: search, who added it, type, facts and
 * order, and what the filters offer (`GET /facets`, `list`). Every filter only narrows what the
 * reader may see: a restricted document and another organisation's give away no title, owner or
 * count, through a filter, the total, the facets or the work under way.
 */
import { loadConfig } from '@kit-app/config'
import { groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { contracts } from '@kit-app/shared/contracts'
import {
  documentFacetsSchema,
  documentListQuerySchema,
} from '@rocketflare/kit-contracts/ai/embeddings'
import { listDocumentsRoute } from '@rocketflare/kit-contracts/routes/documents'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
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
  useKnowledgeEntityTypes,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { listDocuments } from '../../src/knowledge/documents/documents'
import { documents } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()

type Tenant = Awaited<ReturnType<typeof createTestTenant>>
interface Person {
  id: string
  name: string
  tenant: Tenant
  user: Awaited<ReturnType<typeof createTestUser>>
  headers: Record<string, string>
}
let here: Tenant
let there: Tenant
let ana: Person
let ben: Person
let cat: Person
let outsider: Person
let stranger: Person
let groupId: string

async function person(tenant: Tenant, name: string): Promise<Person> {
  const user = await createTestUser(db, { name })
  await linkUserToTenant(db, user.id, tenant.id, 'member')
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  return { id: user.id, name, tenant, user, headers }
}

async function add(
  title: string,
  day: number,
  owner: Person | null,
  more: Partial<typeof documents.$inferInsert> = {},
  tenant = here,
  groupIds?: string[]
) {
  const doc = await seedDocument(db, {
    tenantId: tenant.id,
    title,
    ownerUserId: owner?.id ?? null,
    groupIds,
    createdAt: new Date(Date.UTC(2025, 0, day)),
  })
  await db
    .update(documents)
    .set({ title, ...more })
    .where(eq(documents.id, doc.id))
  return doc.id
}

async function list(who: Person, query: Record<string, string> = {}) {
  const res = await request(
    `/api/ai/documents?${new URLSearchParams(query)}`,
    { headers: who.headers },
    { env }
  )
  expect(res.status).toBe(200)
  return listDocumentsRoute.response.parse(await json(res))
}
const titles = async (who: Person, query: Record<string, string> = {}) =>
  (await list(who, query)).items.map(d => d.title)
async function facets(who: Person) {
  const res = await request('/api/ai/documents/facets', { headers: who.headers }, { env })
  return documentFacetsSchema.parse(await json(res)).list
}

/** The service itself, as the route calls it for this person. */
async function progressFor(who: Person, features: string[]) {
  const auth = {
    user: who.user,
    tenantId: who.tenant.id,
    tenantUser: { role: 'member' },
    tenant: who.tenant,
    session: { id: 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility(
      {
        role: 'member',
        isGlobalAdmin: false,
        features,
        domainRoles: {},
        actor: {
          kind: 'person',
          via: 'session',
          userId: who.id,
          tenantId: who.tenant.id,
          role: 'member',
          groupIds: [],
        },
      },
      kit.units
    ),
    isGlobalAdmin: false,
    features,
    groups: [],
    domainRoles: {},
    domains: [],
    grantedDomains: [],
  } as unknown as AuthContext
  const reading = { cfg: loadConfig(env), platform: testPlatform(env), units: testHost.units }
  const one = documentListQuerySchema.parse({ pageSize: 1, q: 'nothing is called this' })
  return listDocuments({ db, tenantId: who.tenant.id, auth, reading }, one)
}

beforeAll(async () => {
  here = await createTestTenant(db)
  there = await createTestTenant(db)
  ana = await person(here, 'Ana Ruiz')
  ben = await person(here, 'Ben Okafor')
  cat = await person(here, 'Cat Lindqvist')
  outsider = await person(here, 'Olu Bright')
  stranger = await person(there, 'Stranger')
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId: here.id, name: 'Department' })
    .returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId: here.id, groupTypeId: type?.id ?? '', name: 'Board' })
    .returning()
  groupId = group?.id ?? ''
  await db.insert(groupMembers).values({ tenantId: here.id, groupId, userId: ana.id })

  await add('banana prices', 1, ana, { source: 'prices.csv', contentType: 'text/csv' })
  await add('Apple 100% juice', 2, ana, { source: 'upload' })
  await add('Apple 1000 crates', 3, ben, {
    source: 'crates_v2.pdf',
    contentType: 'application/pdf',
  })
  await add('Weekly digest', 4, ben, { source: 'agent:weekly-digest' })
  await add('Synced mail', 5, ben, { source: 'm365:mail', origin: 'integration' })
  await add('Scan', 6, ben, {
    status: 'failed',
    source: 'scan.pdf',
    contentType: 'application/pdf',
  })
  // Only its owner and the board: nothing of it may show to `outsider`.
  await add('Zebra pay review', 7, cat, { contentType: 'text/html' }, here, [groupId])
  await add('Foreign apple', 8, stranger, {}, there)
})
afterAll(() => useKnowledgeEntityTypes(null))

const OPEN = [
  'Scan',
  'Synced mail',
  'Weekly digest',
  'Apple 1000 crates',
  'Apple 100% juice',
  'banana prices',
]

describe('the list filters', () => {
  it('newest first, or by title or age, with ties paged once each', async () => {
    expect(await titles(outsider)).toEqual(OPEN)
    expect(await titles(outsider, { sort: 'createdAt' })).toEqual([...OPEN].reverse())
    const byTitle = await titles(outsider, { sort: 'title' })
    // Case does not decide the order.
    expect(byTitle.indexOf('banana prices')).toBeLessThan(byTitle.indexOf('Scan'))
    expect(await titles(outsider, { sort: '-title' })).toEqual([...byTitle].reverse())
    const pages = await Promise.all(
      ['1', '2', '3'].map(page => titles(outsider, { page, pageSize: '2', sort: 'title' }))
    )
    expect(pages.flat()).toEqual(byTitle)
  })

  it('searches titles and file names, taking % and _ literally', async () => {
    expect(await titles(outsider, { q: 'APPLE' })).toEqual([
      'Apple 1000 crates',
      'Apple 100% juice',
    ])
    expect(await titles(outsider, { q: '100%' })).toEqual(['Apple 100% juice'])
    expect(await titles(outsider, { q: 'crates_' })).toEqual(['Apple 1000 crates'])
    expect(await titles(outsider, { q: 's_a' })).toEqual([])
    expect(await titles(outsider, { q: 'prices.csv' })).toEqual(['banana prices'])
  })

  it('by who added it: an agent’s and an integration’s are nobody’s', async () => {
    const rows = (await list(outsider)).items
    expect(rows.map(d => d.owner?.name ?? null)).toEqual([
      ben.name,
      null,
      null,
      ben.name,
      ana.name,
      ana.name,
    ])
    expect(await titles(outsider, { owner: ben.id })).toEqual(['Scan', 'Apple 1000 crates'])
    expect(await titles(outsider, { owner: 'none' })).toEqual(['Synced mail', 'Weekly digest'])
    expect((await list(outsider, { owner: `${ana.id},none` })).pagination.total).toBe(4)
  })

  it('by type, by status, and together', async () => {
    expect(await titles(outsider, { type: 'application/pdf,text/csv' })).toEqual([
      'Scan',
      'Apple 1000 crates',
      'banana prices',
    ])
    expect(await titles(outsider, { status: 'failed' })).toEqual(['Scan'])
    expect(await titles(outsider, { type: 'application/pdf', owner: ben.id, q: 'crates' })).toEqual(
      ['Apple 1000 crates']
    )
  })

  it('400s an unknown order, facts state or owner', async () => {
    for (const query of ['sort=owner', 'facts=all', 'owner=ana']) {
      const res = await request(
        `/api/ai/documents?${query}`,
        { headers: outsider.headers },
        { env }
      )
      expect([query, res.status]).toEqual([query, 400])
    }
  })
})

describe('what a hidden document gives away', () => {
  it('nothing, by search, owner, type, order or total', async () => {
    for (const query of <Record<string, string>[]>[
      { q: 'zebra' },
      { owner: cat.id },
      { type: 'text/html' },
    ]) {
      expect(await list(outsider, query)).toMatchObject({ items: [], pagination: { total: 0 } })
      expect(await titles(ana, query)).toEqual(['Zebra pay review'])
    }
    expect((await list(outsider, { sort: '-title' })).pagination.total).toBe(6)
    expect((await list(ana)).pagination.total).toBe(7)
  })

  it('nor do the filter choices: its owner and type are absent', async () => {
    const open = await facets(outsider)
    expect(open?.owners.map(o => [o.name, o.count])).toEqual([
      [ana.name, 2],
      [ben.name, 2],
    ])
    expect(open?.unowned).toBe(2)
    expect(open?.contentTypes).toEqual([
      { value: 'text/plain', count: 3 },
      { value: 'application/pdf', count: 2 },
      { value: 'text/csv', count: 1 },
    ])
    const board = await facets(ana)
    expect(board?.owners.map(o => o.name)).toContain(cat.name)
    expect(board?.contentTypes.map(t => t.value)).toContain('text/html')
  })

  it('another organisation reads only its own', async () => {
    expect(await titles(stranger)).toEqual(['Foreign apple'])
    expect(await titles(stranger, { q: 'apple' })).toEqual(['Foreign apple'])
    expect(await titles(stranger, { owner: ana.id })).toEqual([])
    expect((await facets(stranger))?.owners.map(o => o.name)).toEqual(['Stranger'])
    expect(await titles(outsider, { owner: stranger.id })).toEqual([])
  })
})

describe('the facts filters and the work under way', () => {
  const customer = { type: 'crm.customer', label: 'Customer', facts: z.object({ fee: z.string() }) }
  const waiting = { factsQueuedAt: new Date() }

  it('answer nothing while facts are off', async () => {
    useKnowledgeEntityTypes([customer])
    for (const facts of ['review', 'unread', 'waiting']) {
      expect(await list(outsider, { facts })).toMatchObject({
        items: [],
        pagination: { total: 0 },
      })
    }
  })

  it('to review, needing reading, and being read, as each row says', async () => {
    useKnowledgeEntityTypes([customer])
    const org = await createTestTenant(db)
    const who = await person(org, 'Reader')
    const boss = await person(org, 'Boss')
    await setTenantOverride(db, contracts, 'knowledge-facts', org.id, true, who.id)
    const [type] = await db
      .insert(groupTypes)
      .values({ tenantId: org.id, name: 'Department' })
      .returning()
    const [closed] = await db
      .insert(groups)
      .values({ tenantId: org.id, groupTypeId: type?.id ?? '', name: 'Closed' })
      .returning()
    const hidden = [closed?.id ?? '']
    const read = { contentHash: 'h', factsReadHash: 'h' }
    const doubtful = await add('Doubtful', 1, who, read, org)
    await add('Settled', 2, who, read, org)
    await add('Never read', 3, who, { contentHash: 'h' }, org)
    await add('Text changed', 4, who, { contentHash: 'new', factsReadHash: 'h' }, org)
    await add('Stopped', 12, who, { ...read, factsReadWith: '' }, org)
    await add('Reading', 5, who, { contentHash: 'h', ...waiting }, org)
    // A claim nothing came of: it is not running, so it reads as not read.
    const old = new Date(Date.now() - 72 * 3600_000)
    await add('Lost', 6, who, { contentHash: 'h', factsQueuedAt: old }, org)
    await add('Converting', 7, who, { status: 'pending', content: null }, org)
    await add('Broken', 8, who, { status: 'failed', ...waiting }, org)
    const secret = await add('Hidden doubt', 9, boss, read, org, hidden)
    await add('Hidden reading', 10, boss, { contentHash: 'h', ...waiting }, org, hidden)
    await add('Hidden converting', 11, boss, { status: 'pending' }, org, hidden)
    const entity = await seedEntity(db, { tenantId: org.id, name: 'Acme' })
    for (const documentId of [doubtful, secret]) {
      await seedFact(db, {
        tenantId: org.id,
        entityId: entity.id,
        documentId,
        key: 'fee',
        value: '1',
        state: 'unconfirmed',
        confidence: 0.3,
      })
    }

    expect(await titles(who, { facts: 'review' })).toEqual(['Doubtful'])
    expect(await titles(who, { facts: 'waiting' })).toEqual(['Reading'])
    expect(await titles(who, { facts: 'unread' })).toEqual([
      'Stopped',
      'Lost',
      'Text changed',
      'Never read',
    ])
    const state = Object.fromEntries((await list(who)).items.map(d => [d.title, d.facts?.state]))
    expect(state).toMatchObject({
      Doubtful: 'read',
      'Never read': 'unread',
      'Text changed': 'outdated',
      Stopped: 'unfinished',
      Reading: 'waiting',
      Lost: 'unread',
    })
    expect(await titles(boss, { facts: 'review' })).toEqual(['Hidden doubt', 'Doubtful'])

    // Over every page and past the filters, but never a document the reader cannot open.
    const mine = await progressFor(who, ['knowledge-facts'])
    expect(mine).toMatchObject({ total: 0, progress: { indexing: 1, reading: 1 } })
    expect((await progressFor(boss, ['knowledge-facts'])).progress).toEqual({
      indexing: 2,
      reading: 2,
    })
    expect((await progressFor(who, [])).progress).toEqual({ indexing: 1, reading: 0 })
    expect((await progressFor(stranger, ['knowledge-facts'])).progress).toEqual({
      indexing: 0,
      reading: 0,
    })
  })
})
