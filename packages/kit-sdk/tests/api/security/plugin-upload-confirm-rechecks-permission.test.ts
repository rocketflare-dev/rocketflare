/**
 * A plugin's upload target declares the permission an upload needs; the kit asks it at prepare
 * AND again at confirm, so a person whose role changed in between is refused before the plugin's
 * `confirm` runs, and the stored bytes are deleted.
 */

import { tenantUsers } from '@kit-app/db/schema'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import type { PluginUploadTarget } from '@rocketflare/kit-sdk/uploads'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import {
  confirmUploadRequest,
  createUploadRequest,
  putUpload,
  ticketOf,
} from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const confirmedBy: string[] = []

/** Needs `create Invitation`: an owner holds it, a member does not. */
const adminsOnly: PluginUploadTarget = {
  id: 'upconfirm.admins',
  permission: { action: 'create', subject: 'Invitation' },
  maxBytes: 64,
  async confirm(ctx) {
    confirmedBy.push(ctx.tenantId)
    return { body: { ok: true } }
  },
}

withServerPlugins([
  { shared: { id: 'upconfirm' }, uploadTargets: [adminsOnly] },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

const FILE = { bytes: 'a receipt', name: 'receipt.txt', type: 'text/plain' }

async function uploadAsOwner(demote: boolean) {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const env = createTestEnv()
  const ticket = await ticketOf(await createUploadRequest(env, cookie, adminsOnly.id, FILE))
  if (demote) {
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, user.id)))
  }
  expect((await putUpload(env, ticket, FILE.bytes)).status).toBe(200)
  const confirmed = await confirmUploadRequest(env, cookie, ticket.uploadId)
  const stored = [...stubs(env).files.objects.keys()].filter(key => key.includes(tenant.id))
  return { confirmed, stored, tenantId: tenant.id }
}

describe("a plugin upload target's permission at confirm", () => {
  it('confirms while the person still holds it', async () => {
    const { confirmed, tenantId } = await uploadAsOwner(false)
    expect(confirmed.status).toBe(201)
    expect(confirmedBy).toContain(tenantId)
  })

  it("refuses a person demoted after prepare, before the plugin's confirm runs", async () => {
    const { confirmed, stored, tenantId } = await uploadAsOwner(true)
    expect(confirmed.status).toBe(403)
    expect(confirmedBy).not.toContain(tenantId)
    expect(stored).toEqual([])
  })
})
