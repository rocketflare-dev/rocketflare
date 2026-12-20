/**
 * `hooks.afterMembershipEnded` through the kit's routes: removing a member and an admin's block
 * each run every unit's hook once, after the act has committed, with the endings it made and an
 * `after` to queue on; a hook that throws costs neither the next unit its turn nor the caller the
 * act.
 */

import { tenantUsers } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../src/db/client'
import type { AfterCommitContext, MembershipEnded } from '../../src/units/units'

const heard: { endings: readonly MembershipEnded[]; stillMember: boolean; after: boolean }[] = []

const broken = {
  shared: { id: 'after-broken' },
  hooks: {
    afterMembershipEnded: async () => {
      throw new Error('hook exploded')
    },
  },
}
const recorder = {
  shared: { id: 'after-recorder' },
  hooks: {
    afterMembershipEnded: async (
      db: Database,
      endings: readonly MembershipEnded[],
      after: AfterCommitContext
    ) => {
      const [ending] = endings
      const rows = ending?.tenantId
        ? await db
            .select({ role: tenantUsers.role })
            .from(tenantUsers)
            .where(
              and(eq(tenantUsers.tenantId, ending.tenantId), eq(tenantUsers.userId, ending.userId))
            )
        : []
      heard.push({
        endings,
        stillMember: rows.length > 0,
        after: Boolean(after.config.APP_ENV && after.platform.jobs),
      })
    },
  },
}
withServerPlugins([broken, recorder] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

beforeEach(() => {
  heard.length = 0
})

describe('afterMembershipEnded', () => {
  it('runs once after a member is removed, with the ending; a throwing hook does not stop it', async () => {
    const { tenant, user: owner } = await createTestTenantWithUser(db, 'owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
    const res = await request(`/api/members/${member.id}`, { method: 'DELETE', headers: cookie })
    expect(res.status).toBe(204)
    expect(heard).toEqual([
      {
        endings: [
          {
            userId: member.id,
            tenantId: tenant.id,
            reason: 'member_removed',
            actorUserId: owner.id,
          },
        ],
        stillMember: false,
        after: true,
      },
    ])
  })

  it('runs once after an admin blocks a person, and not when they are unblocked', async () => {
    const admin = await createTestGlobalAdmin(db)
    const person = await createTestUser(db)
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const block = (blocked: boolean) =>
      request(
        `/api/admin/users/${person.id}/block`,
        { method: 'POST', headers: cookie },
        { json: { blocked } }
      )
    expect((await block(true)).status).toBe(200)
    expect((await block(false)).status).toBe(200)
    expect(heard).toEqual([
      { endings: [{ userId: person.id, reason: 'blocked' }], stillMember: false, after: true },
    ])
  })
})
