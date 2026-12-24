/**
 * Upload confirm asks the target's permission again, as of now: the window between prepare and
 * confirm is long enough for a role to change. The core `uploads` and `avatars` targets ask
 * `create File`; a refused confirm records no file and deletes the stored bytes.
 */

import { files, tenantUsers } from '@kit-app/db/schema'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  confirmUploadRequest,
  createUploadRequest,
  putUpload,
  ticketOf,
} from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const FILES = {
  uploads: { bytes: 'hello world', name: 'notes.txt', type: 'text/plain' },
  avatars: { bytes: PNG, name: 'me.png', type: 'image/png' },
} as const

async function upload(target: 'uploads' | 'avatars', loseAccess: boolean) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const env = createTestEnv()
  const file = FILES[target]
  const ticket = await ticketOf(await createUploadRequest(env, cookie, target, file))
  if (loseAccess) {
    // A role the app does not declare grants nothing: the narrowest way to lose `create File`.
    await db
      .update(tenantUsers)
      .set({ role: 'retired' as never })
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, user.id)))
  }
  expect((await putUpload(env, ticket, file.bytes)).status).toBe(200)
  const confirmed = await confirmUploadRequest(env, cookie, ticket.uploadId)
  const recorded = await db
    .select({ id: files.id })
    .from(files)
    .where(eq(files.tenantId, tenant.id))
  const stored = [...stubs(env).files.objects.keys()].filter(key => key.includes(tenant.id))
  return { confirmed, recorded, stored }
}

describe('upload confirm asks the permission again', () => {
  for (const target of ['uploads', 'avatars'] as const) {
    it(`${target}: confirms while the person may still create a file`, async () => {
      const { confirmed, recorded } = await upload(target, false)
      expect(confirmed.status).toBe(201)
      expect(recorded).toHaveLength(1)
    })

    it(`${target}: refuses a person who lost the permission after prepare`, async () => {
      const { confirmed, recorded, stored } = await upload(target, true)
      expect(confirmed.status).toBe(403)
      expect(await confirmed.json()).toMatchObject({ code: 'role_confined' })
      expect(recorded).toHaveLength(0)
      expect(stored).toEqual([])
    })
  }
})
