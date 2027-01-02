/**
 * Invitations end to end: create / bulk / resend / revoke, public details, transactional
 * accept (email must match; never demotes), pending list across tenants, prune.
 */

import { loadConfig } from '@kit-app/config'
import { notifications, teamInvitations, tenantUsers } from '@kit-app/db/schema'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { requestMagicLink } from '../../src/identity/sign-in/magic-link-sign-in'
import { createInvitation } from '../../src/org/invitations'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const jobs = new RecordingJobsQueue()
/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({ TENANT_SCOPE_MODE: 'off' })

async function tenantWithOwner() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  return {
    owner: user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

const newEmail = () => `inv_${uniqueId().toLowerCase()}@example.test`

describe('POST /api/invitations', () => {
  it('owner/admin create; member 403; returns invitationSchema shape', async () => {
    const { tenant, cookie, owner } = await tenantWithOwner()
    const email = newEmail()
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email, role: 'admin' } }
    )
    expect(res.status).toBe(201)
    const body = await json<{
      id: string
      email: string
      role: string
      status: string
      invitedByName: string
      tenantId: string
    }>(res)
    expect(body).toMatchObject({
      email,
      role: 'admin',
      status: 'pending',
      invitedByName: owner.name,
      tenantId: tenant.id,
    })
    expect(body).not.toHaveProperty('tokenHash')

    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const denied = await request(
      '/api/invitations',
      {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, member.id, tenant.id)),
      },
      { json: { email: newEmail() } }
    )
    expect(denied.status).toBe(403)
  })

  it('says nothing of a member of another organisation, or of an invitation there', async () => {
    const { cookie } = await tenantWithOwner()
    const other = await tenantWithOwner()
    const invitedThere = newEmail()
    const invite = (headers: Record<string, string>, email: string) =>
      request('/api/invitations', { method: 'POST', headers }, { json: { email } })
    expect((await invite(other.cookie, invitedThere)).status).toBe(201)
    expect((await invite(cookie, invitedThere)).status).toBe(201)
    expect((await invite(cookie, other.owner.email)).status).toBe(201)
  })

  it('409 already_invited / already_member; 400 for role support', async () => {
    const { tenant, cookie, owner } = await tenantWithOwner()
    const email = newEmail()
    await request('/api/invitations', { method: 'POST', headers: cookie }, { json: { email } })
    const dup = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email } }
    )
    expect(dup.status).toBe(409)
    expect(await json(dup)).toMatchObject({ code: 'already_invited' })
    const asMember = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email: owner.email } }
    )
    expect(asMember.status).toBe(409)
    expect(await json(asMember)).toMatchObject({ code: 'already_member' })
    const bad = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email: newEmail(), role: 'support' } }
    )
    expect(bad.status).toBe(400)
    expect(tenant.id).toBeTruthy()
  })

  it('GET lists pending only and is tenant-scoped', async () => {
    const a = await tenantWithOwner()
    const b = await tenantWithOwner()
    const email = newEmail()
    await request('/api/invitations', { method: 'POST', headers: a.cookie }, { json: { email } })
    const listA = await json<{ items: Array<{ email: string }> }>(
      await request('/api/invitations', { headers: a.cookie })
    )
    const listB = await json<{ items: Array<{ email: string }> }>(
      await request('/api/invitations', { headers: b.cookie }, { env: queryFilterOnly })
    )
    expect(listA.items.map(i => i.email)).toContain(email)
    expect(listB.items.map(i => i.email)).not.toContain(email)
  })
})

describe('bulk / resend / revoke', () => {
  it('POST /bulk reports per-address outcomes', async () => {
    const { cookie, owner } = await tenantWithOwner()
    const e1 = newEmail()
    const e2 = newEmail()
    const res = await request(
      '/api/invitations/bulk',
      { method: 'POST', headers: cookie },
      { json: { emails: [e1, e2, e1.toUpperCase(), owner.email], role: 'member' } }
    )
    expect(res.status).toBe(200)
    const { results } = await json<{
      results: Array<{ email: string; status: string; reason?: string }>
    }>(res)
    expect(
      results
        .filter(r => r.status === 'invited')
        .map(r => r.email)
        .sort()
    ).toEqual([e1, e2].sort())
    expect(results.find(r => r.email === e1 && r.status === 'skipped')?.reason).toBe('duplicate')
    expect(results.find(r => r.email === owner.email)).toMatchObject({
      status: 'skipped',
      reason: 'already_member',
    })
  })

  it('resend rotates the token (old link dies) and revoke removes it from the list', async () => {
    const { tenant, cookie, owner } = await tenantWithOwner()
    const { invitation, token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email: newEmail(),
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    expect((await request(`/api/invite/${token}`)).status).toBe(200)
    await db
      .update(teamInvitations)
      .set({ lastSentAt: new Date(Date.now() - 3_600_000) })
      .where(eq(teamInvitations.id, invitation.id))
    // Neither a member here nor the owner of another organisation may touch it.
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const memberCookie = sessionCookieHeader(await createTestSession(db, member.id, tenant.id))
    const other = await tenantWithOwner()
    for (const [headers, status] of [
      [memberCookie, 403],
      [other.cookie, 404],
    ] as const) {
      const options = { env: queryFilterOnly }
      const byId = `/api/invitations/${invitation.id}`
      const resend = await request(`${byId}/resend`, { method: 'POST', headers }, options)
      expect(resend.status).toBe(status)
      expect((await request(byId, { method: 'DELETE', headers }, options)).status).toBe(status)
    }
    expect((await request(`/api/invite/${token}`)).status).toBe(200)

    const bulk = await request(
      '/api/invitations/bulk',
      { method: 'POST', headers: memberCookie },
      { json: { emails: [newEmail()], role: 'member' } }
    )
    expect(bulk.status).toBe(403)

    const resent = await request(`/api/invitations/${invitation.id}/resend`, {
      method: 'POST',
      headers: cookie,
    })
    expect(resent.status).toBe(200)
    expect((await request(`/api/invite/${token}`)).status).toBe(404)
    const env = createTestEnv()
    const revoked = await request(
      `/api/invitations/${invitation.id}`,
      { method: 'DELETE', headers: cookie },
      { env }
    )
    expect(revoked.status).toBe(204)
    expect(stubs(env).hub.broadcasts.map(b => b.args.at(-1))).toEqual([
      expect.objectContaining({
        type: 'invitation.changed',
        tenantId: tenant.id,
        payload: { id: invitation.id },
      }),
    ])
    const list = await json<{ items: Array<{ id: string }> }>(
      await request('/api/invitations', { headers: cookie })
    )
    expect(list.items.map(i => i.id)).not.toContain(invitation.id)
    expect(
      (
        await request(`/api/invitations/${invitation.id}/resend`, {
          method: 'POST',
          headers: cookie,
        })
      ).status
    ).toBe(409)
  })
})

describe('public GET /api/invite/:token', () => {
  it('returns invitationDetailsSchema fields and nothing sensitive', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const email = newEmail()
    const { token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email,
      role: 'admin',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const res = await request(`/api/invite/${token}`)
    expect(res.status).toBe(200)
    const body = await json<Record<string, unknown>>(res)
    expect(body).toMatchObject({
      email,
      role: 'admin',
      status: 'pending',
      tenant: { name: tenant.name, slug: tenant.slug },
      invitedByName: owner.name,
    })
    expect(body).not.toHaveProperty('id')
    expect(body).not.toHaveProperty('tenantId')
  })

  it('404 for an unknown token; expired shows status expired', async () => {
    expect((await request('/api/invite/nope')).status).toBe(404)
    const { tenant, owner } = await tenantWithOwner()
    const { invitation, token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email: newEmail(),
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    await db
      .update(teamInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(teamInvitations.id, invitation.id))
    expect((await json<{ status: string }>(await request(`/api/invite/${token}`))).status).toBe(
      'expired'
    )
  })
})

describe('POST /api/invite/:token/accept', () => {
  it('401 without a cookie', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const { token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email: newEmail(),
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    expect((await request(`/api/invite/${token}/accept`, { method: 'POST' })).status).toBe(401)
  })

  it('accepts transactionally: membership, acceptedAt, session selects the tenant, inviter notified', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const email = newEmail()
    const { invitation, token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email,
      role: 'admin',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const invitee = await createTestUser(db, { email })
    const cookie = sessionCookieHeader(await createTestSession(db, invitee.id))
    const res = await request(`/api/invite/${token}/accept`, { method: 'POST', headers: cookie })
    expect(res.status).toBe(200)
    const body = await json<SessionResponse>(res)
    expect(body.tenant).toMatchObject({ id: tenant.id, role: 'admin' })
    const [row] = await db
      .select()
      .from(teamInvitations)
      .where(eq(teamInvitations.id, invitation.id))
    expect(row?.acceptedAt).not.toBeNull()
    const notes = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.tenantId, tenant.id), eq(notifications.userId, owner.id)))
    expect(notes.some(n => n.type === 'invitation_accepted')).toBe(true)
    // second accept → 410
    const again = await request(`/api/invite/${token}/accept`, { method: 'POST', headers: cookie })
    expect(again.status).toBe(410)
    expect(await json(again)).toMatchObject({ code: 'invitation_accepted' })
  })

  it('403 invitation_email_mismatch when the session email differs', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const { token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email: newEmail(),
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const stranger = await createTestUser(db)
    const res = await request(`/api/invite/${token}/accept`, {
      method: 'POST',
      headers: sessionCookieHeader(await createTestSession(db, stranger.id)),
    })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'invitation_email_mismatch' })
  })

  it('never demotes: an existing owner accepting a member invitation stays owner', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const second = await createTestUser(db)
    await linkUserToTenant(db, second.id, tenant.id, 'owner')
    // an invitation for a member who is already an owner cannot be created via the API (409), so insert directly
    const { hashToken } = await import('../../src/crypto/internal/hash')
    const { randomToken } = await import('../../src/crypto/internal/ids')
    const token = randomToken(32)
    await db.insert(teamInvitations).values({
      tenantId: tenant.id,
      email: second.email,
      role: 'member',
      tokenHash: await hashToken(token),
      invitedByUserId: owner.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    // the partial unique index means we must not have another pending row — fine, fresh tenant
    const res = await request(`/api/invite/${token}/accept`, {
      method: 'POST',
      headers: sessionCookieHeader(await createTestSession(db, second.id, tenant.id)),
    })
    expect(res.status).toBe(200)
    const [m] = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, second.id)))
    expect(m?.role).toBe('owner')
  })

  it('a NEW user under invite_only: magic link admits them, then accept joins them', async () => {
    const { tenant, owner } = await tenantWithOwner()
    const email = newEmail()
    const { token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email,
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const { verifyUrl } = await requestMagicLink(db, cfg, logger, {
      email,
      redirectTo: `/invite/${token}`,
    })
    // Open the link (→ confirm page), then post its form, as the "Sign in" button does.
    const confirm = new URL(
      (await request(verifyUrl)).headers.get('location') as string,
      'http://x'
    )
    const login = await request('/auth/magic-link/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: confirm.searchParams.toString(),
    })
    expect(new URL(login.headers.get('location') as string, 'http://x').pathname).toBe(
      `/invite/${token}`
    )
    const sessionToken = login.headers
      .getSetCookie()
      .find(c => c.startsWith('__Host-session='))
      ?.split(';')[0]
      ?.split('=')[1] as string
    const pending = await json<{ items: Array<{ tenantId: string; tenantName: string }> }>(
      await request('/api/invitations/pending', { headers: sessionCookieHeader(sessionToken) })
    )
    expect(pending.items).toEqual([
      expect.objectContaining({ tenantId: tenant.id, tenantName: tenant.name }),
    ])
    const res = await request(`/api/invite/${token}/accept`, {
      method: 'POST',
      headers: sessionCookieHeader(sessionToken),
    })
    expect(res.status).toBe(200)
    expect((await json<SessionResponse>(res)).tenant?.id).toBe(tenant.id)
  })
})

describe('GET /api/invitations/pending', () => {
  it('lists invitations addressed to my email across tenants, even with no membership', async () => {
    const a = await tenantWithOwner()
    const b = await tenantWithOwner()
    const email = newEmail()
    await createInvitation(db, cfg, logger, jobs, {
      tenantId: a.tenant.id,
      email,
      role: 'member',
      inviter: a.owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    await createInvitation(db, cfg, logger, jobs, {
      tenantId: b.tenant.id,
      email,
      role: 'admin',
      inviter: b.owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const me = await createTestUser(db, { email })
    const res = await request('/api/invitations/pending', {
      headers: sessionCookieHeader(await createTestSession(db, me.id)),
    })
    expect(res.status).toBe(200)
    const body = await json<{ items: Array<{ tenantId: string }> }>(res)
    expect(body.items.map(i => i.tenantId).sort()).toEqual([a.tenant.id, b.tenant.id].sort())
    const empty = await createTestTenant(db)
    expect(empty.id).toBeTruthy()
  })
})
