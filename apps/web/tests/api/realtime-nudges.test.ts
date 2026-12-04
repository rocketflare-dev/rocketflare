/**
 * Realtime nudges: mutations reach `NOTIFICATIONS_HUB` through `services/realtime.ts`
 * as deferred RPC calls — asserted on the recording namespace (`stubs(env).hub.broadcasts`), the
 * way queue producers are asserted on `RecordingQueue`. The event names WHAT changed; the client
 * re-queries. Nudges are a no-op without the binding and never fail the request.
 */

import { notify } from '@rocketflare/kit-core/notifications/notifications'
import { createInvitation } from '@rocketflare/kit-core/org/invitations'
import {
  nudge,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  createTestEnv,
  stubs,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import type { RealtimeEvent } from '@rocketflare/shared/realtime'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
/** Emails are queued by the invitation service; the nudge under test does not depend on it. */
const jobs = new RecordingJobsQueue()
const newEmail = () => `rt_${uniqueId().toLowerCase()}@example.test`

async function ownerWithCookie() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  return { owner: user, tenant, cookie: sessionCookieHeader(await createTestSession(db, user.id)) }
}

/** `[method, event]` pairs recorded for a tenant, event typed for `toMatchObject`. */
function recorded(env: ReturnType<typeof createTestEnv>, tenantId: string) {
  return stubs(env)
    .hub.broadcasts.filter(b => b.tenantId === tenantId)
    .map(b => ({
      method: b.args[0] as string,
      target: b.args[1],
      event: b.args.at(-1) as RealtimeEvent,
    }))
}

describe('realtime nudges', () => {
  it('POST /api/invitations → broadcast invitation.changed to the tenant', async () => {
    const { tenant, cookie } = await ownerWithCookie()
    const env = createTestEnv()
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { env, json: { email: newEmail(), role: 'member' } }
    )
    expect(res.status).toBe(201)
    const calls = recorded(env, tenant.id)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      method: 'broadcast',
      event: { type: 'invitation.changed', tenantId: tenant.id },
    })
    expect(calls[0]?.event.payload).toMatchObject({ id: expect.any(String) })
    expect(Date.parse(calls[0]?.event.at ?? '')).not.toBeNaN()
  })

  it('PATCH /api/members/:userId → broadcast member.changed', async () => {
    const { tenant, cookie } = await ownerWithCookie()
    const target = await createTestUser(db)
    await linkUserToTenant(db, target.id, tenant.id, 'member')
    const env = createTestEnv()
    const res = await request(
      `/api/members/${target.id}`,
      { method: 'PATCH', headers: cookie },
      { env, json: { role: 'admin' } }
    )
    expect(res.status).toBe(200)
    expect(recorded(env, tenant.id)).toEqual([
      expect.objectContaining({
        method: 'broadcast',
        event: expect.objectContaining({
          type: 'member.changed',
          tenantId: tenant.id,
          payload: { id: target.id },
        }),
      }),
    ])
  })

  it('accepting an invitation nudges the inviter (notification.created) and the tenant', async () => {
    const { owner, tenant } = await ownerWithCookie()
    const email = newEmail()
    const { token } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email,
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const invitee = await createTestUser(db, { email })
    const cookie = sessionCookieHeader(await createTestSession(db, invitee.id))
    const env = createTestEnv()
    const res = await request(
      `/api/invite/${token}/accept`,
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(res.status).toBe(200)
    const calls = recorded(env, tenant.id)
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'broadcastToUser',
        target: owner.id,
        event: expect.objectContaining({ type: 'notification.created', tenantId: tenant.id }),
      })
    )
    expect(calls.map(c => c.event.type)).toEqual(
      expect.arrayContaining(['invitation.changed', 'member.changed'])
    )
  })

  it('notify() with a Realtime nudges only that user; without one it just inserts', async () => {
    const { owner, tenant } = await ownerWithCookie()
    const env = createTestEnv()
    const realtime: Realtime = { defer: fn => void fn(), hub: testHub(env) }
    await notify(
      db,
      { tenantId: tenant.id, userId: owner.id, type: 'system', title: 'Hello' },
      realtime
    )
    const [call] = recorded(env, tenant.id)
    expect(call).toMatchObject({
      method: 'broadcastToUser',
      target: owner.id,
      event: { type: 'notification.created', payload: { title: 'Hello', type: 'system' } },
    })
    await expect(
      notify(db, { tenantId: tenant.id, userId: owner.id, type: 'system', title: 'Quiet' })
    ).resolves.toBeUndefined()
    expect(recorded(env, tenant.id)).toHaveLength(1)
  })

  it('group membership changes nudge access.changed to the AFFECTED people only', async () => {
    const { owner, tenant, cookie } = await ownerWithCookie()
    const env = createTestEnv()
    const moved = await createTestUser(db)
    await linkUserToTenant(db, moved.id, tenant.id, 'member')

    const type = (await (
      await request(
        '/api/groups/types',
        { method: 'POST', headers: cookie },
        { env, json: { name: 'Department' } }
      )
    ).json()) as { id: string }
    const group = (await (
      await request(
        '/api/groups',
        { method: 'POST', headers: cookie },
        { env, json: { groupTypeId: type.id, name: 'Finance' } }
      )
    ).json()) as { id: string }

    await request(
      `/api/groups/${group.id}/members`,
      { method: 'POST', headers: cookie },
      { env, json: { userIds: [moved.id] } }
    )
    const added = recorded(env, tenant.id)
    // The admin UI is refreshed tenant-wide; the person whose access moved is told individually.
    expect(added).toContainEqual(
      expect.objectContaining({
        method: 'broadcast',
        event: expect.objectContaining({ type: 'entity.changed' }),
      })
    )
    expect(added).toContainEqual(
      expect.objectContaining({
        method: 'broadcastToUsers',
        target: [moved.id],
        event: expect.objectContaining({ type: 'access.changed' }),
      })
    )
    // The owner is not told: nothing they can see has changed.
    expect(
      added.filter(r => r.method === 'broadcastToUsers').flatMap(r => r.target as string[])
    ).not.toContain(owner.id)

    await request(
      `/api/groups/${group.id}/members/${moved.id}`,
      {
        method: 'DELETE',
        headers: cookie,
      },
      { env }
    )
    expect(recorded(env, tenant.id).filter(r => r.event.type === 'access.changed')).toHaveLength(2)
  })

  it('nudges are a no-op without the binding and never throw', () => {
    const defer = vi.fn()
    const env = createTestEnv({ NOTIFICATIONS_HUB: undefined })
    expect(() =>
      nudge({ defer, hub: testHub(env) }, realtimeEvent('tenant.changed', 't1'))
    ).not.toThrow()
    expect(defer).not.toHaveBeenCalled()
  })

  it('the platform hub addresses the tenant DO by name and returns { delivered }', async () => {
    const env = createTestEnv()
    const event = realtimeEvent('tenant.changed', 'tenant-x', { id: 'tenant-x' })
    await expect(testHub(env)?.toTenant('tenant-x', event)).resolves.toEqual({
      delivered: 0,
    })
    await testHub(env)?.toUsers('tenant-x', ['u1', 'u2'], event)
    expect(stubs(env).hub.broadcasts).toEqual([
      { tenantId: 'tenant-x', args: ['broadcast', event] },
      { tenantId: 'tenant-x', args: ['broadcastToUsers', ['u1', 'u2'], event] },
    ])
  })
})
