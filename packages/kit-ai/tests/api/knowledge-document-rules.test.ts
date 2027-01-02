/**
 * The knowledge-base access rules, tested at the SERVICE layer (`services/ai/documents.ts`),
 * independently of `routes/ai-documents.ts`. Those routes are examples an app may rewrite;
 * these rules are what a rewrite cannot weaken, so they are pinned here without HTTP:
 *
 * - every entry point asserts its OWN CASL action from the ability it is handed, and refuses a
 *   caller without it with the route's 403 — before it reads anything, even a malformed id;
 * - the tenant predicate, for a person who belongs to TWO tenants (the case where a scope built
 *   from the wrong tenant would still find a row the person could see): lists, facets, reads and
 *   every write by id stay inside the auth context's tenant;
 * - a unit's collection is read only by someone who may open the unit;
 * - who may re-share a document;
 * - the activity rows each write records, through a COLLECTING `defer` — so a row a service
 *   forgot, or wrote inline instead of deferring, fails here whatever a route does around it.
 *
 * Who reads, deletes and retries a document is asked over HTTP: `access-visibility.test.ts`,
 * `ingest-retrieval.test.ts`, `document-upload.test.ts`, `document-reembed.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { documentContentQuerySchema } from '@rocketflare/kit-contracts/ai/embeddings'
import type { StorageService } from '@rocketflare/kit-core/files/internal/storage'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  createTestEnv,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform, testStorage } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  deleteDocument,
  documentFacets,
  documentsHealthFor,
  getDocument,
  getDocumentCard,
  ingestDocumentText,
  listDocuments,
  listPassages,
  readDocumentContent,
  requestContextualizeBackfill,
  requestReembed,
  retryDocument,
  searchDocuments,
  setDocumentVisibility,
} from '../../src/knowledge/documents/documents'
import { ingestText } from '../../src/knowledge/documents/ingest'
import { documents } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
// The app's config is read once it has loaded, so the store is built in a hook.
let storage: StorageService
beforeAll(() => {
  storage = testStorage(env) as StorageService
})
const noDefer = () => {}
const NO_WINDOW = documentContentQuerySchema.parse({})
const quietLogger = { warn: () => {} }

/** A `defer` that collects the deferred work, and a way to run it, as `waitUntil` would. */
function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    pending: () => work.length,
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}

type Tenant = { id: string; name: string; slug: string }
type Person = Awaited<ReturnType<typeof createTestUser>>

/** The auth context the session would carry for this person in this tenant. */
function authFor(
  user: Person,
  tenant: Tenant,
  role: MembershipRole,
  extra: { groups?: AuthContext['groups']; domains?: string[]; features?: string[] } = {}
): AuthContext {
  const features = extra.features ?? []
  return {
    user,
    tenantId: tenant.id,
    tenantUser: { role },
    tenant,
    session: { id: 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility(
      {
        role,
        isGlobalAdmin: false,
        features,
        domainRoles: {},
        actor: {
          kind: 'person',
          via: 'session',
          userId: user.id,
          tenantId: tenant.id,
          role,
          groupIds: (extra.groups ?? []).map(g => g.id),
        },
      },
      kit.units
    ),
    isGlobalAdmin: false,
    features,
    groups: extra.groups ?? [],
    domainRoles: {},
    domains: extra.domains ?? [],
    grantedDomains: [],
  }
}

/** The same person with an ability that grants nothing: what a rewritten route must not let in. */
const powerless = (auth: AuthContext): AuthContext => ({ ...auth, ability: emptyAbility() })

async function insertDocument(
  values: Partial<typeof documents.$inferInsert> & { tenantId: string; title: string }
) {
  const [row] = await db
    .insert(documents)
    .values({ status: 'indexed', content: `Text of ${values.title}.`, ...values })
    .returning()
  if (!row) throw new Error('insertDocument: no row')
  return row
}

async function activityOf(tenantId: string, type: string, subjectId?: string) {
  return db
    .select()
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.tenantId, tenantId),
        eq(activityEvents.type, type),
        subjectId ? eq(activityEvents.subjectId, subjectId) : undefined
      )
    )
}

let tenantA: Tenant
let tenantB: Tenant
let ownerUser: Person
let outsiderUser: Person
let adminUser: Person
/** One person, a member of BOTH tenants, who owns a document in B. */
let dualUser: Person

let owner: AuthContext
let outsider: AuthContext
let admin: AuthContext
let dualInA: AuthContext
let dualInB: AuthContext

let openDoc: { id: string }
let hrDoc: { id: string }
let bDoc: { id: string }

beforeAll(async () => {
  tenantA = await createTestTenant(db)
  tenantB = await createTestTenant(db)
  const person = async (tenant: Tenant, role: MembershipRole) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, role)
    return user
  }
  ownerUser = await person(tenantA, 'member')
  outsiderUser = await person(tenantA, 'member')
  adminUser = await person(tenantA, 'admin')
  dualUser = await person(tenantA, 'member')
  await linkUserToTenant(db, dualUser.id, tenantB.id, 'member')

  owner = authFor(ownerUser, tenantA, 'member')
  outsider = authFor(outsiderUser, tenantA, 'member')
  admin = authFor(adminUser, tenantA, 'admin')
  dualInA = authFor(dualUser, tenantA, 'member')
  dualInB = authFor(dualUser, tenantB, 'member')

  openDoc = await insertDocument({
    tenantId: tenantA.id,
    ownerUserId: ownerUser.id,
    title: 'Office handbook',
    source: 'rules-a-source',
  })
  hrDoc = await insertDocument({
    tenantId: tenantA.id,
    ownerUserId: adminUser.id,
    title: 'HR collection page',
    domain: 'hr',
  })

  // Tenant B: a tenant-wide document of the dual member's own.
  // Indexed for real, so search has its passages to find (in B, and never in A).
  bDoc = (
    await ingestText(
      db,
      cfg,
      testPlatform(env),
      {
        tenantId: tenantB.id,
        userId: dualUser.id,
        title: 'Other organisation notes',
        text: 'Zanzibar quarterly figures belong to the other organisation.',
        source: 'rules-b-only-source',
        contentType: 'text/x-b-only',
      },
      { units: testHost.units, contracts: testHost.contracts }
    )
  ).document
})

const scopeOf = (auth: AuthContext) => ({
  db,
  units: testHost.units,
  contracts: testHost.contracts,
  tenantId: auth.tenantId ?? '',
  auth,
})

// ---- the CASL action, per entry point -------------------------------------------------------------

describe('every entry point asserts its own CASL action first', () => {
  /** Each call made with an ability granting nothing, and (where it takes one) a malformed id. */
  const refusals: Array<[string, (auth: AuthContext) => Promise<unknown>]> = [
    [
      'ingestDocumentText',
      auth =>
        ingestDocumentText(
          {
            ...scopeOf(auth),
            cfg,
            platform: testPlatform(env),
            defer: noDefer,
            jobs: testPlatform(env).jobs,
          },
          { title: 't', text: 'x' }
        ),
    ],
    ['listDocuments', auth => listDocuments(scopeOf(auth), { page: 1, pageSize: 20 })],
    [
      'searchDocuments',
      auth =>
        searchDocuments(
          { db, cfg, platform: testPlatform(env), auth, defer: noDefer },
          { query: 'x', limit: 5 }
        ),
    ],
    [
      'documentFacets',
      auth => documentFacets({ ...scopeOf(auth), cfg, platform: testPlatform(env) }),
    ],
    ['getDocument', auth => getDocument(scopeOf(auth), 'not-a-uuid')],
    ['readDocumentContent', auth => readDocumentContent(scopeOf(auth), 'not-a-uuid', NO_WINDOW)],
    ['listPassages', auth => listPassages(scopeOf(auth), 'not-a-uuid', { page: 1, pageSize: 20 })],
    ['getDocumentCard', auth => getDocumentCard(scopeOf(auth), 'not-a-uuid')],
    [
      'documentsHealthFor',
      auth => documentsHealthFor({ ...scopeOf(auth), cfg, platform: testPlatform(env) }),
    ],
    [
      'requestReembed',
      auth =>
        requestReembed({
          ...scopeOf(auth),
          cfg,
          platform: testPlatform(env),
          defer: noDefer,
          jobs: testPlatform(env).jobs,
        }),
    ],
    [
      'requestContextualizeBackfill',
      auth =>
        requestContextualizeBackfill(
          { ...scopeOf(auth), defer: noDefer, jobs: testPlatform(env).jobs },
          { path: '/x' }
        ),
    ],
    [
      'deleteDocument',
      auth =>
        deleteDocument(
          { ...scopeOf(auth), defer: noDefer, logger: quietLogger, storage },
          'not-a-uuid'
        ),
    ],
    [
      'retryDocument',
      auth =>
        retryDocument({ ...scopeOf(auth), defer: noDefer, jobs: testPlatform(env).jobs }, 'x'),
    ],
    [
      'setDocumentVisibility',
      auth =>
        setDocumentVisibility(
          {
            ...scopeOf(auth),
            defer: noDefer,
            realtime: { defer: noDefer, hub: testHub(env) },
          },
          'not-a-uuid',
          { visibility: 'tenant', groupIds: [] }
        ),
    ],
  ]

  for (const [name, call] of refusals) {
    it(`${name}: 403 for a caller whose ability grants nothing, before the id's 404`, async () => {
      await expect(call(powerless(admin))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
    })
  }

  it('the upkeep entry points refuse a member (`manage Document` is admin+)', async () => {
    for (const call of [
      () => documentsHealthFor({ ...scopeOf(owner), cfg, platform: testPlatform(env) }),
      () =>
        requestReembed({
          ...scopeOf(owner),
          cfg,
          platform: testPlatform(env),
          defer: noDefer,
          jobs: testPlatform(env).jobs,
        }),
      () =>
        requestContextualizeBackfill(
          { ...scopeOf(owner), defer: noDefer, jobs: testPlatform(env).jobs },
          { path: '/x' }
        ),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403 })
    }
  })
})

// ---- the tenant predicate, for a member of two tenants ---------------------------------------------

describe('the tenant predicate holds for a person in two tenants', () => {
  it('the list in A never carries their own tenant-wide document from B', async () => {
    const inA = await listDocuments(scopeOf(dualInA), { page: 1, pageSize: 100 })
    expect(inA.items.map(d => d.id)).not.toContain(bDoc.id)
    expect(inA.items.map(d => d.id)).toContain(openDoc.id)
    expect(inA.total).toBe(inA.items.length)
    const inB = await listDocuments(scopeOf(dualInB), { page: 1, pageSize: 100 })
    expect(inB.items.map(d => d.id)).toEqual([bDoc.id])
    expect(inB.total).toBe(1)
  })

  it("facets in A never name a value only B's document carries", async () => {
    const facets = await documentFacets({ ...scopeOf(dualInA), cfg, platform: testPlatform(env) })
    expect(facets.sources.map(s => s.value)).not.toContain('rules-b-only-source')
    expect(facets.contentTypes.map(s => s.value)).not.toContain('text/x-b-only')
    expect(facets.sources.map(s => s.value)).toContain('rules-a-source')
  })

  it("every read and write by id in A answers B's document with the absent 404", async () => {
    const notFound = { statusCode: 404, message: 'Document not found' }
    const a = scopeOf(dualInA)
    await expect(getDocument(a, bDoc.id)).rejects.toMatchObject(notFound)
    await expect(readDocumentContent(a, bDoc.id, NO_WINDOW)).rejects.toMatchObject(notFound)
    await expect(listPassages(a, bDoc.id, { page: 1, pageSize: 20 })).rejects.toMatchObject(
      notFound
    )
    await expect(getDocumentCard(a, bDoc.id)).rejects.toMatchObject(notFound)
    await expect(
      deleteDocument({ ...a, defer: noDefer, logger: quietLogger, storage }, bDoc.id)
    ).rejects.toMatchObject(notFound)
    await expect(
      retryDocument({ ...a, defer: noDefer, jobs: testPlatform(env).jobs }, bDoc.id)
    ).rejects.toMatchObject(notFound)
    await expect(
      setDocumentVisibility(
        { ...a, defer: noDefer, realtime: { defer: noDefer, hub: testHub(env) } },
        bDoc.id,
        { visibility: 'tenant', groupIds: [] }
      )
    ).rejects.toMatchObject(notFound)
    // ...and the row is untouched.
    expect(await getDocument(scopeOf(dualInB), bDoc.id)).toMatchObject({ id: bDoc.id })
  })
})

// ---- visibility ------------------------------------------------------------------------------------

describe('document visibility on every read', () => {
  it("a unit's collection is read only by someone who may open the unit, admins included", async () => {
    await expect(getDocument(scopeOf(admin), hrDoc.id)).rejects.toMatchObject({ statusCode: 404 })
    const withHr = authFor(adminUser, tenantA, 'admin', { domains: ['hr'] })
    await expect(getDocument(scopeOf(withHr), hrDoc.id)).resolves.toMatchObject({ id: hrDoc.id })
  })
})

// ---- who may act on one document or file -----------------------------------------------------------

describe('who may delete, retry or re-share a document', () => {
  it('visibility: a non-owner member is 403; the owner may restrict it, recorded and nudged', async () => {
    const doc = await insertDocument({
      tenantId: tenantA.id,
      ownerUserId: ownerUser.id,
      title: 'Share me',
    })
    const realtimeWork = collectingDefer()
    const realtime: Realtime = { defer: realtimeWork.defer, hub: testHub(env) }
    await expect(
      setDocumentVisibility({ ...scopeOf(outsider), defer: noDefer, realtime }, doc.id, {
        visibility: 'groups',
        groupIds: [],
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You can only change the visibility of documents you added',
    })
    expect(realtimeWork.pending()).toBe(0)
    const { defer, flush } = collectingDefer()
    const updated = await setDocumentVisibility({ ...scopeOf(owner), defer, realtime }, doc.id, {
      visibility: 'groups',
      groupIds: [],
    })
    expect(updated).toMatchObject({ id: doc.id, visibility: 'groups', groups: [] })
    // The outsider no longer sees it; the nudge waits in `realtime.defer`.
    await expect(getDocument(scopeOf(outsider), doc.id)).rejects.toMatchObject({ statusCode: 404 })
    expect(realtimeWork.pending()).toBe(1)
    await flush()
    expect(await activityOf(tenantA.id, 'document.visibility_changed', doc.id)).toMatchObject([
      { userId: ownerUser.id, metadata: { visibility: 'groups', groupIds: [] } },
    ])
  })
})

// ---- the activity rows of the remaining writes ------------------------------------------------------

describe('activity rows go through the caller defer', () => {
  it('ingest records document.ingested once; the same text again records nothing', async () => {
    const tenant = await createTestTenant(db)
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, 'member')
    const auth = authFor(user, tenant, 'member')
    const { defer, flush, pending } = collectingDefer()
    const deps = {
      ...scopeOf(auth),
      cfg,
      platform: testPlatform(env),
      defer,
      jobs: testPlatform(env).jobs,
    }
    const first = await ingestDocumentText(deps, { title: 'Note', text: 'A short note.' })
    expect(first).toMatchObject({ deduplicated: false, ownerUserId: user.id })
    const again = await ingestDocumentText(deps, { title: 'Note', text: 'A short note.' })
    expect(again).toMatchObject({ id: first.id, deduplicated: true })
    expect(pending()).toBe(1)
    await flush()
    expect(await activityOf(tenant.id, 'document.ingested')).toMatchObject([
      { userId: user.id, subjectId: first.id },
    ])
  })
})
