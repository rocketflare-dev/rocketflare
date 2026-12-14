/**
 * An invitation into a suspended organisation (issue #400): accept refuses it with 403
 * `tenant_suspended` before anything is written, it admits no account under invite_only and the
 * invitee's pending list hides it. Suspension does not revoke it: once the organisation is
 * reactivated the same invitation accepts.
 */

import { loadConfig } from '@kit-app/config'
import {
  activityEvents,
  emailOutbox,
  notifications,
  teamInvitations,
  tenants,
  tenantUsers,
  userSessions,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { hashToken } from '../../src/crypto/internal/hash'
import { hasPendingInvitation } from '../../src/identity/admission'
import { createInvitation, listPendingForEmail } from '../../src/org/invitations'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const jobs = new RecordingJobsQueue()

const newEmail = () => `inv_${uniqueId().toLowerCase()}@example.test`

async function setStatus(tenantId: string, status: 'active' | 'suspended') {
  await db.update(tenants).set({ status }).where(eq(tenants.id, tenantId))
}

async function invitedIntoSuspended() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const email = newEmail()
  const { invitation, token } = await createInvitation(db, cfg, logger, jobs, {
    tenantId: tenant.id,
    email,
    role: 'member',
    inviter: owner,
    actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
  })
  await setStatus(tenant.id, 'suspended')
  return { owner, tenant, email, invitation, token }
}

async function countWhere<T>(rows: Promise<T[]>) {
  return (await rows).length
}

describe('accepting an invitation into a suspended organisation', () => {
  it('403 tenant_suspended with nothing written; accepts once reactivated', async () => {
    const { tenant, email, invitation, token } = await invitedIntoSuspended()
    // The invitee belongs to another, active organisation, and their session selects it.
    const { user: invitee, tenant: home } = await createTestTenantWithUser(db, 'member', { email })
    const sessionToken = await createTestSession(db, invitee.id, home.id)
    const cookie = sessionCookieHeader(sessionToken)
    const tokenHash = await hashToken(sessionToken)
    const outboxBefore = await countWhere(
      db.select().from(emailOutbox).where(eq(emailOutbox.tenantId, tenant.id))
    )

    const env = createTestEnv()
    const res = await request(
      `/api/invite/${token}/accept`,
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'tenant_suspended' })

    const membership = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, invitee.id)))
    expect(membership).toEqual([])
    const [inv] = await db
      .select()
      .from(teamInvitations)
      .where(eq(teamInvitations.id, invitation.id))
    expect(inv?.acceptedAt).toBeNull()
    expect(inv?.revokedAt).toBeNull()
    const [session] = await db
      .select({ selectedTenantId: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.tokenHash, tokenHash))
    expect(session?.selectedTenantId).toBe(home.id)
    expect(
      await countWhere(
        db
          .select()
          .from(activityEvents)
          .where(
            and(eq(activityEvents.tenantId, tenant.id), eq(activityEvents.type, 'member.joined'))
          )
      )
    ).toBe(0)
    expect(
      await countWhere(db.select().from(notifications).where(eq(notifications.tenantId, tenant.id)))
    ).toBe(0)
    expect(
      await countWhere(db.select().from(emailOutbox).where(eq(emailOutbox.tenantId, tenant.id)))
    ).toBe(outboxBefore)
    // Nor a nudge: no notification, membership or invitation change reached a socket.
    expect(stubs(env).hub.broadcasts.filter(b => b.tenantId === tenant.id)).toEqual([])
    // The invitee's own organisation still answers.
    expect((await request('/api/members', { headers: cookie })).status).toBe(200)

    await setStatus(tenant.id, 'active')
    const ok = await request(`/api/invite/${token}/accept`, { method: 'POST', headers: cookie })
    expect(ok.status).toBe(200)
    expect((await json<SessionResponse>(ok)).tenant?.id).toBe(tenant.id)
    const joined = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, invitee.id)))
    expect(joined).toEqual([expect.objectContaining({ role: 'member' })])
  })

  it('admits no account under invite_only and is hidden from the pending list until reactivated', async () => {
    const { tenant, email } = await invitedIntoSuspended()
    expect(await hasPendingInvitation(db, kit.roles, email)).toBe(false)
    expect(await listPendingForEmail(db, email)).toEqual([])

    const invitee = await createTestUser(db, { email })
    const pending = await json<{ items: unknown[] }>(
      await request('/api/invitations/pending', {
        headers: sessionCookieHeader(await createTestSession(db, invitee.id)),
      })
    )
    expect(pending.items).toEqual([])

    await setStatus(tenant.id, 'active')
    expect(await hasPendingInvitation(db, kit.roles, email)).toBe(true)
    expect((await listPendingForEmail(db, email)).map(i => i.tenantId)).toEqual([tenant.id])
  })
})
