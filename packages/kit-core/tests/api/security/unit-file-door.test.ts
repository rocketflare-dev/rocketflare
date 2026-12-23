/**
 * A file stored through a governed unit's upload target sits behind that unit's door, as its
 * upload does. `GET` and `DELETE /api/files/:id` answer a person the unit is closed to in this
 * organisation (access mode `groups` with no granted group, or the unit switched off, owners
 * included) the same 404 as no file at all — before the target's owner is asked, and before
 * delete's 409 or 403. A person the unit is open to still reads the file.
 */

import { domainSettings, files } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { directUpload } from '@rocketflare/kit-testkit/internal/uploads'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const UNIT = 'unitfiledoor'

const db = setupTestDatabase()

interface Confirmed {
  uploadId: string
  key: string
  filename: string
  contentType: string
  size: number
}

/** A target that records the file under its own id, with an owner that admits every reader or none. */
function target(id: `${string}.${string}`, owned: boolean) {
  return {
    id,
    permission: { action: 'create', subject: 'File' },
    maxBytes: 64,
    ...(owned && {
      owner: {
        canRead: async () => true,
        deleteRefusal: { message: 'Delete the record instead', code: 'owned_by_record' },
      },
    }),
    async confirm(ctx: { tenantId: string; userId: string }, upload: Confirmed) {
      const [row] = await db
        .insert(files)
        .values({
          tenantId: ctx.tenantId,
          ownerUserId: ctx.userId,
          scope: id,
          key: upload.key,
          filename: upload.filename,
          contentType: upload.contentType,
          sizeBytes: upload.size,
        })
        .returning()
      return { body: { fileId: row?.id } }
    },
  }
}

const owned = target(`${UNIT}.records`, true)
const plain = target(`${UNIT}.plain`, false)

withServerPlugins([
  { shared: { id: UNIT, label: UNIT }, uploadTargets: [owned, plain] },
] as unknown as AnyServerPlugin[])

const FILE = { bytes: 'quarterly notes', name: 'notes.txt', type: 'text/plain' }

async function setup(targetId: string) {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenant.id))
  const env = createTestEnv()
  // The member uploads: they are the uploader, so a plain target's file is theirs to delete.
  const res = await directUpload(env, memberCookie, targetId, FILE)
  expect(res.status).toBe(201)
  const { fileId } = await json<{ fileId: string }>(res)
  const call = (method: 'GET' | 'DELETE', cookie: Record<string, string>) =>
    request(`/api/files/${fileId}`, { method, headers: cookie }, { env })
  return { tenantId: tenant.id, ownerCookie, memberCookie, fileId, call }
}

async function stillStored(fileId: string): Promise<boolean> {
  return (await db.select().from(files).where(eq(files.id, fileId))).length === 1
}

describe('a file of a unit upload target follows the unit door', () => {
  for (const t of [owned, plain]) {
    it(`${t.id}: an open unit serves the file`, async () => {
      const { memberCookie, call } = await setup(t.id)
      expect((await call('GET', memberCookie)).status).toBe(200)
    })

    it(`${t.id}: access mode groups closes GET and DELETE to a member in no granted group`, async () => {
      const { tenantId, memberCookie, fileId, call } = await setup(t.id)
      await db.insert(domainSettings).values({ tenantId, domain: UNIT, access: 'groups' })
      expect((await call('GET', memberCookie)).status).toBe(404)
      expect((await call('DELETE', memberCookie)).status).toBe(404)
      expect(await stillStored(fileId)).toBe(true)
    })

    it(`${t.id}: the unit switched off closes GET and DELETE to everyone, owners included`, async () => {
      const { tenantId, ownerCookie, memberCookie, fileId, call } = await setup(t.id)
      await db.insert(domainSettings).values({ tenantId, domain: UNIT, enabled: false })
      expect((await call('GET', ownerCookie)).status).toBe(404)
      expect((await call('DELETE', ownerCookie)).status).toBe(404)
      expect((await call('DELETE', memberCookie)).status).toBe(404)
      expect(await stillStored(fileId)).toBe(true)
    })
  }
})
