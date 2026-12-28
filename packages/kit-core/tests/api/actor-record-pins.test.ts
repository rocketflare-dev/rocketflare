// @vitest-fixture-agents
/**
 * Pins for WHO each kit record names: for every activity and audit event type a request, the admin
 * console or a run writes, the person in its `userId` / `actorUserId` column, and the three actor
 * columns. The userId half was written against the kit before the recorders took an actor and
 * passes unchanged after it; the actor half is what they write now. One test per event type, each
 * acting through the real app in a tenant of its own, so the row it reads is the one its action
 * wrote. A run's own rows are in `actor-record-mutations.test.ts`. A unit's settings, grants, budget
 * and autonomy limit are set on the fixture's unit, which every app's tests have, never an example
 * domain an app may delete.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents, auditEvents, teamInvitations } from '@kit-app/db/schema'
import { documents } from '@rocketflare/kit-ai/schema'
import type { AuditEventType } from '@rocketflare/kit-contracts/ai/audit'
import {
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { directUpload } from '@rocketflare/kit-testkit/internal/uploads'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createInvitation } from '../../src/org/invitations'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const anthropic = (label: string) => ({
  label,
  provider: 'anthropic',
  model: 'claude-sonnet-4-5',
  apiKey: `sk-ant-${label}-0123456789abcdef`,
})

/** An organisation with its owner signed in, and a plain member. */
async function org() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  return {
    tenant,
    owner,
    member,
    cookie: sessionCookieHeader(await createTestSession(db, owner.id, tenant.id)),
    memberCookie: sessionCookieHeader(await createTestSession(db, member.id, tenant.id)),
  }
}
type Org = Awaited<ReturnType<typeof org>>

async function call(
  path: string,
  init: { method?: string; headers: Record<string, string>; json?: unknown; env?: TestEnv }
) {
  const res = await request(
    path,
    { method: init.method ?? 'GET', headers: init.headers },
    { json: init.json, env: init.env }
  )
  if (res.status >= 400)
    throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`)
  return res
}

async function activityRow(tenantId: string, type: string) {
  const rows = await db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
  expect(rows, `one ${type} row`).toHaveLength(1)
  return rows[0] as NonNullable<(typeof rows)[0]>
}

async function auditRow(tenantId: string, type: string) {
  const rows = await db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, type as AuditEventType)))
  expect(rows, `one ${type} audit row`).toHaveLength(1)
  return rows[0] as NonNullable<(typeof rows)[0]>
}

async function groupType(o: Org) {
  const res = await call('/api/groups/types', {
    method: 'POST',
    headers: o.cookie,
    json: { name: `Type ${uniqueId()}` },
  })
  return json<{ id: string }>(res)
}

async function group(o: Org) {
  const type = await groupType(o)
  const res = await call('/api/groups', {
    method: 'POST',
    headers: o.cookie,
    json: { groupTypeId: type.id, name: `Group ${uniqueId()}` },
  })
  return json<{ id: string }>(res)
}

async function invitation(o: Org, email = `pin_${uniqueId()}@example.test`) {
  const res = await call('/api/invitations', { method: 'POST', headers: o.cookie, json: { email } })
  return json<{ id: string; token?: string }>(res)
}

/** Each case: act, then the event type and the user id its row names today. */
/** What a row's three actor columns hold. */
interface ActorColumns {
  actorKind: 'person' | 'system' | 'public' | null
  actorUnit: string | null
  actorVia: string | null
}

/** A person acting through their session cookie: every case below unless it says otherwise. */
const SESSION: ActorColumns = { actorKind: 'person', actorUnit: null, actorVia: 'session' }

interface Case {
  type: string
  table?: 'activity' | 'audit'
  act: () => Promise<{ tenantId: string; userId: string | null }>
  /** The actor columns the row is written with (default {@link SESSION}). */
  actor?: ActorColumns
}

const CASES: Case[] = [
  {
    type: 'api_key.created',
    act: async () => {
      const o = await org()
      await call('/api/keys', { method: 'POST', headers: o.cookie, json: { name: 'pin' } })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'api_key.revoked',
    act: async () => {
      const o = await org()
      const key = await json<{ id: string }>(
        await call('/api/keys', { method: 'POST', headers: o.cookie, json: { name: 'pin' } })
      )
      await call(`/api/keys/${key.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'member.invited',
    act: async () => {
      const o = await org()
      await invitation(o)
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'member.bulk_invited',
    act: async () => {
      const o = await org()
      await call('/api/invitations/bulk', {
        method: 'POST',
        headers: o.cookie,
        json: { emails: [`a_${uniqueId()}@example.test`, `b_${uniqueId()}@example.test`] },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'invitation.resent',
    act: async () => {
      const o = await org()
      const inv = await invitation(o)
      await db
        .update(teamInvitations)
        .set({ lastSentAt: new Date(Date.now() - 3_600_000) })
        .where(eq(teamInvitations.id, inv.id))
      await call(`/api/invitations/${inv.id}/resend`, { method: 'POST', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'invitation.revoked',
    act: async () => {
      const o = await org()
      const inv = await invitation(o)
      await call(`/api/invitations/${inv.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'member.joined',
    act: async () => {
      const o = await org()
      const invitee = await createTestUser(db)
      const { token } = await createInvitation(db, cfg, logger, new RecordingJobsQueue(), {
        tenantId: o.tenant.id,
        email: invitee.email,
        role: 'member',
        inviter: o.owner,
        actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
      })
      await call(`/api/invite/${token}/accept`, {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, invitee.id, null)),
      })
      return { tenantId: o.tenant.id, userId: invitee.id }
    },
  },
  {
    type: 'member.role_changed',
    act: async () => {
      const o = await org()
      await call(`/api/members/${o.member.id}`, {
        method: 'PATCH',
        headers: o.cookie,
        json: { role: 'admin' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'member.removed',
    act: async () => {
      const o = await org()
      await call(`/api/members/${o.member.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'tenant.updated',
    act: async () => {
      const o = await org()
      await call('/api/tenant', { method: 'PATCH', headers: o.cookie, json: { name: 'Renamed' } })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'tenant.settings_updated',
    act: async () => {
      const o = await org()
      await call('/api/tenant/settings', {
        method: 'PATCH',
        headers: o.cookie,
        json: { timezone: 'Europe/Dublin' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'tenant.created',
    act: async () => {
      const person = await createTestUser(db)
      const res = await call('/api/tenants', {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, person.id, null)),
        json: { name: 'Pinned', slug: `pin-${uniqueId()}` },
      })
      const tenant = await json<{ id: string }>(res)
      return { tenantId: tenant.id, userId: person.id }
    },
  },
  {
    type: 'group_type.created',
    act: async () => {
      const o = await org()
      await groupType(o)
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group_type.updated',
    act: async () => {
      const o = await org()
      const t = await groupType(o)
      await call(`/api/groups/types/${t.id}`, {
        method: 'PATCH',
        headers: o.cookie,
        json: { name: `Renamed ${uniqueId()}` },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group_type.deleted',
    act: async () => {
      const o = await org()
      const t = await groupType(o)
      await call(`/api/groups/types/${t.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.created',
    act: async () => {
      const o = await org()
      await group(o)
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.updated',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/groups/${g.id}`, {
        method: 'PATCH',
        headers: o.cookie,
        json: { name: `Renamed ${uniqueId()}` },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.deleted',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/groups/${g.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.member_added',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/groups/${g.id}/members`, {
        method: 'POST',
        headers: o.cookie,
        json: { userIds: [o.member.id] },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.member_removed',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/groups/${g.id}/members`, {
        method: 'POST',
        headers: o.cookie,
        json: { userIds: [o.member.id] },
      })
      await call(`/api/groups/${g.id}/members/${o.member.id}`, {
        method: 'DELETE',
        headers: o.cookie,
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'group.member_changed',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/members/${o.member.id}/groups`, {
        method: 'PUT',
        headers: o.cookie,
        json: { groupIds: [g.id] },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'domain_settings.changed',
    act: async () => {
      const o = await org()
      await call('/api/domain-grants/fixture', {
        method: 'PATCH',
        headers: o.cookie,
        json: { enabled: false },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'domain_settings.changed',
    table: 'audit',
    act: async () => {
      const o = await org()
      await call('/api/domain-grants/fixture', {
        method: 'PATCH',
        headers: o.cookie,
        json: { enabled: false },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'domain_grant.set',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/domain-grants/fixture/${g.id}`, {
        method: 'PUT',
        headers: o.cookie,
        json: { role: 'member' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'domain_grant.removed',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/domain-grants/fixture/${g.id}`, {
        method: 'PUT',
        headers: o.cookie,
        json: { role: 'member' },
      })
      await call(`/api/domain-grants/fixture/${g.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'budget_override.set',
    act: async () => {
      const o = await org()
      await call('/api/budget-overrides/domain/fixture', {
        method: 'PUT',
        headers: o.cookie,
        json: { maxActiveRuns: 3 },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'budget_override.removed',
    act: async () => {
      const o = await org()
      await call('/api/budget-overrides/domain/fixture', {
        method: 'PUT',
        headers: o.cookie,
        json: { maxActiveRuns: 3 },
      })
      await call('/api/budget-overrides/domain/fixture', {
        method: 'DELETE',
        headers: o.cookie,
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'prompt.overridden',
    act: async () => {
      const o = await org()
      await call('/api/ai/prompts/chat', {
        method: 'PUT',
        headers: o.cookie,
        json: { text: 'Be terse.' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'prompt.reverted',
    act: async () => {
      const o = await org()
      await call('/api/ai/prompts/chat', {
        method: 'PUT',
        headers: o.cookie,
        json: { text: 'Be terse.' },
      })
      await call('/api/ai/prompts/chat', { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'document.ingested',
    act: async () => {
      const o = await org()
      await call('/api/ai/documents/ingest', {
        method: 'POST',
        headers: o.cookie,
        json: { title: 'Pinned', text: 'A short pinned text.' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'document.deleted',
    act: async () => {
      const o = await org()
      const res = await call('/api/ai/documents/ingest', {
        method: 'POST',
        headers: o.cookie,
        json: { title: 'Pinned', text: 'A short pinned text.' },
      })
      const document = await json<{ id: string }>(res)
      await call(`/api/ai/documents/${document.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'document.dated',
    act: async () => {
      const o = await org()
      const res = await call('/api/ai/documents/ingest', {
        method: 'POST',
        headers: o.cookie,
        json: { title: 'Pinned', text: 'A short pinned text.' },
      })
      const document = await json<{ id: string }>(res)
      await call(`/api/ai/documents/${document.id}/written`, {
        method: 'PUT',
        headers: o.cookie,
        json: { writtenOn: '2022-03-04' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'document.visibility_changed',
    act: async () => {
      const o = await org()
      const res = await call('/api/ai/documents/ingest', {
        method: 'POST',
        headers: o.cookie,
        json: { title: 'Pinned', text: 'A short pinned text.' },
      })
      const document = await json<{ id: string }>(res)
      await call(`/api/ai/documents/${document.id}/visibility`, {
        method: 'PUT',
        headers: o.cookie,
        json: { visibility: 'groups', groupIds: [] },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'file.uploaded',
    act: async () => {
      const o = await org()
      const env = createTestEnv()
      const res = await directUpload(env, o.cookie, 'uploads', {
        name: 'pin.txt',
        type: 'text/plain',
        bytes: new TextEncoder().encode('pinned'),
      })
      if (res.status >= 400) throw new Error(`upload: ${res.status} ${await res.text()}`)
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'support.entered',
    act: async () => {
      const o = await org()
      const admin = await createTestGlobalAdmin(db)
      await call(`/api/admin/tenants/${o.tenant.id}/support/enter`, {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, admin.id, null)),
      })
      return { tenantId: o.tenant.id, userId: admin.id }
    },
  },
  {
    type: 'support.left',
    act: async () => {
      const o = await org()
      const admin = await createTestGlobalAdmin(db)
      const cookie = sessionCookieHeader(await createTestSession(db, admin.id, null))
      await call(`/api/admin/tenants/${o.tenant.id}/support/enter`, {
        method: 'POST',
        headers: cookie,
      })
      await call(`/api/admin/tenants/${o.tenant.id}/support/leave`, {
        method: 'POST',
        headers: cookie,
      })
      return { tenantId: o.tenant.id, userId: admin.id }
    },
  },
  {
    type: 'tenant.suspended',
    act: async () => {
      const o = await org()
      const admin = await createTestGlobalAdmin(db)
      await call(`/api/admin/tenants/${o.tenant.id}/suspend`, {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, admin.id, null)),
        json: { suspended: true },
      })
      return { tenantId: o.tenant.id, userId: admin.id }
    },
  },
  {
    type: 'tenant.reactivated',
    act: async () => {
      const o = await org()
      const admin = await createTestGlobalAdmin(db)
      const cookie = sessionCookieHeader(await createTestSession(db, admin.id, null))
      const path = `/api/admin/tenants/${o.tenant.id}/suspend`
      await call(path, { method: 'POST', headers: cookie, json: { suspended: true } })
      await call(path, { method: 'POST', headers: cookie, json: { suspended: false } })
      return { tenantId: o.tenant.id, userId: admin.id }
    },
  },
  {
    type: 'budget_override.set',
    table: 'audit',
    act: async () => {
      const o = await org()
      await call('/api/budget-overrides/domain/fixture', {
        method: 'PUT',
        headers: o.cookie,
        json: { maxActiveRuns: 3 },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'domain_grant.set',
    table: 'audit',
    act: async () => {
      const o = await org()
      const g = await group(o)
      await call(`/api/domain-grants/fixture/${g.id}`, {
        method: 'PUT',
        headers: o.cookie,
        json: { role: 'member' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'autonomy_limit.set',
    act: async () => {
      const o = await org()
      await call('/api/agents/autonomy-limits/domain/fixture', {
        method: 'PUT',
        headers: o.cookie,
        json: { maxAutonomy: 'approve' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'autonomy_limit.removed',
    act: async () => {
      const o = await org()
      const path = '/api/agents/autonomy-limits/domain/fixture'
      await call(path, { method: 'PUT', headers: o.cookie, json: { maxAutonomy: 'approve' } })
      await call(path, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'ai_config.created',
    act: async () => {
      const o = await org()
      await call('/api/ai/config', { method: 'POST', headers: o.cookie, json: anthropic('Pin') })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'ai_config.deleted',
    act: async () => {
      const o = await org()
      const made = await json<{ id: string }>(
        await call('/api/ai/config', { method: 'POST', headers: o.cookie, json: anthropic('Pin') })
      )
      await call(`/api/ai/config/${made.id}`, { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'agent_model.assigned',
    act: async () => {
      const o = await org()
      await call('/api/ai/config', { method: 'POST', headers: o.cookie, json: anthropic('Pin') })
      await call('/api/ai/agent-models/chat', {
        method: 'PUT',
        headers: o.cookie,
        json: { model: 'claude-haiku-4-5' },
      })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'agent_model.reverted',
    act: async () => {
      const o = await org()
      await call('/api/ai/config', { method: 'POST', headers: o.cookie, json: anthropic('Pin') })
      await call('/api/ai/agent-models/chat', {
        method: 'PUT',
        headers: o.cookie,
        json: { model: 'claude-haiku-4-5' },
      })
      await call('/api/ai/agent-models/chat', { method: 'DELETE', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'file.deleted',
    act: async () => {
      const o = await org()
      const env = createTestEnv()
      const res = await directUpload(env, o.cookie, 'uploads', {
        name: 'pin.txt',
        type: 'text/plain',
        bytes: new TextEncoder().encode('pinned'),
      })
      const file = await json<{ id: string }>(res)
      await call(`/api/files/${file.id}`, { method: 'DELETE', headers: o.cookie, env })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
  {
    type: 'document.retried',
    act: async () => {
      const o = await org()
      const res = await call('/api/ai/documents/ingest', {
        method: 'POST',
        headers: o.cookie,
        json: { title: 'Pinned', text: 'A short pinned text.' },
      })
      const document = await json<{ id: string }>(res)
      await db.update(documents).set({ status: 'failed' }).where(eq(documents.id, document.id))
      await call(`/api/ai/documents/${document.id}/retry`, { method: 'POST', headers: o.cookie })
      return { tenantId: o.tenant.id, userId: o.owner.id }
    },
  },
]

describe('who each kit record names (userId), as today', () => {
  for (const c of CASES) {
    const table = c.table ?? 'activity'
    it(`${table} ${c.type}`, async () => {
      const { tenantId, userId } = await c.act()
      const actor = c.actor ?? SESSION
      if (table === 'audit') {
        const row = await auditRow(tenantId, c.type)
        expect(row.actorUserId).toBe(userId)
        expect(row).toMatchObject(actor)
      } else {
        const row = await activityRow(tenantId, c.type)
        expect(row.userId).toBe(userId)
        expect(row).toMatchObject(actor)
      }
    })
  }
})
