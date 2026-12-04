/**
 * The owner backstops: the decisions that stay CODE whatever the app's matrix says, proved under a
 * fixture app whose matrix tries to grant them away (no kit file edited — `withCells` over the
 * kit's default, built into kit-core's unit). That app gives `admin` the owner's whole governance
 * (`manage Tenant`, as owner holds it) and gives `member` the people cells (`manage TenantMember`,
 * `manage Invitation`). The matrix then lets them administer people and the organisation, and
 * still:
 *
 * - only an owner assigns, removes or invites an owner (`isOwnerLevel`);
 * - an organisation keeps at least one owner (409 `last_owner`), whoever asks;
 * - only an owner changes the slug or deletes the organisation (`assertOwner`);
 * - the platform's support row is never edited or removed here (403 `support_role_locked`).
 *
 * One test per case. `checkMatrix` already refuses a matrix that takes the governance cells from
 * the owner (`tests/config/role-matrix.test.ts`); these are the ones a matrix cannot express.
 */

import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { randomToken } from '@rocketflare/kit-core/crypto/internal/ids'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { kitRoles, withCells } from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { teamInvitations } from '@/db/schema'
import { kit } from '@/kit'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'

const db = setupTestDatabase()

const manage = ['manage'] as const
const GRANTING = withCells(withCells(kitRoles, 'admin', { Tenant: [...manage] }), 'member', {
  TenantMember: [...manage],
  Invitation: [...manage],
})
const app = createApp(
  kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(GRANTING) : u)) as never
)

/** A fresh organisation: one owner, an admin, a member, a support row, and a second member. */
async function org(owners = 1) {
  const tenant = await createTestTenant(db)
  const ids: Record<string, string> = {}
  const cookies: Record<string, Record<string, string>> = {}
  const add = async (name: string, role: MembershipRole, isGlobalAdmin = false) => {
    const user = await createTestUser(db, { isGlobalAdmin })
    await linkUserToTenant(db, user.id, tenant.id, role)
    ids[name] = user.id
    cookies[name] = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  }
  await add('owner', 'owner')
  if (owners > 1) await add('owner2', 'owner')
  await add('admin', 'admin')
  await add('member', 'member')
  await add('member2', 'member')
  await add('support', 'support', true)
  return { tenant, ids, cookies }
}

const call = async (
  cookie: Record<string, string>,
  method: string,
  path: string,
  body?: unknown
) => {
  const res = await request(
    path,
    { method, headers: cookie },
    { app, ...(body !== undefined && { json: body }) }
  )
  const out = (await json(res).catch(() => ({}))) as { code?: string }
  return { status: res.status, code: out.code }
}

describe('the fixture matrix grants what it can', () => {
  it('lets the member administer people and the admin rename the organisation', async () => {
    const { ids, cookies } = await org()
    expect(
      await call(cookies.member, 'PATCH', `/api/members/${ids.member2}`, { role: 'admin' })
    ).toMatchObject({ status: 200 })
    expect(await call(cookies.admin, 'PATCH', '/api/tenant', { name: 'Renamed' })).toMatchObject({
      status: 200,
    })
  })
})

describe('only an owner makes, unmakes or invites an owner', () => {
  for (const who of ['admin', 'member'] as const) {
    it(`${who} cannot promote a member to owner`, async () => {
      const { ids, cookies } = await org()
      expect(
        await call(cookies[who], 'PATCH', `/api/members/${ids.member2}`, { role: 'owner' })
      ).toMatchObject({ status: 403 })
    })
    it(`${who} cannot demote the owner`, async () => {
      const { ids, cookies } = await org(2)
      expect(
        await call(cookies[who], 'PATCH', `/api/members/${ids.owner}`, { role: 'member' })
      ).toMatchObject({ status: 403 })
    })
    it(`${who} cannot remove an owner`, async () => {
      const { ids, cookies } = await org(2)
      expect(await call(cookies[who], 'DELETE', `/api/members/${ids.owner}`)).toMatchObject({
        status: 403,
      })
    })
    it(`${who} cannot invite an owner`, async () => {
      const { cookies } = await org()
      expect(
        await call(cookies[who], 'POST', '/api/invitations', {
          email: `o-${crypto.randomUUID()}@example.com`,
          role: 'owner',
        })
      ).toMatchObject({ status: 403 })
    })
    it(`${who} may still invite a member, as the matrix says`, async () => {
      const { cookies } = await org()
      expect(
        await call(cookies[who], 'POST', '/api/invitations', {
          email: `m-${crypto.randomUUID()}@example.com`,
          role: 'member',
        })
      ).toMatchObject({ status: 201 })
    })
  }
  it('an owner promotes a member to owner', async () => {
    const { ids, cookies } = await org()
    expect(
      await call(cookies.owner, 'PATCH', `/api/members/${ids.member2}`, { role: 'owner' })
    ).toMatchObject({ status: 200 })
  })
})

describe('an organisation keeps at least one owner', () => {
  it('the sole owner cannot step down', async () => {
    const { ids, cookies } = await org()
    expect(
      await call(cookies.owner, 'PATCH', `/api/members/${ids.owner}`, { role: 'admin' })
    ).toMatchObject({ status: 409, code: 'last_owner' })
  })
  it('the sole owner cannot be removed, even by support', async () => {
    const { ids, cookies } = await org()
    expect(await call(cookies.support, 'DELETE', `/api/members/${ids.owner}`)).toMatchObject({
      status: 409,
      code: 'last_owner',
    })
  })
  it('one of two owners may step down', async () => {
    const { ids, cookies } = await org(2)
    expect(
      await call(cookies.owner, 'PATCH', `/api/members/${ids.owner}`, { role: 'admin' })
    ).toMatchObject({ status: 200 })
  })
})

describe('only an owner changes the slug or deletes the organisation', () => {
  it('an admin holding manage Tenant cannot change the slug', async () => {
    const { cookies } = await org()
    expect(
      await call(cookies.admin, 'PATCH', '/api/tenant', { slug: `s-${Date.now().toString(36)}` })
    ).toMatchObject({ status: 403 })
  })
  it('an admin holding manage Tenant cannot delete the organisation', async () => {
    const { tenant, cookies } = await org()
    expect(
      await call(cookies.admin, 'DELETE', '/api/tenant', { confirm: tenant.name })
    ).toMatchObject({ status: 403 })
  })
})

describe('the platform role is locked here', () => {
  for (const who of ['owner', 'admin', 'member'] as const) {
    it(`${who} cannot change the support row`, async () => {
      const { ids, cookies } = await org()
      expect(
        await call(cookies[who], 'PATCH', `/api/members/${ids.support}`, { role: 'member' })
      ).toMatchObject({ status: 403, code: 'support_role_locked' })
    })
    it(`${who} cannot remove the support row`, async () => {
      const { ids, cookies } = await org()
      expect(await call(cookies[who], 'DELETE', `/api/members/${ids.support}`)).toMatchObject({
        status: 403,
        code: 'support_role_locked',
      })
    })
  }
})

describe('who may issue an invitation is the matrix’s, and accept re-reads it', () => {
  /** An app whose admin no longer administers invitations. */
  const narrowed = createApp(
    kit.units.map(u =>
      u.id === KIT_UNIT_IDS.core
        ? createKitCoreUnit(withCells(kitRoles, 'admin', { Invitation: ['read'] }))
        : u
    ) as never
  )

  async function adminIssued() {
    const { tenant, ids } = await org()
    const email = `i-${randomToken(6).toLowerCase()}@example.test`
    const token = randomToken(32)
    await db.insert(teamInvitations).values({
      tenantId: tenant.id,
      email,
      role: 'member',
      tokenHash: await hashToken(token),
      invitedByUserId: ids.admin,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    const invitee = await createTestUser(db, { email })
    const cookie = sessionCookieHeader(await createTestSession(db, invitee.id))
    return { token, cookie }
  }
  const accept = (
    target: ReturnType<typeof createApp>,
    cookie: Record<string, string>,
    t: string
  ) =>
    request(
      `/api/invite/${t}/accept`,
      { method: 'POST', headers: cookie },
      { app: target, env: createTestEnv() }
    )

  it('an admin-issued invitation is honoured under a matrix where admin issues them', async () => {
    const { token, cookie } = await adminIssued()
    expect((await accept(app, cookie, token)).status).toBe(200)
  })
  it('and revoked on accept once the app’s matrix takes manage Invitation from admin', async () => {
    const { token, cookie } = await adminIssued()
    const res = await accept(narrowed, cookie, token)
    expect(res.status).toBe(410)
    expect(await json(res)).toMatchObject({ code: 'invitation_revoked' })
  })
})
