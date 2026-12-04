/**
 * The org rules behind `routes/members.ts`, `invitations.ts`, `tenant.ts`, `tenants.ts`, `me.ts`
 * and `access-requests.ts`, tested at the SERVICE layer — independently of those routes, which an
 * app may rewrite:
 *
 * - every entry point makes its own check from the `auth` it is handed (a CASL action, the
 *   tenant-admin or owner rule, a signed-in session) before any query, and a raw path id's shape
 *   only AFTER it, so a powerless caller is refused with the route's 403 before the 404;
 * - the tenant predicate, for a person who belongs to TWO tenants: every list, by-id read and
 *   write stays inside the auth context's tenant, and another tenant's id is the absent 404;
 * - owner-only actions (an owner promotion, a slug change, deleting the organisation), the last
 *   owner, the managed-slug refusal, the slug confirmation and the operation locks — held, and
 *   released on the error path;
 * - an API key is confined to its own organisation and refused what is about the whole account;
 * - each activity row goes through the caller's `defer` (never inline) and each nudge through
 *   `realtime`.
 */

import {
  createTestEnv,
  MemoryKV,
  stubs,
  testHub,
  testLocks,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { RealtimeEvent } from '@rocketflare/shared/realtime'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '@/config'
import {
  accessRequests,
  activityEvents,
  teamInvitations,
  tenantSettings,
  tenants,
  tenantUsers,
  type User,
  userSessions,
  users,
} from '@/db/schema'
import { kit } from '@/kit'
import type { AuthContext } from '../../src/http/types'
import { requestAccessAs } from '../../src/identity/admission'
import {
  getMyPreferences,
  getMyProfile,
  updateMyPreferences,
  updateMyProfile,
} from '../../src/identity/profile'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import {
  bulkInviteAs,
  inviteMemberAs,
  listInvitationsAs,
  listMyPendingInvitations,
  resendInvitationAs,
  revokeInvitationAs,
} from '../../src/org/invitation-admin'
import { createInvitation } from '../../src/org/invitations'
import { changeMemberRole, listMembers, removeMember } from '../../src/org/members'
import {
  createTenantAs,
  deleteCurrentTenant,
  getCurrentTenant,
  getCurrentTenantSettings,
  listMyTenants,
  updateCurrentTenant,
  updateCurrentTenantSettings,
} from '../../src/org/tenant-admin'
import { buildAbility, emptyAbility } from '../../src/permissions/internal/abilities'
import type { Realtime } from '../../src/realtime/internal/realtime'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const single = { ...cfg, TENANCY_MODE: 'single' as const }
const idpManaged = {
  ...cfg,
  OIDC_ISSUER: 'https://issuer.example.test',
  OIDC_CLIENT_ID: 'client',
  OIDC_MANAGED_TENANCY: true,
}
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

/** A full auth context for `user` acting in `tenant` with `role` (null = no membership). */
function authFor(
  user: User,
  tenant: { id: string; name: string; slug: string } | null,
  role: MembershipRole | null,
  extra: Partial<AuthContext> = {}
): AuthContext {
  return {
    user,
    tenantId: tenant?.id ?? null,
    tenantUser: role ? { role } : null,
    tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug } : null,
    session: { id: crypto.randomUUID() },
    accessRequestStatus: null,
    ability: buildAbility(
      {
        role: role ?? null,
        isGlobalAdmin: false,
        features: [],
        domainRoles: {},
      } as never,
      kit.units
    ),
    isGlobalAdmin: false,
    features: [],
    groups: [],
    domainRoles: {},
    domains: [],
    ...extra,
  } as AuthContext
}

const powerless = (auth: AuthContext): AuthContext => ({ ...auth, ability: emptyAbility() })
const apiKey = (auth: AuthContext): AuthContext => ({
  ...auth,
  session: { id: `api-key:${crypto.randomUUID()}` },
})

/** A `defer` that keeps the work until `flush`, so a test sees what was deferred, not run. */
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

/** `realtime` whose nudges are collected; `events()` runs them and lists what reached the hub. */
function collectingRealtime() {
  const env = createTestEnv()
  const nudges = collectingDefer()
  const realtime: Realtime = { defer: nudges.defer, hub: testHub(env) }
  return {
    realtime,
    async events() {
      await nudges.flush()
      return stubs(env).hub.broadcasts.map(b => ({
        tenantId: b.tenantId,
        method: b.args[0] as string,
        event: b.args.at(-1) as RealtimeEvent,
      }))
    },
  }
}

async function activityRows(tenantId: string, type: string) {
  return db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
}

type Tenant = typeof tenants.$inferSelect

let tenantA: Tenant
let tenantB: Tenant
/** Owner of A and admin of B: one person, two tenants. */
let both: User
let memberA: User
/** A member of B only. */
let outsider: User

beforeAll(async () => {
  tenantA = await createTestTenant(db)
  tenantB = await createTestTenant(db)
  both = await createTestUser(db)
  memberA = await createTestUser(db)
  outsider = await createTestUser(db)
  await linkUserToTenant(db, both.id, tenantA.id, 'owner')
  await linkUserToTenant(db, both.id, tenantB.id, 'admin')
  await linkUserToTenant(db, memberA.id, tenantA.id, 'member')
  await linkUserToTenant(db, outsider.id, tenantB.id, 'member')
})

const ownerA = () => authFor(both, tenantA, 'owner')
const adminB = () => authFor(both, tenantB, 'admin')
const asMemberA = () => authFor(memberA, tenantA, 'member')

// ---- Members ------------------------------------------------------------------------------

describe('members', () => {
  it('listMembers asserts read TenantMember first', async () => {
    await expect(
      listMembers(
        { db, tenantId: tenantA.id, auth: powerless(ownerA()) },
        { page: 1, pageSize: 50 }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You do not have permission to read TenantMember',
    })
  })

  it('listMembers lists only the auth context tenant', async () => {
    const { items, total } = await listMembers(
      { db, tenantId: tenantB.id, auth: adminB() },
      { page: 1, pageSize: 50 }
    )
    expect(items.map(m => m.userId).sort()).toEqual([both.id, outsider.id].sort())
    expect(total).toBe(2)
  })

  it('changeMemberRole asserts manage TenantMember before the id shape', async () => {
    await expect(
      changeMemberRole(db, {
        tenantId: tenantA.id,
        targetUserId: 'not-a-uuid',
        role: 'admin',
        actor: asMemberA(),
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You do not have permission to manage TenantMember',
    })
    await expect(
      changeMemberRole(db, {
        tenantId: tenantA.id,
        targetUserId: 'not-a-uuid',
        role: 'admin',
        actor: ownerA(),
      })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: userId' })
  })

  it('changeMemberRole cannot reach a member of another tenant', async () => {
    await expect(
      changeMemberRole(db, {
        tenantId: tenantA.id,
        targetUserId: outsider.id,
        role: 'admin',
        actor: ownerA(),
      })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Member not found' })
    const [row] = await db
      .select()
      .from(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, tenantB.id), eq(tenantUsers.userId, outsider.id)))
    expect(row?.role).toBe('member')
  })

  it('only an owner assigns owner, and the last owner stays', async () => {
    const t = await createTestTenant(db)
    const owner = await createTestUser(db)
    const admin = await createTestUser(db)
    await linkUserToTenant(db, owner.id, t.id, 'owner')
    await linkUserToTenant(db, admin.id, t.id, 'admin')
    await expect(
      changeMemberRole(db, {
        tenantId: t.id,
        targetUserId: admin.id,
        role: 'owner',
        actor: authFor(admin, t, 'admin'),
      })
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      changeMemberRole(db, {
        tenantId: t.id,
        targetUserId: owner.id,
        role: 'admin',
        actor: authFor(owner, t, 'owner'),
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'last_owner' })
    await expect(
      removeMember(db, {
        tenantId: t.id,
        targetUserId: owner.id,
        actor: authFor(owner, t, 'owner'),
        units: kit.units,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'last_owner' })
  })

  it('removeMember asserts manage TenantMember before the id shape, inside its tenant', async () => {
    await expect(
      removeMember(db, {
        tenantId: tenantA.id,
        targetUserId: 'x',
        actor: asMemberA(),
        units: kit.units,
      })
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      removeMember(db, {
        tenantId: tenantA.id,
        targetUserId: 'x',
        actor: ownerA(),
        units: kit.units,
      })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: userId' })
    await expect(
      removeMember(db, {
        tenantId: tenantA.id,
        targetUserId: outsider.id,
        actor: ownerA(),
        units: kit.units,
      })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Member not found' })
  })
})

// ---- Invitations --------------------------------------------------------------------------

describe('invitations', () => {
  const jobs = new RecordingJobsQueue()
  const writeDeps = (tenantId: string, auth: AuthContext) => {
    const activity = collectingDefer()
    const rt = collectingRealtime()
    return {
      deps: { db, cfg, logger, jobs, tenantId, auth, defer: activity.defer, realtime: rt.realtime },
      activity,
      rt,
    }
  }
  const email = () => `invitee_${uniqueId()}@example.test`

  async function inviteIn(tenant: Tenant, by: User) {
    const { invitation } = await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenant.id,
      email: email(),
      role: 'member',
      inviter: by,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    // Past the resend cooldown, so a resend can claim it.
    await db
      .update(teamInvitations)
      .set({ lastSentAt: new Date(Date.now() - 3_600_000) })
      .where(eq(teamInvitations.id, invitation.id))
    return invitation
  }

  it('every tenant entry point asserts its action before anything else', async () => {
    const none = powerless(ownerA())
    const { deps } = writeDeps(tenantA.id, none)
    await expect(
      listInvitationsAs({ db, tenantId: tenantA.id, auth: none }, { page: 1, pageSize: 20 })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You do not have permission to read Invitation',
    })
    const manage = { statusCode: 403, message: 'You do not have permission to manage Invitation' }
    await expect(inviteMemberAs(deps, { email: email(), role: 'member' })).rejects.toMatchObject(
      manage
    )
    await expect(bulkInviteAs(deps, { emails: [email()], role: 'member' })).rejects.toMatchObject(
      manage
    )
    await expect(resendInvitationAs(deps, 'not-a-uuid')).rejects.toMatchObject(manage)
    await expect(revokeInvitationAs(deps, 'not-a-uuid')).rejects.toMatchObject(manage)
    expect(jobs.sent).toHaveLength(0)
    // A member reads, never manages.
    const member = writeDeps(tenantA.id, asMemberA()).deps
    await expect(inviteMemberAs(member, { email: email(), role: 'member' })).rejects.toMatchObject(
      manage
    )
  })

  it('a raw id is checked after the permission', async () => {
    const { deps } = writeDeps(tenantA.id, ownerA())
    await expect(resendInvitationAs(deps, 'nope')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Not found: id',
    })
    await expect(revokeInvitationAs(deps, 'nope')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Not found: id',
    })
  })

  it('lists, resends and revokes only inside the auth context tenant', async () => {
    const inA = await inviteIn(tenantA, both)
    const inB = await inviteIn(tenantB, both)
    const { items } = await listInvitationsAs(
      { db, tenantId: tenantA.id, auth: ownerA() },
      { page: 1, pageSize: 100 }
    )
    expect(items.map(i => i.id)).toContain(inA.id)
    expect(items.map(i => i.id)).not.toContain(inB.id)

    const { deps } = writeDeps(tenantA.id, ownerA())
    await expect(resendInvitationAs(deps, inB.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(revokeInvitationAs(deps, inB.id)).rejects.toMatchObject({ statusCode: 404 })
    const [row] = await db.select().from(teamInvitations).where(eq(teamInvitations.id, inB.id))
    expect(row?.revokedAt).toBeNull()
  })

  it('invite: the email job, the nudge, then a deferred member.invited row', async () => {
    const { deps, activity, rt } = writeDeps(tenantA.id, ownerA())
    const address = email()
    const before = jobs.sent.length
    const invitation = await inviteMemberAs(deps, { email: address, role: 'member' })
    expect(jobs.sent.length).toBe(before + 1)
    expect(activity.pending()).toBe(1)
    expect(
      (await activityRows(tenantA.id, 'member.invited')).filter(r => r.subjectId === invitation.id)
    ).toHaveLength(0)
    await activity.flush()
    const [row] = (await activityRows(tenantA.id, 'member.invited')).filter(
      r => r.subjectId === invitation.id
    )
    expect(row).toMatchObject({ userId: both.id, metadata: { email: address, role: 'member' } })
    expect(await rt.events()).toEqual([
      expect.objectContaining({
        tenantId: tenantA.id,
        event: expect.objectContaining({ type: 'invitation.changed' }),
      }),
    ])
  })

  it('bulk: one deferred member.bulk_invited row counting those invited', async () => {
    const { deps, activity } = writeDeps(tenantA.id, ownerA())
    const a = email()
    const results = await bulkInviteAs(deps, { emails: [a, a], role: 'member' })
    expect(results.map(r => r.status)).toEqual(['invited', 'skipped'])
    expect(activity.pending()).toBe(1)
    const before = (await activityRows(tenantA.id, 'member.bulk_invited')).length
    await activity.flush()
    const rows = await activityRows(tenantA.id, 'member.bulk_invited')
    expect(rows.length).toBe(before + 1)
    expect(rows.at(-1)?.metadata).toMatchObject({ invited: 1, total: 2, role: 'member' })
  })

  it('resend and revoke: deferred invitation.resent / invitation.revoked rows, revoke nudges', async () => {
    const inv = await inviteIn(tenantA, both)
    const resend = writeDeps(tenantA.id, ownerA())
    await resendInvitationAs(resend.deps, inv.id)
    expect(
      (await activityRows(tenantA.id, 'invitation.resent')).filter(r => r.subjectId === inv.id)
    ).toHaveLength(0)
    await resend.activity.flush()
    expect(
      (await activityRows(tenantA.id, 'invitation.resent')).filter(r => r.subjectId === inv.id)
    ).toHaveLength(1)

    const revoke = writeDeps(tenantA.id, ownerA())
    await revokeInvitationAs(revoke.deps, inv.id)
    expect(revoke.activity.pending()).toBe(1)
    await revoke.activity.flush()
    expect(
      (await activityRows(tenantA.id, 'invitation.revoked')).filter(r => r.subjectId === inv.id)
    ).toHaveLength(1)
    expect(await revoke.rt.events()).toEqual([
      expect.objectContaining({
        tenantId: tenantA.id,
        event: expect.objectContaining({ type: 'invitation.changed', payload: { id: inv.id } }),
      }),
    ])
  })

  it('an admin cannot invite an owner', async () => {
    const { deps } = writeDeps(tenantB.id, adminB())
    await expect(inviteMemberAs(deps, { email: email(), role: 'owner' })).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only an owner can invite an owner',
    })
  })

  it('my pending invitations: a session only, and only my own address', async () => {
    const me = await createTestUser(db)
    await createInvitation(db, cfg, logger, jobs, {
      tenantId: tenantA.id,
      email: me.email,
      role: 'member',
      inviter: both,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const auth = authFor(me, null, null)
    await expect(listMyPendingInvitations({ db, auth: apiKey(auth) })).rejects.toMatchObject({
      statusCode: 403,
      code: 'insufficient_scope',
    })
    const { items } = await listMyPendingInvitations({ db, auth })
    expect(items.map(i => i.email)).toEqual([me.email])
  })
})

// ---- The current tenant -------------------------------------------------------------------

describe('the current tenant', () => {
  const writeDeps = (tenantId: string, auth: AuthContext, config = cfg) => {
    const activity = collectingDefer()
    const rt = collectingRealtime()
    return {
      deps: { db, cfg: config, tenantId, auth, defer: activity.defer, realtime: rt.realtime },
      activity,
      rt,
    }
  }

  it('reads assert read Tenant and answer the auth context tenant', async () => {
    await expect(
      getCurrentTenant({ db, tenantId: tenantA.id, auth: powerless(ownerA()) })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You do not have permission to read Tenant',
    })
    await expect(
      getCurrentTenantSettings({ db, tenantId: tenantA.id, auth: powerless(ownerA()) })
    ).rejects.toMatchObject({ statusCode: 403 })
    expect((await getCurrentTenant({ db, tenantId: tenantB.id, auth: adminB() })).id).toBe(
      tenantB.id
    )
    expect(
      (await getCurrentTenantSettings({ db, tenantId: tenantB.id, auth: adminB() })).tenantId
    ).toBe(tenantB.id)
  })

  it('a rename is admin-level; a slug change owner-only; nothing written when refused', async () => {
    const { deps, activity } = writeDeps(tenantA.id, asMemberA())
    await expect(updateCurrentTenant(deps, { name: 'Nope' })).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only admins can update the organisation',
    })
    const admin = writeDeps(tenantB.id, adminB())
    await expect(
      updateCurrentTenant(admin.deps, { slug: `slug-${uniqueId()}` })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Only the organisation owner can do this',
    })
    expect(activity.pending() + admin.activity.pending()).toBe(0)
    const [b] = await db.select().from(tenants).where(eq(tenants.id, tenantB.id))
    expect(b?.slug).toBe(tenantB.slug)
  })

  it('a managed slug is 409 idp_managed, keeping the same slug is not', async () => {
    const { deps } = writeDeps(tenantA.id, ownerA(), idpManaged)
    await expect(updateCurrentTenant(deps, { slug: `other-${uniqueId()}` })).rejects.toMatchObject({
      statusCode: 409,
      code: 'idp_managed',
    })
    await expect(updateCurrentTenant(deps, { slug: tenantA.slug })).resolves.toMatchObject({
      id: tenantA.id,
    })
  })

  it('a rename touches only this tenant, nudges, and defers tenant.updated', async () => {
    const { deps, activity, rt } = writeDeps(tenantB.id, adminB())
    const name = `Renamed ${uniqueId()}`
    const out = await updateCurrentTenant(deps, { name })
    expect(out).toMatchObject({ id: tenantB.id, name })
    const [a] = await db.select().from(tenants).where(eq(tenants.id, tenantA.id))
    expect(a?.name).toBe(tenantA.name)
    const before = (await activityRows(tenantB.id, 'tenant.updated')).length
    expect(activity.pending()).toBe(1)
    await activity.flush()
    const rows = await activityRows(tenantB.id, 'tenant.updated')
    expect(rows.length).toBe(before + 1)
    expect(rows.at(-1)).toMatchObject({ userId: both.id, metadata: { name } })
    expect(await rt.events()).toEqual([
      expect.objectContaining({
        tenantId: tenantB.id,
        event: expect.objectContaining({ type: 'tenant.changed' }),
      }),
    ])
  })

  it('settings: admin-level, this tenant only, a deferred tenant.settings_updated row', async () => {
    const member = writeDeps(tenantA.id, asMemberA())
    await expect(
      updateCurrentTenantSettings(member.deps, { timezone: 'Europe/London' })
    ).rejects.toMatchObject({ statusCode: 403, message: 'Only admins can update settings' })

    await getCurrentTenantSettings({ db, tenantId: tenantA.id, auth: ownerA() })
    const { deps, activity } = writeDeps(tenantB.id, adminB())
    await updateCurrentTenantSettings(deps, { timezone: 'Asia/Tokyo' })
    const [a] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantA.id))
    expect(a?.timezone).not.toBe('Asia/Tokyo')
    expect(activity.pending()).toBe(1)
    const before = (await activityRows(tenantB.id, 'tenant.settings_updated')).length
    await activity.flush()
    expect((await activityRows(tenantB.id, 'tenant.settings_updated')).length).toBe(before + 1)
  })

  describe('delete', () => {
    async function victim() {
      const t = await createTestTenant(db)
      const owner = await createTestUser(db)
      const admin = await createTestUser(db)
      await linkUserToTenant(db, owner.id, t.id, 'owner')
      await linkUserToTenant(db, admin.id, t.id, 'admin')
      return { t, owner: authFor(owner, t, 'owner'), admin: authFor(admin, t, 'admin') }
    }
    const deps = (
      t: Tenant,
      auth: AuthContext,
      over: { kv?: MemoryKV; jobs?: RecordingJobsQueue | null; cfg?: typeof cfg } = {}
    ) => ({
      db,
      cfg: over.cfg ?? cfg,
      tenantId: t.id,
      auth,
      realtime: collectingRealtime().realtime,
      jobs: over.jobs === undefined ? new RecordingJobsQueue() : over.jobs,
      locks: testLocks(over.kv ?? new MemoryKV()),
    })
    const exists = async (id: string) =>
      (await db.select().from(tenants).where(eq(tenants.id, id))).length === 1

    it('is 404 tenancy_mode_single in single mode, before the owner check', async () => {
      const { t, admin } = await victim()
      await expect(
        deleteCurrentTenant(deps(t, admin, { cfg: single }), t.slug)
      ).rejects.toMatchObject({ statusCode: 404, code: 'tenancy_mode_single' })
    })

    it('is owner-only', async () => {
      const { t, admin } = await victim()
      await expect(deleteCurrentTenant(deps(t, admin), t.slug)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Only the organisation owner can do this',
      })
      expect(await exists(t.id)).toBe(true)
    })

    it('needs the slug typed back', async () => {
      const { t, owner } = await victim()
      await expect(deleteCurrentTenant(deps(t, owner), 'wrong')).rejects.toMatchObject({
        statusCode: 400,
        code: 'confirmation_mismatch',
      })
      expect(await exists(t.id)).toBe(true)
    })

    it('refuses while the lock is held, and leaves the tenant', async () => {
      const { t, owner } = await victim()
      const kv = new MemoryKV()
      await kv.put(`op_lock:tenant:delete:${t.id}`, '{}')
      await expect(deleteCurrentTenant(deps(t, owner, { kv }), t.slug)).rejects.toMatchObject({
        statusCode: 409,
        code: 'operation_in_progress',
      })
      expect(await exists(t.id)).toBe(true)
    })

    it('releases the lock when the delete fails', async () => {
      const { t, owner } = await victim()
      const kv = new MemoryKV()
      await expect(deleteCurrentTenant(deps(t, owner, { kv, jobs: null }), t.slug)).rejects.toThrow(
        /JOBS_QUEUE/
      )
      expect(kv.store.has(`op_lock:tenant:delete:${t.id}`)).toBe(false)
      expect(await exists(t.id)).toBe(true)
    })

    it('deletes only this tenant under the lock, then releases it', async () => {
      const { t, owner } = await victim()
      const kv = new MemoryKV()
      const jobs = new RecordingJobsQueue()
      const putSpy = vi.spyOn(kv, 'put')
      await deleteCurrentTenant(deps(t, owner, { kv, jobs }), t.slug)
      expect(putSpy).toHaveBeenCalledWith(
        `op_lock:tenant:delete:${t.id}`,
        expect.any(String),
        expect.anything()
      )
      expect(kv.store.size).toBe(0)
      expect(await exists(t.id)).toBe(false)
      expect(await exists(tenantA.id)).toBe(true)
      expect(jobs.sent).toHaveLength(1)
    })

    it('with no lock store (none bound) still checks everything, then just deletes', async () => {
      const { t, owner, admin } = await victim()
      await expect(
        deleteCurrentTenant({ ...deps(t, admin), locks: null }, t.slug)
      ).rejects.toMatchObject({ statusCode: 403 })
      const jobs = new RecordingJobsQueue()
      await deleteCurrentTenant({ ...deps(t, owner, { jobs }), locks: null }, t.slug)
      expect(await exists(t.id)).toBe(false)
      expect(jobs.sent).toHaveLength(1)
    })
  })
})

// ---- My tenants ---------------------------------------------------------------------------

describe('my tenants', () => {
  it('a session lists every membership; an API key only its own organisation', async () => {
    const mine = await listMyTenants({ db, auth: ownerA() })
    expect(mine.items.map(t => t.id).sort()).toEqual([tenantA.id, tenantB.id].sort())
    const key = await listMyTenants({ db, auth: apiKey(adminB()) })
    expect(key.items.map(t => t.id)).toEqual([tenantB.id])
  })

  describe('create', () => {
    async function person(extra: Partial<AuthContext> = {}) {
      const user = await createTestUser(db)
      const [session] = await db
        .insert(userSessions)
        .values({
          userId: user.id,
          tokenHash: `hash-${uniqueId()}`,
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .returning()
      return authFor(user, null, null, { session: { id: session?.id ?? '' }, ...extra })
    }
    const input = () => ({ name: `Org ${uniqueId()}`, slug: `org-${uniqueId()}` })

    it('refuses an API key, single mode, managed tenancy and a pending request — in that order', async () => {
      const auth = await person({ accessRequestStatus: 'pending' })
      const kv = new MemoryKV()
      await expect(
        createTenantAs(
          {
            db,
            cfg: single,
            auth: apiKey(auth),
            locks: testLocks(kv),
            units: kit.units,
            contracts: kit.contracts,
          },
          input()
        )
      ).rejects.toMatchObject({ statusCode: 403, code: 'insufficient_scope' })
      await expect(
        createTenantAs(
          {
            db,
            cfg: single,
            auth,
            locks: testLocks(kv),
            units: kit.units,
            contracts: kit.contracts,
          },
          input()
        )
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'tenancy_mode_single',
      })
      await expect(
        createTenantAs(
          {
            db,
            cfg: idpManaged,
            auth,
            locks: testLocks(kv),
            units: kit.units,
            contracts: kit.contracts,
          },
          input()
        )
      ).rejects.toMatchObject({ statusCode: 409, code: 'idp_managed' })
      await expect(
        createTenantAs(
          { db, cfg, auth, locks: testLocks(kv), units: kit.units, contracts: kit.contracts },
          input()
        )
      ).rejects.toMatchObject({
        statusCode: 403,
        code: 'pending_approval',
      })
    })

    it('refuses while the per-person lock is held', async () => {
      const auth = await person()
      const kv = new MemoryKV()
      await kv.put(`op_lock:tenant:create:${auth.user.id}`, '{}')
      const body = input()
      await expect(
        createTenantAs(
          { db, cfg, auth, locks: testLocks(kv), units: kit.units, contracts: kit.contracts },
          body
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'operation_in_progress',
      })
      expect(await db.select().from(tenants).where(eq(tenants.slug, body.slug))).toHaveLength(0)
    })

    it('creates the organisation owned by the caller, selects it, and releases the lock', async () => {
      const auth = await person()
      const kv = new MemoryKV()
      const created = await createTenantAs(
        { db, cfg, auth, locks: testLocks(kv), units: kit.units, contracts: kit.contracts },
        input()
      )
      const [membership] = await db
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, created.id), eq(tenantUsers.userId, auth.user.id)))
      expect(membership?.role).toBe('owner')
      const [session] = await db
        .select()
        .from(userSessions)
        .where(eq(userSessions.id, auth.session.id))
      expect(session?.selectedTenantId).toBe(created.id)
      expect(kv.store.size).toBe(0)
    })

    it('with no lock store (none bound) still refuses an API key, then just creates', async () => {
      const auth = await person()
      await expect(
        createTenantAs(
          { db, cfg, auth: apiKey(auth), locks: null, units: kit.units, contracts: kit.contracts },
          input()
        )
      ).rejects.toMatchObject({ statusCode: 403, code: 'insufficient_scope' })
      const created = await createTenantAs(
        { db, cfg, auth, locks: null, units: kit.units, contracts: kit.contracts },
        input()
      )
      expect(await db.select().from(tenants).where(eq(tenants.id, created.id))).toHaveLength(1)
    })
  })
})

// ---- Profile and access requests ----------------------------------------------------------

describe('profile', () => {
  it('a profile change touches only the caller', async () => {
    const me = await createTestUser(db)
    const other = await createTestUser(db)
    const out = await updateMyProfile({ db, auth: authFor(me, null, null) }, { name: 'Renamed' })
    expect(out).toMatchObject({ id: me.id, name: 'Renamed' })
    const [o] = await db.select().from(users).where(eq(users.id, other.id))
    expect(o?.name).toBe(other.name)
  })

  it('preferences are per person per tenant', async () => {
    await updateMyPreferences({ db, tenantId: tenantA.id, auth: ownerA() }, { theme: 'dark' })
    expect(
      (await getMyPreferences({ db, tenantId: tenantB.id, auth: adminB() })).preferences
    ).not.toHaveProperty('theme')
    expect(
      (await getMyPreferences({ db, tenantId: tenantA.id, auth: ownerA() })).preferences
    ).toMatchObject({ theme: 'dark' })
    expect(
      (await getMyPreferences({ db, tenantId: tenantA.id, auth: asMemberA() })).preferences
    ).not.toHaveProperty('theme')
    expect((await getMyProfile({ db, auth: ownerA() })).preferences).toMatchObject({
      theme: 'dark',
    })
    expect((await getMyProfile({ db, auth: authFor(both, null, null) })).preferences).toEqual({})
  })
})

describe('access requests', () => {
  it('a session only, and always the caller’s own email', async () => {
    const me = await createTestUser(db)
    const auth = authFor(me, null, null)
    await expect(requestAccessAs({ db, auth: apiKey(auth) }, {})).rejects.toMatchObject({
      statusCode: 403,
      code: 'insufficient_scope',
    })
    const row = await requestAccessAs({ db, auth }, { message: 'hi' })
    expect(row).toMatchObject({ email: me.email, userId: me.id, status: 'pending', message: 'hi' })
    const stored = await db.select().from(accessRequests).where(eq(accessRequests.id, row.id))
    expect(stored).toHaveLength(1)
  })
})
