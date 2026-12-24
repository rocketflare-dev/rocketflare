/**
 * An EXISTING account with no membership, signing in under `TENANCY_MODE=single` with
 * `SIGNUP_MODE=open`, joins THE tenant as a new account would, unless the organisation recorded
 * that the person left it or was removed (`tenant_departures`). The rules this file holds:
 *
 * - a returning member-less account joins, with the new-account role rules (`TENANT_ADMIN_EMAILS`);
 * - every act that ends a membership writes a departure: an admin's removal, leaving, the IdP
 *   taking the row away; and a departure keeps the person out on a later sign-in;
 * - a departed person is let back in by an invitation, and is then a member as any other;
 * - nothing changes under multi tenancy, `approval` or `invite_only`, outside the email-domain fence,
 *   for an issuer-admitted person, or for an invitee (who joins by accepting);
 * - an organisation's connection reads and writes only its own departures, and deleting the user
 *   deletes theirs.
 */

import { loadConfig } from '@kit-app/config'
import {
  activityEvents,
  type Tenant,
  tenantDepartures,
  tenantUsers,
  users,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestInvitation,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { APP_ROLE } from '../../../src/db/internal/rls'
import { admitUser } from '../../../src/identity/admission'
import {
  removeIdpMembership,
  upsertIdpMembership,
} from '../../../src/identity/idp/internal/idp-tenancy'
import { getSingleTenant } from '../../../src/org/internal/tenant-creation'

const db = setupTestDatabase()
const logger = { debug() {}, info() {}, warn() {}, error() {} }

const address = (prefix = 'back') => `${prefix}_${uniqueId().toLowerCase()}@acme.test`

const config = (overrides: Record<string, unknown> = {}) =>
  loadConfig(createTestEnv({ TENANCY_MODE: 'single', SIGNUP_MODE: 'open', ...overrides }))

let tenant: Tenant
let owner: { id: string; cookie: Record<string, string> }

beforeAll(async () => {
  // THE tenant is the oldest row; make sure there is one on a fresh database.
  tenant = (await getSingleTenant(db)) ?? (await createTestTenant(db))
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'owner')
  owner = {
    id: user.id,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
})

/** A sign-in through the kit's own login, as a magic link admits one. */
const signIn = (email: string, cfg = config(), extra: { admittedBy?: 'idp' } = {}) =>
  admitUser(db, cfg, { email, verified: true, proof: 'kit', ...extra }, logger, kit)

async function roleIn(userId: string, tenantId = tenant.id) {
  const row = await db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)),
  })
  return row?.role ?? null
}

async function membershipsOf(userId: string) {
  return db.select().from(tenantUsers).where(eq(tenantUsers.userId, userId))
}

async function departureOf(userId: string, tenantId = tenant.id) {
  const [row] = await db
    .select()
    .from(tenantDepartures)
    .where(and(eq(tenantDepartures.tenantId, tenantId), eq(tenantDepartures.userId, userId)))
  return row
}

/** A member of THE tenant with a session there. */
async function member(role: 'member' | 'admin' = 'member') {
  const user = await createTestUser(db, { email: address() })
  await linkUserToTenant(db, user.id, tenant.id, role)
  return { user, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)) }
}

describe('a returning account with no membership', () => {
  it('joins THE tenant on sign-in, with the join role', async () => {
    const user = await createTestUser(db, { email: address() })
    const admitted = await signIn(user.email)
    expect(admitted).toMatchObject({ ok: true, created: false })
    expect(await roleIn(user.id)).toBe('member')
  })

  it('joins as admin when TENANT_ADMIN_EMAILS lists it, as a new account would', async () => {
    const user = await createTestUser(db, { email: address('admin'), emailVerifiedAt: new Date() })
    await signIn(user.email, config({ TENANT_ADMIN_EMAILS: user.email }))
    expect(await roleIn(user.id)).toBe('admin')
  })
})

describe('a departure keeps the person out', () => {
  it('a member an admin removed does not rejoin by signing in', async () => {
    const { user } = await member()
    const res = await request(`/api/members/${user.id}`, {
      method: 'DELETE',
      headers: owner.cookie,
    })
    expect(res.status).toBe(204)
    expect(await departureOf(user.id)).toMatchObject({ how: 'removed' })
    expect(await signIn(user.email)).toMatchObject({ ok: true })
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('a member who left does not rejoin by signing in', async () => {
    // Leaving is removing yourself, which takes `manage TenantMember`: an admin.
    const { user, cookie } = await member('admin')
    const res = await request(`/api/members/${user.id}`, { method: 'DELETE', headers: cookie })
    expect(res.status).toBe(204)
    expect(await departureOf(user.id)).toMatchObject({ how: 'left' })
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('a member the identity provider removed does not rejoin by signing in', async () => {
    const user = await createTestUser(db, { email: address() })
    await upsertIdpMembership(db, {
      tenantId: tenant.id,
      userId: user.id,
      role: 'member',
      units: kit.units,
      logger,
    })
    expect(
      await removeIdpMembership(db, { tenantId: tenant.id, userId: user.id, units: kit.units })
    ).toBe(true)
    expect(await departureOf(user.id)).toMatchObject({ how: 'idp_removed' })
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('a departure holds after the activity log about the person is pruned', async () => {
    const { user } = await member()
    await request(`/api/members/${user.id}`, { method: 'DELETE', headers: owner.cookie })
    await db.delete(activityEvents).where(eq(activityEvents.subjectId, user.id))
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('a member removed before departures were recorded (activity only) does not rejoin', async () => {
    const user = await createTestUser(db, { email: address() })
    await db.insert(activityEvents).values({
      tenantId: tenant.id,
      userId: owner.id,
      type: 'member.removed',
      subjectType: 'TenantMember',
      subjectId: user.id,
    })
    expect(await departureOf(user.id)).toBeUndefined()
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('dev login behaves like a real sign-in: a removed member does not rejoin', async () => {
    const { user } = await member()
    await request(`/api/members/${user.id}`, { method: 'DELETE', headers: owner.cookie })
    const env = createTestEnv({ TENANCY_MODE: 'single', SIGNUP_MODE: 'open' })
    const res = await request(
      '/auth/dev-login',
      { method: 'POST' },
      { json: { email: user.email }, env }
    )
    expect(res.status).toBe(200)
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('dev login still joins a returning account with no history', async () => {
    const user = await createTestUser(db, { email: address() })
    const env = createTestEnv({ TENANCY_MODE: 'single', SIGNUP_MODE: 'open' })
    await request('/auth/dev-login', { method: 'POST' }, { json: { email: user.email }, env })
    expect(await roleIn(user.id)).toBe('member')
  })

  it('a removed member is let back in by an invitation, and is then a member as any other', async () => {
    const { user } = await member()
    await request(`/api/members/${user.id}`, { method: 'DELETE', headers: owner.cookie })
    const { token } = await createTestInvitation(db, {
      tenantId: tenant.id,
      email: user.email,
      invitedByUserId: owner.id,
      role: 'admin',
    })
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
    const cookie = sessionCookieHeader(await createTestSession(db, user.id))
    const res = await request(`/api/invite/${token}/accept`, { method: 'POST', headers: cookie })
    expect(res.status).toBe(200)
    expect(await roleIn(user.id)).toBe('admin')
    // A later sign-in keeps the membership as it is.
    await signIn(user.email)
    expect(await roleIn(user.id)).toBe('admin')
  })

  it('a departure in one organisation says nothing about another', async () => {
    const other = await createTestTenant(db)
    const user = await createTestUser(db, { email: address() })
    await db
      .insert(tenantDepartures)
      .values({ tenantId: other.id, userId: user.id, how: 'removed' })
    await signIn(user.email)
    expect(await roleIn(user.id)).toBe('member')
  })
})

describe('otherwise nothing changes', () => {
  it('not under TENANCY_MODE=multi: no organisation is joined or made', async () => {
    const user = await createTestUser(db, { email: address() })
    await signIn(user.email, config({ TENANCY_MODE: 'multi' }))
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it.each(['approval', 'invite_only'])('not with SIGNUP_MODE=%s', async mode => {
    const user = await createTestUser(db, { email: address() })
    expect(await signIn(user.email, config({ SIGNUP_MODE: mode }))).toMatchObject({ ok: true })
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('not for an address outside ALLOWED_EMAIL_DOMAINS: the sign-in is refused', async () => {
    const user = await createTestUser(db, { email: `out_${uniqueId().toLowerCase()}@outside.test` })
    const admitted = await signIn(user.email, config({ ALLOWED_EMAIL_DOMAINS: 'acme.test' }))
    expect(admitted).toEqual({ ok: false, reason: 'email_domain_not_allowed' })
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('not for a person the issuer admitted: the claims decide their organisations', async () => {
    const user = await createTestUser(db, { email: address() })
    await signIn(user.email, config(), { admittedBy: 'idp' })
    expect(await membershipsOf(user.id)).toEqual([])
  })

  it('not for a member of another organisation: only a member-less account joins', async () => {
    const other = await createTestTenant(db)
    const user = await createTestUser(db, { email: address() })
    await linkUserToTenant(db, user.id, other.id, 'member')
    await signIn(user.email)
    expect(await roleIn(user.id)).toBeNull()
  })

  it('not for an invitee: they join by accepting, with the invitation’s role', async () => {
    const user = await createTestUser(db, { email: address() })
    await createTestInvitation(db, {
      tenantId: tenant.id,
      email: user.email,
      invitedByUserId: owner.id,
      role: 'admin',
    })
    await signIn(user.email)
    expect(await membershipsOf(user.id)).toEqual([])
  })
})

describe('tenant_departures', () => {
  class RollBack extends Error {}

  /** Run `fn` as the app role scoped to `tenantId`, in a transaction that is rolled back. */
  async function asTenant<T>(tenantId: string, fn: (tx: typeof db) => Promise<T>): Promise<T> {
    let out: T | undefined
    await db
      .transaction(async tx => {
        await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
        await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
        out = await fn(tx as typeof db)
        throw new RollBack()
      })
      .catch(err => {
        if (!(err instanceof RollBack)) throw err
      })
    return out as T
  }

  it('another organisation can neither read nor write a departure', async () => {
    const a = await createTestTenant(db)
    const b = await createTestTenant(db)
    const user = await createTestUser(db)
    await db.insert(tenantDepartures).values({ tenantId: a.id, userId: user.id, how: 'left' })
    const seenByB = await asTenant(b.id, tx =>
      tx.select().from(tenantDepartures).where(eq(tenantDepartures.userId, user.id))
    )
    expect(seenByB).toEqual([])
    const seenByA = await asTenant(a.id, tx =>
      tx.select().from(tenantDepartures).where(eq(tenantDepartures.userId, user.id))
    )
    expect(seenByA).toHaveLength(1)
    await expect(
      asTenant(b.id, tx =>
        tx.insert(tenantDepartures).values({ tenantId: a.id, userId: owner.id, how: 'removed' })
      )
    ).rejects.toThrow()
  })

  it('goes with the user: deleting the user row erases their departures', async () => {
    const user = await createTestUser(db)
    await db.insert(tenantDepartures).values({ tenantId: tenant.id, userId: user.id, how: 'left' })
    await db.delete(users).where(eq(users.id, user.id))
    expect(await departureOf(user.id)).toBeUndefined()
  })
})
