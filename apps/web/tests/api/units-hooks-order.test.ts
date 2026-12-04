// @vitest-fixture-agents
/**
 * When the kit's own lifecycle work runs, and what its failure does — pinned so that moving it
 * from the service that calls it onto the unit that owns it keeps both:
 *
 * - **Suspending an organisation** cancels its idle runs AFTER the status write and BEFORE the
 *   activity row and every unit's `onTenantStatusChanged`. A failing read of the runs fails the
 *   suspend (the status stays written; no activity row, no hook); one run that cannot be
 *   cancelled is logged and skipped. Reactivating reads no runs.
 * - **Ending a membership or blocking a person** revokes their AI-client connections INSIDE the
 *   operation's transaction: a failing revoke rolls the whole operation back.
 *
 * The database handle is wrapped in a journal that records every write and read by table, and
 * whether it ran on a transaction, and can make one of them throw.
 */

import { enqueueRun, getRun } from '@rocketflare/kit-agents/runs/internal/runs'
import { setTenantSuspended, setUserBlocked } from '@rocketflare/kit-core/admin/internal/admin'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import {
  blockDeprovisioned,
  removeIdpMembership,
} from '@rocketflare/kit-core/identity/idp/internal/idp-tenancy'
import { removeMember } from '@rocketflare/kit-core/org/members'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import {
  createTestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq, getTableName, sql, type Table } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { activityEvents, mcpGrants, tenants, tenantUsers, users } from '@/db/schema'
import { kit } from '@/kit'
import type { AnyServerPlugin } from '@/plugins/server'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

/**
 * What the journal saw, in order: `<op>:<table>` with `@tx` inside a transaction, `activity:<type>`
 * for each activity row written, and hooks.
 */
const seen: string[] = []

withServerPlugins([
  {
    shared: { id: 'order-probe' },
    hooks: {
      onTenantStatusChanged: async () => {
        seen.push('hook:order-probe')
      },
    },
  },
  {
    shared: { id: 'order-probe-2' },
    hooks: {
      onTenantStatusChanged: async () => {
        seen.push('hook:order-probe-2')
      },
    },
  },
] as unknown as AnyServerPlugin[])

beforeEach(() => {
  seen.length = 0
})

type Op = 'select' | 'insert' | 'update' | 'delete'

/** `db` recording each statement's table (and whether it ran in a transaction); `fail` throws. */
function journal(base: Database, fail?: (op: Op, table: string, inTx: boolean) => boolean) {
  const note = (op: Op, table: Table, inTx: boolean) => {
    const name = getTableName(table)
    seen.push(`${op}:${name}${inTx ? '@tx' : ''}`)
    if (fail?.(op, name, inTx)) throw new Error(`journal: ${op} ${name} failed`)
  }
  const wrap = <T extends object>(target: T, inTx: boolean): T =>
    new Proxy(target, {
      get(t, prop) {
        const value = (t as Record<PropertyKey, unknown>)[prop]
        if (typeof value !== 'function') return value
        if (prop === 'transaction') {
          return (cb: (tx: object) => unknown, ...rest: unknown[]) =>
            value.call(t, (tx: object) => cb(wrap(tx, true)), ...rest)
        }
        if (prop === 'insert' || prop === 'update' || prop === 'delete') {
          return (table: Table) => {
            note(prop, table, inTx)
            const builder = value.call(t, table) as Record<string, unknown>
            if (prop !== 'insert' || getTableName(table) !== 'activity_events') return builder
            const values = builder.values as (v: unknown) => unknown
            return Object.assign(Object.create(builder), {
              values: (v: { type?: string } | { type?: string }[]) => {
                for (const row of [v].flat()) seen.push(`activity:${row.type}`)
                return values.call(builder, v)
              },
            })
          }
        }
        if (prop === 'select') {
          return (...args: unknown[]) => {
            const builder = value.apply(t, args) as Record<string, unknown>
            const from = builder.from as (table: Table, ...r: unknown[]) => unknown
            return Object.assign(Object.create(builder), {
              from: (table: Table, ...r: unknown[]) => {
                note('select', table, inTx)
                return from.call(builder, table, ...r)
              },
            })
          }
        }
        return value.bind(t)
      },
    })
  return wrap(base, false)
}

function fakeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

/** The suspend, as the admin console calls it. */
function suspend(
  handle: Database,
  input: { tenantId: string; suspended: boolean; logger: ReturnType<typeof fakeLogger> }
) {
  return createTestUser(db).then(admin =>
    setTenantSuspended(handle, {
      ...input,
      admin,
      actor: null,
      env,
      platform: testPlatform(env),
      units: kit.units,
    })
  )
}

async function tenantWithQueuedRun() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const { run } = await enqueueRun(db, cfg, testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { text: 'Some text.' },
    userId: user.id,
  })
  return { tenant, run }
}

const at = (entry: string) => {
  const i = seen.indexOf(entry)
  if (i < 0) throw new Error(`not in the journal: ${entry}\n${seen.join('\n')}`)
  return i
}

describe('suspending an organisation', () => {
  it('cancels its idle runs after the status write, before the activity row and every hook', async () => {
    const { tenant, run } = await tenantWithQueuedRun()
    const logger = fakeLogger()
    await suspend(journal(db), { tenantId: tenant.id, suspended: true, logger })

    expect((await getRun(db, tenant.id, run.id))?.status).toBe('cancelled')
    expect(at('update:tenants')).toBeLessThan(at('select:agent_runs'))
    expect(at('select:agent_runs')).toBeLessThan(at('update:agent_runs@tx'))
    expect(at('update:agent_runs@tx')).toBeLessThan(at('activity:tenant.suspended'))
    expect(at('activity:tenant.suspended')).toBeLessThan(at('hook:order-probe'))
    // The units' status hooks, last and in unit order.
    expect(seen.slice(-2)).toEqual(['hook:order-probe', 'hook:order-probe-2'])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('cancels a run parked on a question too', async () => {
    const { tenant, run } = await tenantWithQueuedRun()
    await db.execute(sql`update agent_runs set status = 'awaiting_input' where id = ${run.id}`)
    await suspend(journal(db), { tenantId: tenant.id, suspended: true, logger: fakeLogger() })
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('cancelled')
  })

  it('fails when the runs cannot be read: the status stands, no activity row, no hook', async () => {
    const { tenant, run } = await tenantWithQueuedRun()
    const failing = journal(db, (op, table) => op === 'select' && table === 'agent_runs')
    await expect(
      suspend(failing, { tenantId: tenant.id, suspended: true, logger: fakeLogger() })
    ).rejects.toThrow('journal: select agent_runs failed')

    const [row] = await db.select().from(tenants).where(eq(tenants.id, tenant.id))
    expect(row?.status).toBe('suspended')
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('queued')
    const activity = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, tenant.id))
    expect(activity.map(a => a.type)).not.toContain('tenant.suspended')
    expect(seen).not.toContain('hook:order-probe')
  })

  it('logs a run it cannot cancel and completes the suspend', async () => {
    const { tenant, run } = await tenantWithQueuedRun()
    const logger = fakeLogger()
    const failing = journal(
      db,
      (op, table, inTx) => op === 'update' && table === 'agent_runs' && inTx
    )
    await suspend(failing, { tenantId: tenant.id, suspended: true, logger })

    expect((await getRun(db, tenant.id, run.id))?.status).toBe('queued')
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: tenant.id, runId: run.id }),
      'suspend: could not cancel a run'
    )
    expect(seen).toContain('activity:tenant.suspended')
    expect(seen.at(-1)).toBe('hook:order-probe-2')
  })

  it('reads no runs when reactivating', async () => {
    const { tenant, run } = await tenantWithQueuedRun()
    await suspend(journal(db), { tenantId: tenant.id, suspended: false, logger: fakeLogger() })
    expect(seen).not.toContain('select:agent_runs')
    expect((await getRun(db, tenant.id, run.id))?.status).toBe('queued')
    expect(seen.at(-1)).toBe('hook:order-probe-2')
  })
})

/** A member of a fresh organisation with one live AI-client connection there. */
async function connectedMember(source: 'manual' | 'idp' = 'manual') {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  if (source === 'idp') {
    await db.update(tenantUsers).set({ source: 'idp' }).where(eq(tenantUsers.userId, member.id))
  }
  await db.insert(mcpGrants).values({
    tenantId: tenant.id,
    userId: member.id,
    clientId: 'https://client.example.test/meta',
    scopes: ['mcp:read'],
    resource: 'https://app.example.test/mcp',
    activatedAt: new Date(),
    expiresAt: new Date(Date.now() + 86_400_000),
  })
  return { owner, tenant, member }
}

const grantOf = async (userId: string) =>
  (await db.select().from(mcpGrants).where(eq(mcpGrants.userId, userId)))[0]
const membershipOf = async (userId: string) =>
  (await db.select().from(tenantUsers).where(eq(tenantUsers.userId, userId)))[0]

const failRevoke = (op: Op, table: string, inTx: boolean) =>
  op === 'update' && table === 'mcp_grants' && inTx

function ownerAuth(owner: { id: string }, tenant: { id: string; name: string; slug: string }) {
  return {
    user: owner,
    tenantId: tenant.id,
    tenantUser: { role: 'owner' },
    tenant,
    session: { id: crypto.randomUUID() },
    ability: buildAbility(
      { role: 'owner', isGlobalAdmin: false, features: [], domainRoles: {} } as never,
      kit.units
    ),
    isGlobalAdmin: false,
    features: [],
    groups: [],
    domainRoles: {},
    domains: [],
  } as unknown as AuthContext
}

describe('ending a membership revokes the connections in the same transaction', () => {
  it('removing a member', async () => {
    const { owner, tenant, member } = await connectedMember()
    const remove = (handle: Database) =>
      removeMember(handle, {
        tenantId: tenant.id,
        targetUserId: member.id,
        actor: ownerAuth(owner, tenant),
        units: kit.units,
      })

    await expect(remove(journal(db, failRevoke))).rejects.toThrow('journal: update mcp_grants')
    expect(await membershipOf(member.id)).toBeDefined()
    expect((await grantOf(member.id))?.revokedAt).toBeNull()

    seen.length = 0
    await remove(journal(db))
    expect(at('delete:tenant_users@tx')).toBeLessThan(at('update:mcp_grants@tx'))
    expect(await membershipOf(member.id)).toBeUndefined()
    expect(await grantOf(member.id)).toMatchObject({
      revokeReason: 'member_removed',
      revokedByUserId: owner.id,
    })
  })

  it('an identity provider removing an idp membership', async () => {
    const { tenant, member } = await connectedMember('idp')
    const remove = (handle: Database) =>
      removeIdpMembership(handle, { tenantId: tenant.id, userId: member.id, units: kit.units })

    await expect(remove(journal(db, failRevoke))).rejects.toThrow('journal: update mcp_grants')
    expect(await membershipOf(member.id)).toBeDefined()
    expect((await grantOf(member.id))?.revokedAt).toBeNull()

    seen.length = 0
    expect(await remove(journal(db))).toBe(true)
    expect(at('delete:tenant_users@tx')).toBeLessThan(at('update:mcp_grants@tx'))
    expect(await grantOf(member.id)).toMatchObject({
      revokeReason: 'member_removed',
      revokedByUserId: null,
    })
  })
})

describe('blocking a person revokes every connection in the same transaction', () => {
  it('a global admin’s block', async () => {
    const { member } = await connectedMember()
    const block = (handle: Database) =>
      setUserBlocked(handle, { userId: member.id, blocked: true, units: kit.units })

    await expect(block(journal(db, failRevoke))).rejects.toThrow('journal: update mcp_grants')
    const [unblocked] = await db.select().from(users).where(eq(users.id, member.id))
    expect(unblocked?.blockedAt).toBeNull()
    expect((await grantOf(member.id))?.revokedAt).toBeNull()

    seen.length = 0
    await block(journal(db))
    expect(at('update:users@tx')).toBeLessThan(at('update:mcp_grants@tx'))
    expect(await grantOf(member.id)).toMatchObject({ revokeReason: 'blocked' })
  })

  it('unblocking revokes nothing and restores nothing', async () => {
    const { member } = await connectedMember()
    await setUserBlocked(journal(db), { userId: member.id, blocked: false, units: kit.units })
    expect(seen).not.toContain('update:mcp_grants@tx')
    expect((await grantOf(member.id))?.revokedAt).toBeNull()
  })

  it('an identity provider’s block (single tenancy)', async () => {
    const { member } = await connectedMember('idp')
    const block = (handle: Database) =>
      blockDeprovisioned(handle, {
        userId: member.id,
        source: 'plugin:order-probe',
        units: kit.units,
      })

    await expect(block(journal(db, failRevoke))).rejects.toThrow('journal: update mcp_grants')
    const [unblocked] = await db.select().from(users).where(eq(users.id, member.id))
    expect(unblocked?.blockedAt).toBeNull()

    seen.length = 0
    await block(journal(db))
    expect(at('update:users@tx')).toBeLessThan(at('update:mcp_grants@tx'))
    expect(await grantOf(member.id)).toMatchObject({ revokeReason: 'blocked' })
  })
})
