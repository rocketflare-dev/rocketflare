/**
 * The inbox and activity-feed rules a request cannot ask about, tested at the SERVICE layer:
 *
 * - the inbox: each entry point asserts its action, which every built-in role holds;
 * - the activity feed: admin-level on the TENANT role only (a member, and a member granted admin
 *   of a unit, are refused), and scoped to the acting tenant before every filter.
 *
 * Whose notifications and whose keys: `notifications.test.ts` and `keys.test.ts`.
 */

import { activityEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { beforeAll, describe, expect, it } from 'vitest'
import { listActivity } from '../../src/activity/activity'
import {
  countMyUnread,
  listMyNotifications,
  markMyNotificationsRead,
} from '../../src/notifications/notifications'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '../../src/permissions/internal/abilities'

const db = setupTestDatabase()

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

type Actor = ReturnType<typeof actor>
const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })
const page = { page: 1, pageSize: 100 }

let tenantA: string
let tenantB: string
let adminId: string
let memberA: Actor

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  adminId = (await createTestUser(db)).id
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantA, 'member')
  memberA = actor(member.id, 'member')
})

// ---- Notifications -----------------------------------------------------------------------------

describe('the inbox', () => {
  const inbox = (tenantId: string, auth: Actor) => ({ db, tenantId, auth })

  it.each([
    ['listMyNotifications', (auth: Actor) => listMyNotifications(inbox(tenantA, auth), page)],
    ['countMyUnread', (auth: Actor) => countMyUnread(inbox(tenantA, auth))],
    [
      'markMyNotificationsRead',
      (auth: Actor) => markMyNotificationsRead(inbox(tenantA, auth), { all: true }),
    ],
  ])('%s: 403 for an ability that grants nothing', async (_name, call) => {
    await expect(call(powerless(memberA))).rejects.toMatchObject({ statusCode: 403 })
  })
})

// ---- Activity ----------------------------------------------------------------------------------

describe('the activity feed', () => {
  const reader = (role: MembershipRole, domainRoles = {}) => ({
    isGlobalAdmin: false,
    tenantUser: { role },
    domainRoles,
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles }, kit.units),
  })

  it('refuses a member, and a member granted admin of a unit, with the route’s 403', async () => {
    for (const auth of [reader('member'), reader('member', { 'some-unit': 'admin' })]) {
      await expect(listActivity({ db, tenantId: tenantA, auth }, page)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Only admins can read the activity log',
      })
    }
  })

  it('shows an admin only the acting tenant’s rows, filters included, with the actor', async () => {
    const subjectId = crypto.randomUUID()
    await db.insert(activityEvents).values([
      { tenantId: tenantA, userId: adminId, type: 'test.feed', subjectType: 'Test', subjectId },
      { tenantId: tenantB, userId: adminId, type: 'test.feed', subjectType: 'Test', subjectId },
    ])
    const feed = await listActivity(
      { db, tenantId: tenantA, auth: reader('admin') },
      { ...page, subjectId }
    )
    expect(feed.total).toBe(1)
    expect(feed.items).toMatchObject([
      { tenantId: tenantA, type: 'test.feed', actor: { name: expect.any(String) } },
    ])
    const all = await listActivity({ db, tenantId: tenantA, auth: reader('owner') }, page)
    expect(all.items.every(r => r.tenantId === tenantA)).toBe(true)
  })
})
