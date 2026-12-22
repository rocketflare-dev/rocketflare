/**
 * `hooks.beforeMembershipEnded`: removing a member runs every unit's hook inside the removal, before
 * the membership row is deleted (and so before the database cascades what hangs off it), with the
 * config, the units and the operation's actor. A hook that throws fails the removal and nothing is
 * deleted; a block, which deletes nothing, does not call it.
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
import type { BeforeMembershipEndedContext, MembershipEnded } from '../../src/units/units'

const heard: {
  event: MembershipEnded
  stillMember: boolean
  config: boolean
  units: boolean
  actor: string | undefined
}[] = []
let explode = false

const recorder = {
  shared: { id: 'before-recorder' },
  hooks: {
    beforeMembershipEnded: async (
      db: Database,
      event: MembershipEnded,
      ctx: BeforeMembershipEndedContext
    ) => {
      const rows = event.tenantId
        ? await db
            .select({ role: tenantUsers.role })
            .from(tenantUsers)
            .where(
              and(eq(tenantUsers.tenantId, event.tenantId), eq(tenantUsers.userId, event.userId))
            )
        : []
      heard.push({
        event,
        stillMember: rows.length > 0,
        config: Boolean(ctx.config.APP_ENV),
        units: ctx.units.length > 0,
        actor: (ctx.actor as { userId?: string }).userId,
      })
      if (explode) throw new Error('hook exploded')
    },
  },
}
withServerPlugins([recorder] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

beforeEach(() => {
  heard.length = 0
  explode = false
})

async function org() {
  const { tenant, user: owner } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
  return { tenant, owner, member, cookie }
}

const isMember = async (tenantId: string, userId: string) =>
  (
    await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
  ).length > 0

describe('beforeMembershipEnded', () => {
  it('runs inside a removal while the membership row still exists, with config, units and the actor', async () => {
    const { tenant, owner, member, cookie } = await org()
    const res = await request(`/api/members/${member.id}`, { method: 'DELETE', headers: cookie })
    expect(res.status).toBe(204)
    expect(heard).toEqual([
      {
        event: {
          userId: member.id,
          tenantId: tenant.id,
          reason: 'member_removed',
          actorUserId: owner.id,
        },
        stillMember: true,
        config: true,
        units: true,
        actor: owner.id,
      },
    ])
    expect(await isMember(tenant.id, member.id)).toBe(false)
  })

  it('a hook that throws fails the removal and the member stays', async () => {
    const { tenant, member, cookie } = await org()
    explode = true
    const res = await request(`/api/members/${member.id}`, { method: 'DELETE', headers: cookie })
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await isMember(tenant.id, member.id)).toBe(true)
  })

  it('is not called for a block, which deletes nothing', async () => {
    const admin = await createTestGlobalAdmin(db)
    const person = await createTestUser(db)
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id))
    const res = await request(
      `/api/admin/users/${person.id}/block`,
      { method: 'POST', headers: cookie },
      { json: { blocked: true } }
    )
    expect(res.status).toBe(200)
    expect(heard).toEqual([])
  })
})
