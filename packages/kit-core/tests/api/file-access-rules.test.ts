/**
 * The file access rules, tested at the SERVICE layer (`services/ai/files.ts`), independently of
 * `routes/files.ts`, which an app may rewrite:
 *
 * - `openFile` and `deleteFile` assert `read File` from the ability they are handed, before any
 *   lookup and before a malformed id's 404;
 * - a knowledge-base original is no file at all to a reader its document is hidden from, and an
 *   orphaned one is hidden: only a document of the file's own tenant counts;
 * - the header a file name is sent in, a copy without the knowledge unit, and 503 only after the
 *   lookups.
 *
 * Who may read and delete which file, and how it is served: `files.test.ts` and the knowledge
 * unit's `access-visibility.test.ts`.
 */

import { files, groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { documentGroups, documents } from '@rocketflare/kit-ai/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testStorage } from '@rocketflare/kit-testkit/fixtures/platform'
import { beforeAll, describe, expect, it } from 'vitest'
import { deleteFile, openFile } from '../../src/files/files'
import type { StorageService } from '../../src/files/internal/storage'
import type { AuthContext } from '../../src/http/types'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '../../src/permissions/internal/abilities'
import { KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()
const env = createTestEnv()
// The app's config is read once it has loaded, so the store is built in a hook.
let storage: StorageService
beforeAll(() => {
  storage = testStorage(env) as StorageService
})
const ABSENT = '00000000-0000-4000-8000-000000000000'
const noDefer = () => {}
const quietLogger = { warn: () => {} }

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

async function insertFile(values: {
  tenantId: string
  ownerUserId: string
  scope: 'documents' | 'uploads' | 'avatars'
  filename: string
  contentType: string
}) {
  const key = `tenants/${values.tenantId}/${values.scope}/${crypto.randomUUID()}-${values.filename}`
  await storage.put(key, 'file-bytes', { contentType: values.contentType })
  const [row] = await db
    .insert(files)
    .values({ ...values, key, sizeBytes: 10 })
    .returning()
  if (!row) throw new Error('insertFile: no row')
  return row
}

let tenantA: Tenant
let tenantB: Tenant
let ownerUser: Person
let inGroupUser: Person
let outsiderUser: Person
let adminUser: Person
/** One person, a member of BOTH tenants, who owns a document in B. */
let dualUser: Person
let groupRef: AuthContext['groups'][number]

let owner: AuthContext
let inGroup: AuthContext
let outsider: AuthContext
let admin: AuthContext
let dualInA: AuthContext

let restrictedDoc: { id: string }
let restrictedFile: { id: string }

beforeAll(async () => {
  tenantA = await createTestTenant(db)
  tenantB = await createTestTenant(db)
  const person = async (tenant: Tenant, role: MembershipRole) => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, role)
    return user
  }
  ownerUser = await person(tenantA, 'member')
  inGroupUser = await person(tenantA, 'member')
  outsiderUser = await person(tenantA, 'member')
  adminUser = await person(tenantA, 'admin')
  dualUser = await person(tenantA, 'member')
  await linkUserToTenant(db, dualUser.id, tenantB.id, 'member')

  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId: tenantA.id, name: 'Department' })
    .returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId: tenantA.id, groupTypeId: type?.id ?? '', name: 'Finance' })
    .returning()
  if (!group) throw new Error('no group')
  groupRef = { id: group.id, name: group.name, typeName: 'Department' }
  await db
    .insert(groupMembers)
    .values({ tenantId: tenantA.id, groupId: group.id, userId: inGroupUser.id })

  owner = authFor(ownerUser, tenantA, 'member')
  inGroup = authFor(inGroupUser, tenantA, 'member', { groups: [groupRef] })
  outsider = authFor(outsiderUser, tenantA, 'member')
  admin = authFor(adminUser, tenantA, 'admin')
  dualInA = authFor(dualUser, tenantA, 'member')

  const file = await insertFile({
    tenantId: tenantA.id,
    ownerUserId: ownerUser.id,
    scope: 'documents',
    filename: 'payroll.pdf',
    contentType: 'application/pdf',
  })
  restrictedFile = file
  restrictedDoc = await insertDocument({
    tenantId: tenantA.id,
    ownerUserId: ownerUser.id,
    title: 'Payroll handbook',
    visibility: 'groups',
    fileId: file.id,
    contentType: 'application/pdf',
  })
  await db
    .insert(documentGroups)
    .values({ tenantId: tenantA.id, documentId: restrictedDoc.id, groupId: group.id })
})

const scopeOf = (auth: AuthContext) => ({
  db,
  tenantId: auth.tenantId ?? '',
  auth,
  units: testHost.units,
})

describe('every entry point asserts its own CASL action first', () => {
  const refusals: Array<[string, (auth: AuthContext) => Promise<unknown>]> = [
    [
      'openFile',
      auth => openFile({ ...scopeOf(auth), storage, logger: quietLogger }, 'not-a-uuid'),
    ],
    ['deleteFile', auth => deleteFile({ ...scopeOf(auth), storage, defer: noDefer }, 'not-a-uuid')],
  ]
  for (const [name, call] of refusals) {
    it(`${name}: 403 for a caller whose ability grants nothing, before the id's 404`, async () => {
      await expect(call(powerless(admin))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
    })
  }
})

describe('what a file row alone decides', () => {
  it('a knowledge-base original is 404 to a reader its document is hidden from, as on GET (F63)', async () => {
    // A 409 would confirm the file exists to someone who may not see its document.
    await expect(
      deleteFile({ ...scopeOf(outsider), storage, defer: noDefer }, restrictedFile.id)
    ).rejects.toMatchObject({ statusCode: 404, message: 'File not found' })
    // A reader the document admits still gets the 409: delete the document instead.
    await expect(
      deleteFile({ ...scopeOf(inGroup), storage, defer: noDefer }, restrictedFile.id)
    ).rejects.toMatchObject({ statusCode: 409, code: 'owned_by_document' })
  })

  it.each([
    [
      'Résumé (2).txt',
      `filename="R_sum_ (2).txt"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%282%29.txt`,
    ],
    ['日本"語.txt', `filename="___.txt"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%22%E8%AA%9E.txt`],
    ['a\r\nb.txt', `filename="a__b.txt"; filename*=UTF-8''a%0D%0Ab.txt`],
  ])('names %j in a header it can be sent in', async (filename, expected) => {
    const file = await insertFile({
      tenantId: tenantA.id,
      ownerUserId: ownerUser.id,
      scope: 'uploads',
      filename,
      contentType: 'text/plain',
    })
    const opened = await openFile({ ...scopeOf(owner), storage, logger: quietLogger }, file.id)
    await opened.body.cancel()
    const sent = new Headers(opened.headers).get('Content-Disposition')
    expect(sent).toBe(`attachment; ${expected}`)
  })

  it("an orphaned original is hidden, even when another tenant's document names it", async () => {
    // A `documents`-scope object whose document is gone reads as NOT visible. Only the owning
    // document's TENANT predicate stops a document of another organisation standing in for it.
    const orphan = await insertFile({
      tenantId: tenantA.id,
      ownerUserId: ownerUser.id,
      scope: 'documents',
      filename: 'orphan.pdf',
      contentType: 'application/pdf',
    })
    await insertDocument({
      tenantId: tenantB.id,
      ownerUserId: dualUser.id,
      title: 'Names a file of another organisation',
      fileId: orphan.id,
    })
    await expect(
      openFile({ ...scopeOf(dualInA), storage, logger: quietLogger }, orphan.id)
    ).rejects.toMatchObject({ statusCode: 404, message: 'File not found' })
  })

  it('without the knowledge unit, an original is unclaimed: hidden, and deleted as an upload', async () => {
    // kit-core never names the documents table: the `documents` upload target's `owner` does. A
    // copy that removed knowledge has no such target, so a leftover original reads as no file at
    // all and its uploader or an admin may clear it.
    const noKnowledge = testHost.units.filter(u => u.id !== KIT_UNIT_IDS.knowledge)
    const left = await insertFile({
      tenantId: tenantA.id,
      ownerUserId: ownerUser.id,
      scope: 'documents',
      filename: 'left.pdf',
      contentType: 'application/pdf',
    })
    await expect(
      openFile({ ...scopeOf(owner), units: noKnowledge, storage, logger: quietLogger }, left.id)
    ).rejects.toMatchObject({ statusCode: 404, message: 'File not found' })
    await deleteFile({ ...scopeOf(admin), units: noKnowledge, storage, defer: noDefer }, left.id)
    await expect(
      openFile({ ...scopeOf(owner), storage, logger: quietLogger }, left.id)
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('no storage binding: 503 after the lookups, never before them', async () => {
    await expect(
      openFile({ ...scopeOf(owner), storage: null, logger: quietLogger }, ABSENT)
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(
      openFile({ ...scopeOf(owner), storage: null, logger: quietLogger }, restrictedFile.id)
    ).rejects.toMatchObject({ statusCode: 503, code: 'storage_not_configured' })
  })
})
