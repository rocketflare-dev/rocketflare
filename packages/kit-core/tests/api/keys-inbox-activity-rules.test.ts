/**
 * The API-key, inbox and activity-feed rules, tested at the SERVICE layer
 * (`services/api-keys.ts`, `services/notifications.ts`, `services/activity.ts`), independently of
 * `routes/keys.ts`, `notifications.ts` and `activity.ts`, which an app may rewrite:
 *
 * - API keys: `manage ApiKey` (admin+) on every entry point, the 403 before a raw id's 404; the
 *   plaintext leaves once, in the create answer, and never in a list; an admin revokes any key of
 *   the tenant, a member none; another tenant's key is the absent 404;
 * - the inbox: a person lists, counts and marks only their OWN notifications in the acting tenant
 *   — not a colleague's, not their own in another tenant;
 * - the activity feed: admin-level on the TENANT role only (a member, and a member granted admin
 *   of a unit, are refused), and scoped to the acting tenant before every filter;
 * - every write records its activity row through the caller's `defer`, never inline.
 *
 * Each tenant case uses one person who belongs to TWO tenants.
 */

import {
  createTestApiKey,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { activityEvents, apiKeys, notifications } from '@/db/schema'
import { kit } from '@/kit'
import { listActivity } from '../../src/activity/activity'
import {
  type ApiKeyAdminScope,
  createApiKeyAs,
  listApiKeys,
  revokeApiKeyAs,
} from '../../src/identity/api-keys/api-key-admin'
import {
  countMyUnread,
  listMyNotifications,
  markMyNotificationsRead,
} from '../../src/notifications/notifications'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '../../src/permissions/internal/abilities'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

type Actor = ApiKeyAdminScope['auth']

function actor(userId: string, role: MembershipRole): Actor {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })
const page = { page: 1, pageSize: 100 }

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
const noDefer = () => {}
/** The slug new keys take their prefix from. */
const cfg = { APP_SLUG: 'rocketflare' }

let tenantA: string
let tenantB: string
/** An admin of both tenants. */
let adminId: string
let adminA: Actor
/** A second admin of A. */
let otherAdminA: Actor
let memberId: string
let memberA: Actor

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  const both = await createTestUser(db)
  adminId = both.id
  await linkUserToTenant(db, both.id, tenantA, 'admin')
  await linkUserToTenant(db, both.id, tenantB, 'admin')
  adminA = actor(both.id, 'admin')
  const other = await createTestUser(db)
  await linkUserToTenant(db, other.id, tenantA, 'admin')
  otherAdminA = actor(other.id, 'admin')
  const member = await createTestUser(db)
  memberId = member.id
  await linkUserToTenant(db, member.id, tenantA, 'member')
  await linkUserToTenant(db, member.id, tenantB, 'member')
  memberA = actor(member.id, 'member')
})

// ---- API keys ----------------------------------------------------------------------------------

describe('API keys: manage ApiKey, per entry point', () => {
  const calls: Array<[string, (auth: Actor) => Promise<unknown>]> = [
    ['listApiKeys', auth => listApiKeys({ db, tenantId: tenantA, auth }, page)],
    [
      'createApiKeyAs',
      auth =>
        createApiKeyAs(
          { db, cfg, tenantId: tenantA, auth, defer: noDefer },
          { name: 'Refused', scopes: ['read'] }
        ),
    ],
    [
      'revokeApiKeyAs',
      auth => revokeApiKeyAs({ db, tenantId: tenantA, auth, defer: noDefer }, 'not-a-uuid'),
    ],
  ]
  for (const [name, call] of calls) {
    it(`${name}: 403 for an ability that grants nothing, and for a member`, async () => {
      await expect(call(powerless(adminA))).rejects.toMatchObject({
        statusCode: 403,
        code: 'forbidden',
      })
      await expect(call(memberA)).rejects.toMatchObject({ statusCode: 403 })
    })
  }

  it('an admin with a malformed id gets the 404, so the 403 came first', async () => {
    await expect(
      revokeApiKeyAs({ db, tenantId: tenantA, auth: adminA, defer: noDefer }, 'not-a-uuid')
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
  })
})

describe('API keys: the plaintext leaves once', () => {
  it('the create answer carries it; no list ever does, nor the hash', async () => {
    const created = await createApiKeyAs(
      { db, cfg, tenantId: tenantA, auth: adminA, defer: noDefer },
      { name: 'Once', scopes: ['read', 'write'] }
    )
    expect(created.key.startsWith(created.keyPrefix)).toBe(true)
    const { items } = await listApiKeys({ db, tenantId: tenantA, auth: adminA }, page)
    const listed = items.find(k => k.id === created.id)
    expect(listed).toBeDefined()
    expect(Object.keys(listed ?? {}).sort()).toEqual(
      [
        'createdAt',
        'createdByUserId',
        'expiresAt',
        'id',
        'keyPrefix',
        'lastUsedAt',
        'name',
        'revokedAt',
        'scopes',
      ].sort()
    )
    const [stored] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id))
    const body = JSON.stringify(items)
    expect(body).not.toContain(created.key)
    expect(body).not.toContain(stored?.keyHash ?? 'missing-hash')
  })
})

describe('API keys: the tenant predicate and who may revoke', () => {
  it('lists and counts only the acting tenant’s keys', async () => {
    const { row: rowB } = await createTestApiKey(db, tenantB, adminId)
    const { items, total } = await listApiKeys({ db, tenantId: tenantA, auth: adminA }, page)
    expect(items.every(k => k.id !== rowB.id)).toBe(true)
    expect(JSON.stringify(items)).not.toContain(rowB.keyPrefix)
    const inA = await db
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(eq(apiKeys.tenantId, tenantA))
    expect(total).toBe(inA.length)
  })

  it('another tenant’s key is the absent 404, and stays live', async () => {
    const { row: rowB } = await createTestApiKey(db, tenantB, adminId)
    await expect(
      revokeApiKeyAs({ db, tenantId: tenantA, auth: adminA, defer: noDefer }, rowB.id)
    ).rejects.toMatchObject({ statusCode: 404, message: 'API key not found' })
    const [after] = await db.select().from(apiKeys).where(eq(apiKeys.id, rowB.id))
    expect(after?.revokedAt).toBeNull()
  })

  it('an admin revokes a key another admin created (the base rule), with a deferred row', async () => {
    const created = await createApiKeyAs(
      { db, cfg, tenantId: tenantA, auth: otherAdminA, defer: noDefer },
      { name: 'Theirs', scopes: ['read'] }
    )
    const revoking = collectingDefer()
    await revokeApiKeyAs({ db, tenantId: tenantA, auth: adminA, defer: revoking.defer }, created.id)
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id))
    expect(row?.revokedAt).not.toBeNull()
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.subjectId, created.id)))
    expect(await rows()).toEqual([])
    expect(revoking.pending()).toBe(1)
    await revoking.flush()
    expect(await rows()).toMatchObject([
      {
        type: 'api_key.revoked',
        userId: adminId,
        subjectType: 'ApiKey',
        metadata: { name: 'Theirs' },
      },
    ])
  })

  it('a create records api_key.created through defer, with the scopes and never the key', async () => {
    const creating = collectingDefer()
    const created = await createApiKeyAs(
      { db, cfg, tenantId: tenantA, auth: adminA, defer: creating.defer },
      { name: 'Logged', scopes: ['read'] }
    )
    expect(created.createdByUserId).toBe(adminId)
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.subjectId, created.id)))
    expect(await rows()).toEqual([])
    await creating.flush()
    const logged = await rows()
    expect(logged).toMatchObject([
      { type: 'api_key.created', metadata: { name: 'Logged', scopes: ['read'] } },
    ])
    expect(JSON.stringify(logged)).not.toContain(created.key)
  })
})

// ---- Notifications -----------------------------------------------------------------------------

describe('the inbox: own notifications only', () => {
  const inbox = (tenantId: string, auth: Actor) => ({ db, tenantId, auth })
  const seed = (tenantId: string, userId: string, title: string) =>
    db
      .insert(notifications)
      .values({ tenantId, userId, type: 'test.inbox', title })
      .returning()
      .then(rows => rows[0]?.id ?? '')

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

  it('lists, counts and marks only the caller’s, in the acting tenant', async () => {
    const mineA = await seed(tenantA, memberId, 'mine in A')
    const mineB = await seed(tenantB, memberId, 'mine in B')
    const theirsA = await seed(tenantA, adminId, 'theirs in A')

    const listed = await listMyNotifications(inbox(tenantA, memberA), page)
    const ids = listed.items.map(n => n.id)
    expect(ids).toContain(mineA)
    expect(ids).not.toContain(mineB)
    expect(ids).not.toContain(theirsA)
    expect(listed.items.every(n => n.userId === memberId && n.tenantId === tenantA)).toBe(true)
    expect(listed.total).toBe(listed.items.length)
    // An admin is no exception: they never see a colleague's inbox.
    const adminView = await listMyNotifications(inbox(tenantA, adminA), page)
    expect(adminView.items.map(n => n.id)).not.toContain(mineA)

    const unread = await countMyUnread(inbox(tenantA, memberA))
    expect(unread).toBe(listed.items.filter(n => n.readAt === null).length)

    // Naming someone else's id, or their own in the other tenant, marks nothing of theirs.
    const updated = await markMyNotificationsRead(inbox(tenantA, memberA), {
      ids: [mineA, mineB, theirsA],
    })
    expect(updated).toBe(1)
    const readAt = async (id: string) =>
      (await db.select().from(notifications).where(eq(notifications.id, id)))[0]?.readAt
    expect(await readAt(mineA)).not.toBeNull()
    expect(await readAt(mineB)).toBeNull()
    expect(await readAt(theirsA)).toBeNull()

    // "All" is all of the caller's in this tenant, and nobody else's.
    await seed(tenantA, memberId, 'another of mine')
    await markMyNotificationsRead(inbox(tenantA, memberA), { all: true })
    expect(await countMyUnread(inbox(tenantA, memberA))).toBe(0)
    expect(await readAt(mineB)).toBeNull()
    expect(await readAt(theirsA)).toBeNull()
    expect(await countMyUnread(inbox(tenantB, memberA))).toBeGreaterThan(0)
  })

  it('unreadOnly narrows the list and its total', async () => {
    const fresh = await seed(tenantA, memberId, 'fresh')
    const unread = await listMyNotifications(inbox(tenantA, memberA), { ...page, unreadOnly: true })
    expect(unread.items.map(n => n.id)).toContain(fresh)
    expect(unread.items.every(n => n.readAt === null)).toBe(true)
    expect(unread.total).toBe(await countMyUnread(inbox(tenantA, memberA)))
  })

  it('marking counts only rows still unread, and keeps the first readAt', async () => {
    const once = await seed(tenantA, memberId, 'read once')
    expect(await markMyNotificationsRead(inbox(tenantA, memberA), { ids: [once] })).toBe(1)
    const [first] = await db.select().from(notifications).where(eq(notifications.id, once))
    expect(await markMyNotificationsRead(inbox(tenantA, memberA), { ids: [once] })).toBe(0)
    const [second] = await db.select().from(notifications).where(eq(notifications.id, once))
    expect(second?.readAt).toEqual(first?.readAt)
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
