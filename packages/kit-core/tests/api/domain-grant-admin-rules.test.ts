/**
 * The domain grant and domain settings rules, tested at the SERVICE layer
 * (`services/domain-grant-admin.ts`), for what a request cannot cause (who may, and in which
 * organisation, is asked in `domain-grants.test.ts` and `domain-access.test.ts`):
 *
 * - an unknown unit is a 404, once `manage Group` has passed;
 * - each change and its audit row commit together (an audit writer that fails rolls the change
 *   back), the activity row goes through the caller's `defer`, and the nudges reach exactly the
 *   people whose access moved; a switch that moved runs the unit's toggled hook in `defer`.
 *
 * The units are fixtures (`withServerPlugins`), not the example domains an app may delete.
 */

import {
  activityEvents,
  auditEvents,
  domainGrants,
  groupMembers,
  groups,
  groupTypes,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { RealtimeEvent } from '@kit-app/shared/realtime'
import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import {
  createTestEnv,
  stubs,
  testHub,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type DomainGrantAdminScope,
  type GovernanceAuditWriter,
  removeDomainGrantAs,
  setDomainGrantAs,
  updateDomainSettingsAs,
} from '../../src/org/domain-grant-admin'
import { listDomainSettings } from '../../src/org/internal/domain-settings'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'
import { buildAbility } from '../../src/permissions/internal/abilities'
import type { Realtime } from '../../src/realtime/internal/realtime'

const A = 'grant-admin-fixture-a'
const A_SUBJECT = 'GrantAdminFixtureA'
type Can = (action: string, subject: string) => void

/** What A's `hooks.onUnitToggled` heard, in order. */
const toggled: Array<{ tenantId: string; enabled: boolean }> = []

withServerPlugins([
  {
    shared: { id: A, label: A },
    grants: {
      owner: (can: Can) => can('manage', A_SUBJECT),
      admin: (can: Can) => can('manage', A_SUBJECT),
      support: (can: Can) => can('read', A_SUBJECT),
      member: (can: Can) => can('read', A_SUBJECT),
    },
    hooks: {
      onUnitToggled: async (_db: unknown, tenantId: string, enabled: boolean) => {
        toggled.push({ tenantId, enabled })
      },
    },
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

type Actor = DomainGrantAdminScope['auth']

function actor(userId: string, role: MembershipRole): Actor {
  return {
    user: { id: userId },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}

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

function writeDeps(tenantId: string, auth: Actor, audit: GovernanceAuditWriter = recordAudit) {
  const activity = collectingDefer()
  const nudges = collectingDefer()
  const env = createTestEnv()
  const realtime: Realtime = { defer: nudges.defer, hub: testHub(env) }
  return {
    deps: {
      db,
      tenantId,
      auth,
      units: kit.units,
      audit,
      defer: activity.defer,
      realtime,
      platform: testPlatform(env),
      env,
    },
    activity,
    async broadcasts() {
      await nudges.flush()
      return stubs(env).hub.broadcasts.map(b => ({
        tenantId: b.tenantId,
        method: b.args[0] as string,
        target: b.args.length > 2 ? b.args[1] : undefined,
        event: b.args.at(-1) as RealtimeEvent,
      }))
    },
  }
}

const quiet = (tenantId: string, auth: Actor) => writeDeps(tenantId, auth).deps

let tenantA: string
let adminId: string
let adminA: Actor
let memberId: string
let groupA: string

async function makeGroup(tenantId: string, members: string[]) {
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId, name: `Type ${crypto.randomUUID().slice(0, 8)}` })
    .returning()
  const [row] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: 'Unit people' })
    .returning()
  const id = row?.id ?? ''
  for (const userId of members)
    await db.insert(groupMembers).values({ tenantId, groupId: id, userId })
  return id
}

async function grantsIn(tenantId: string, groupId: string) {
  return db
    .select()
    .from(domainGrants)
    .where(and(eq(domainGrants.tenantId, tenantId), eq(domainGrants.groupId, groupId)))
}

async function auditOf(tenantId: string, type: string, groupId?: string) {
  const rows = await db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, type as never)))
  return groupId ? rows.filter(r => (r.data as { groupId?: string }).groupId === groupId) : rows
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  const admin = await createTestUser(db)
  adminId = admin.id
  await linkUserToTenant(db, admin.id, tenantA, 'admin')
  adminA = actor(admin.id, 'admin')
  const member = await createTestUser(db)
  memberId = member.id
  await linkUserToTenant(db, member.id, tenantA, 'member')
  groupA = await makeGroup(tenantA, [memberId])
})

describe('the unit check, behind manage Group', () => {
  it('a tenant admin passes the check and meets the unit check behind it', async () => {
    await expect(
      updateDomainSettingsAs(quiet(tenantA, adminA), 'no-such-unit', { access: 'groups' })
    ).rejects.toMatchObject({ statusCode: 404, code: 'unknown_domain' })
    await expect(
      setDomainGrantAs(quiet(tenantA, adminA), {
        domain: 'no-such-unit',
        groupId: groupA,
        role: 'admin',
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'unknown_domain' })
  })
})

describe('the change, its audit row, its activity row and its nudges', () => {
  it('setDomainGrantAs: grant + audit in one transaction, then the row and access.changed to the group', async () => {
    const run = writeDeps(tenantA, adminA)
    const grant = await setDomainGrantAs(run.deps, { domain: A, groupId: groupA, role: 'admin' })
    expect(grant).toMatchObject({ domain: A, groupId: groupA, role: 'admin' })
    expect(await auditOf(tenantA, 'domain_grant.set', groupA)).toMatchObject([
      { actorUserId: adminId, domain: A, data: { groupId: groupA, role: 'admin' } },
    ])
    const activity = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantA), eq(activityEvents.subjectId, groupA)))
    expect(await activity()).toEqual([])
    expect(run.activity.pending()).toBe(1)
    await run.activity.flush()
    expect(await activity()).toMatchObject([
      { type: 'domain_grant.set', userId: adminId, metadata: { domain: A, role: 'admin' } },
    ])
    expect(await run.broadcasts()).toEqual([
      expect.objectContaining({
        tenantId: tenantA,
        method: 'broadcastToUsers',
        target: [memberId],
        event: expect.objectContaining({ type: 'access.changed' }),
      }),
    ])

    const removed = writeDeps(tenantA, adminA)
    await removeDomainGrantAs(removed.deps, { domain: A, groupId: groupA })
    expect(await grantsIn(tenantA, groupA)).toEqual([])
    expect(await auditOf(tenantA, 'domain_grant.removed', groupA)).toHaveLength(1)
    await removed.activity.flush()
    expect((await activity()).map(r => r.type).sort()).toEqual([
      'domain_grant.removed',
      'domain_grant.set',
    ])
    expect(await removed.broadcasts()).toEqual([
      expect.objectContaining({ method: 'broadcastToUsers', target: [memberId] }),
    ])
  })

  it('an audit writer that fails rolls the grant back: no grant, no row, no nudge', async () => {
    const failing: GovernanceAuditWriter = async () => {
      throw new Error('audit unavailable')
    }
    const run = writeDeps(tenantA, adminA, failing)
    await expect(
      setDomainGrantAs(run.deps, { domain: A, groupId: groupA, role: 'member' })
    ).rejects.toThrow('audit unavailable')
    expect(await grantsIn(tenantA, groupA)).toEqual([])
    expect(run.activity.pending()).toBe(0)
    expect(await run.broadcasts()).toEqual([])

    await db
      .insert(domainGrants)
      .values({ tenantId: tenantA, domain: A, groupId: groupA, role: 'member' })
    await expect(
      removeDomainGrantAs(writeDeps(tenantA, adminA, failing).deps, { domain: A, groupId: groupA })
    ).rejects.toThrow('audit unavailable')
    expect(await grantsIn(tenantA, groupA)).toHaveLength(1)
    await db.delete(domainGrants).where(eq(domainGrants.groupId, groupA))

    await expect(
      updateDomainSettingsAs(writeDeps(tenantA, adminA, failing).deps, A, { enabled: false })
    ).rejects.toThrow('audit unavailable')
    expect((await listDomainSettings(db, tenantA)).find(s => s.domain === A)?.enabled).not.toBe(
      false
    )
  })

  it('updateDomainSettingsAs: audit with the change, the toggled hook only when the switch moved, a tenant-wide nudge', async () => {
    const before = toggled.length
    const off = writeDeps(tenantA, adminA)
    const settings = await updateDomainSettingsAs(off.deps, A, { enabled: false })
    expect(settings).toMatchObject({ domain: A, enabled: false })
    expect(await auditOf(tenantA, 'domain_settings.changed')).toContainEqual(
      expect.objectContaining({ actorUserId: adminId, domain: A, data: { enabled: false } })
    )
    // The hook and the activity row are deferred, not run.
    expect(toggled.length).toBe(before)
    expect(off.activity.pending()).toBe(2)
    await off.activity.flush()
    expect(toggled.slice(before)).toEqual([{ tenantId: tenantA, enabled: false }])
    expect(await off.broadcasts()).toEqual([
      expect.objectContaining({
        tenantId: tenantA,
        method: 'broadcast',
        event: expect.objectContaining({ type: 'access.changed', tenantId: tenantA }),
      }),
    ])

    // The same value again: the switch did not move, so no hook — the activity row only.
    const again = writeDeps(tenantA, adminA)
    await updateDomainSettingsAs(again.deps, A, { enabled: false })
    expect(again.activity.pending()).toBe(1)
    await again.activity.flush()
    expect(toggled.length).toBe(before + 1)

    const on = writeDeps(tenantA, adminA)
    await updateDomainSettingsAs(on.deps, A, { enabled: true })
    await on.activity.flush()
    expect(toggled.slice(before)).toEqual([
      { tenantId: tenantA, enabled: false },
      { tenantId: tenantA, enabled: true },
    ])
    const rows = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, tenantA),
          eq(activityEvents.type, 'domain_settings.changed')
        )
      )
    expect(rows.map(r => r.metadata)).toContainEqual({ domain: A, enabled: true })
  })
})
