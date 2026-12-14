/**
 * A knowledge document is created at upload CONFIRM, so confirm asks again what prepare asked: the
 * person may still create a document (`create Document`), and may still share it with the groups
 * prepare recorded (a member shares only with groups they are in). A refused confirm creates no
 * document and no grant, and deletes the stored bytes.
 */

import {
  documentGroups,
  documents,
  groupMembers,
  groups,
  groupTypes,
  tenantUsers,
} from '@kit-app/db/schema'
import { createUploadResponseSchema } from '@rocketflare/kit-contracts/uploads'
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
import { json } from '@rocketflare/kit-testkit/fixtures/request'
import {
  confirmUploadRequest,
  createUploadRequest,
  putUpload,
} from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const BODY = '# Note\n\nText for the Finance group.'
const FILE = { bytes: BODY, name: 'note.md', type: 'text/markdown' }

async function setup() {
  const tenant = await createTestTenant(db)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId: tenant.id, name: 'Department' })
    .returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId: tenant.id, groupTypeId: type?.id ?? '', name: 'Finance' })
    .returning()
  const groupId = group?.id ?? ''
  await db.insert(groupMembers).values({ tenantId: tenant.id, groupId, userId: user.id })
  return { tenant, user, cookie, groupId, env: createTestEnv() }
}

type Setup = Awaited<ReturnType<typeof setup>>

/** Prepare a share into the group; `between` runs after prepare and before the bytes and confirm. */
async function shareIntoGroup(s: Setup, between: () => Promise<unknown>) {
  const created = await createUploadRequest(s.env, s.cookie, 'documents', FILE, {
    visibility: 'groups',
    groupIds: [s.groupId],
  })
  expect(created.status).toBe(201)
  const ticket = createUploadResponseSchema.parse(await json(created))
  await between()
  expect((await putUpload(s.env, ticket, BODY)).status).toBe(200)
  const confirmed = await confirmUploadRequest(s.env, s.cookie, ticket.uploadId)
  const docs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(eq(documents.tenantId, s.tenant.id))
  const grants = await db
    .select({ id: documentGroups.documentId })
    .from(documentGroups)
    .where(eq(documentGroups.groupId, s.groupId))
  return { confirmed, docs, grants }
}

describe('document upload confirm asks again', () => {
  it('creates the shared document while the person is still in the group', async () => {
    const s = await setup()
    const { confirmed, docs, grants } = await shareIntoGroup(s, async () => {})
    expect(confirmed.status).toBe(201)
    expect(docs).toHaveLength(1)
    expect(grants).toHaveLength(1)
  })

  it('refuses a share into a group the person left after prepare', async () => {
    const s = await setup()
    const { confirmed, docs, grants } = await shareIntoGroup(s, () =>
      db
        .delete(groupMembers)
        .where(and(eq(groupMembers.groupId, s.groupId), eq(groupMembers.userId, s.user.id)))
    )
    expect(confirmed.status).toBe(403)
    expect(await json(confirmed)).toMatchObject({ code: 'group_not_yours' })
    expect(docs).toHaveLength(0)
    expect(grants).toHaveLength(0)
    // The bytes are deleted with the refusal: nothing of this tenant's is left in the bucket.
    const stored = [...stubs(s.env).files.objects.keys()].filter(key => key.includes(s.tenant.id))
    expect(stored).toEqual([])
  })

  it('refuses a person who may no longer create a document', async () => {
    const s = await setup()
    // A role the app does not declare grants nothing: the narrowest way to lose `create Document`.
    const { confirmed, docs } = await shareIntoGroup(s, () =>
      db
        .update(tenantUsers)
        .set({ role: 'retired' as never })
        .where(and(eq(tenantUsers.tenantId, s.tenant.id), eq(tenantUsers.userId, s.user.id)))
    )
    expect(confirmed.status).toBe(403)
    expect(docs).toHaveLength(0)
  })
})
