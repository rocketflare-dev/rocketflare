/**
 * The MCP administration rules, tested at the SERVICE layer (`services/mcp/admin.ts`),
 * independently of `routes/mcp-settings.ts`, `routes/mcp-connections.ts` and their mounts' gates,
 * which an app may rewrite or drop:
 *
 * - an organisation's surface: the tenant's `mcp` flag FIRST (404 `feature_disabled` for every
 *   caller, a global admin included), then `manage McpSettings` — owners and admins, never a
 *   support role or a member — then the raw id, all before the database (the handle here throws);
 * - a person's own connections: the DEPLOYMENT ships `mcp` (else 404), then a session — an API key
 *   is 403 `insufficient_scope` — then the raw id, all before the database;
 * - the tenant is the auth context's: another organisation's connection, call or group is absent;
 *   a person reaches only their own connections;
 * - a settings change records one activity row per change through the caller's `defer`.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { connectMcp, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { activityEvents, groups, groupTypes, mcpToolCalls } from '@/db/schema'
import { kit } from '@/kit'
import {
  getMcpSettingsAs,
  listMcpToolCallsAs,
  listMcpToolsAs,
  listMyMcpConnectionsAs,
  listTenantMcpConnectionsAs,
  mcpSettingsEvents,
  revokeAllTenantMcpConnectionsAs,
  revokeMyMcpConnectionAs,
  revokeTenantMcpConnectionAs,
  updateMcpSettingsAs,
} from '../../src/admin'
import { DEFAULT_MCP_SETTINGS } from '../../src/internal/settings'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = mcpTestEnv()
const cfg = loadConfig(env)
const dark = loadConfig(createTestEnv())
const units = kit.units
const BAD = 'not-a-uuid'
const ABSENT = '00000000-0000-4000-8000-000000000001'

const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the gates (${String(prop)})`)
  },
})
const noDefer = () => {}

type Tenant = Awaited<ReturnType<typeof createTestTenant>>
type Person = Awaited<ReturnType<typeof createTestUser>>

function authFor(
  user: Pick<Person, 'id'>,
  tenant: Pick<Tenant, 'id' | 'name' | 'slug'>,
  role: MembershipRole,
  opts: { features?: string[]; isGlobalAdmin?: boolean; session?: string } = {}
): AuthContext {
  const features = opts.features ?? ['mcp']
  const isGlobalAdmin = opts.isGlobalAdmin ?? false
  return {
    user,
    tenantId: tenant.id,
    tenantUser: { role },
    tenant,
    session: { id: opts.session ?? 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility({ role, isGlobalAdmin, features, domainRoles: {} }, units),
    isGlobalAdmin,
    features,
    groups: [],
    domainRoles: {},
    domains: [],
    grantedDomains: [],
  } as unknown as AuthContext
}

let tenantA: Tenant
let tenantB: Tenant
let adminA: Person
let adminB: Person

beforeAll(async () => {
  tenantA = await createTestTenant(db)
  tenantB = await createTestTenant(db)
  adminA = await createTestUser(db)
  adminB = await createTestUser(db)
  await linkUserToTenant(db, adminA.id, tenantA.id, 'admin')
  await linkUserToTenant(db, adminB.id, tenantB.id, 'admin')
})

const adminCalls = (auth: AuthContext, id = ABSENT) => {
  const deps = { db: untouchable, tenantId: auth.tenantId as string, auth }
  return [
    () => getMcpSettingsAs({ ...deps, cfg }),
    () => updateMcpSettingsAs({ ...deps, defer: noDefer }, { enabled: true }),
    () =>
      listMcpToolsAs({
        ...deps,
        cfg,
        env,
        platform: testPlatform(env),
        units: testHost.units,
        contracts: testHost.contracts,
      }),
    () => listMcpToolCallsAs(deps, { limit: 10 }),
    () => listTenantMcpConnectionsAs({ ...deps, cfg }, 'live'),
    () => revokeTenantMcpConnectionAs(deps, id),
    () => revokeAllTenantMcpConnectionsAs(deps),
  ]
}

describe("an organisation's surface", () => {
  it('is dark without the tenant flag, for every caller, before the ability', async () => {
    const who = { id: ABSENT }
    for (const auth of [
      authFor(who, tenantA, 'owner', { features: [] }),
      authFor(who, tenantA, 'member', { features: [], isGlobalAdmin: true }),
      { ...authFor(who, tenantA, 'owner', { features: [] }), ability: emptyAbility() },
    ]) {
      for (const call of adminCalls(auth, BAD)) {
        await expect(call()).rejects.toMatchObject({ statusCode: 404, code: 'feature_disabled' })
      }
    }
  })

  it('is refused to a support role, a member and a powerless caller, before the id', async () => {
    const who = { id: ABSENT }
    for (const auth of [
      authFor(who, tenantA, 'support'),
      authFor(who, tenantA, 'member'),
      { ...authFor(who, tenantA, 'owner'), ability: emptyAbility() },
    ]) {
      for (const call of adminCalls(auth, BAD)) {
        await expect(call()).rejects.toMatchObject({ statusCode: 403 })
      }
    }
  })

  it('answers a malformed id with the 404 once the action passes, before the database', async () => {
    await expect(
      revokeTenantMcpConnectionAs(
        { db: untouchable, tenantId: tenantA.id, auth: authFor({ id: ABSENT }, tenantA, 'admin') },
        BAD
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
  })

  it("keeps another organisation's connections, calls and groups out", async () => {
    const authA = authFor(adminA, tenantA, 'admin')
    const inA = { db, tenantId: tenantA.id, auth: authA }
    const inB = { db, tenantId: tenantB.id, auth: authFor(adminB, tenantB, 'admin') }
    const conn = await connectMcp(db, env, { tenantId: tenantB.id, userId: adminB.id })
    expect((await listTenantMcpConnectionsAs({ ...inA, cfg }, 'all')).map(c => c.id)).not.toContain(
      conn.grant.id
    )
    expect((await listTenantMcpConnectionsAs({ ...inB, cfg }, 'all')).map(c => c.id)).toContain(
      conn.grant.id
    )
    await expect(revokeTenantMcpConnectionAs(inA, conn.grant.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    expect(await revokeAllTenantMcpConnectionsAs(inA)).toBe(0)
    expect((await listTenantMcpConnectionsAs({ ...inB, cfg }, 'live')).map(c => c.id)).toContain(
      conn.grant.id
    )

    await db.insert(mcpToolCalls).values({
      tenantId: tenantB.id,
      userId: adminB.id,
      grantId: conn.grant.id,
      clientId: conn.grant.clientId,
      tool: 'search_knowledge',
      outcome: 'ok',
      durationMs: 1,
    })
    expect((await listMcpToolCallsAs(inA, { limit: 50 })).items).toHaveLength(0)
    expect((await listMcpToolCallsAs(inB, { limit: 50 })).items).toHaveLength(1)

    const [type] = await db
      .insert(groupTypes)
      .values({ tenantId: tenantB.id, name: 'Rules' })
      .returning()
    const [groupB] = await db
      .insert(groups)
      .values({ tenantId: tenantB.id, groupTypeId: type?.id ?? '', name: 'B only' })
      .returning()
    await expect(
      updateMcpSettingsAs(
        { ...inA, defer: noDefer },
        { connectPolicy: 'groups', connectGroupIds: [groupB?.id ?? ''] }
      )
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it("records one activity row per change through the caller's defer", async () => {
    const work: Array<() => Promise<unknown>> = []
    const deps = {
      db,
      tenantId: tenantA.id,
      auth: authFor(adminA, tenantA, 'admin'),
      defer: (fn: () => Promise<unknown>) => void work.push(fn),
    }
    const after = await updateMcpSettingsAs(deps, { enabled: true, exposure: 'all' })
    expect(after).toMatchObject({ enabled: true, exposure: 'all' })
    expect(work).toHaveLength(2)
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantA.id), eq(activityEvents.type, 'mcp.enabled')))
    expect(await rows()).toHaveLength(0)
    for (const fn of work.splice(0)) await fn()
    expect(await rows()).toHaveLength(1)
    // The same values again change nothing and record nothing.
    await updateMcpSettingsAs(deps, { enabled: true, exposure: 'all' })
    expect(work).toHaveLength(0)
  })

  it('names each kind of change once', () => {
    const before = DEFAULT_MCP_SETTINGS
    expect(mcpSettingsEvents(before, before)).toEqual([])
    expect(
      mcpSettingsEvents(before, {
        ...before,
        enabled: true,
        exposure: 'selected',
        exposedTools: ['a'],
        connectPolicy: 'groups',
        connectGroupIds: ['g'],
      }).map(e => e.type)
    ).toEqual(['mcp.enabled', 'mcp.exposure_changed', 'mcp.connect_policy_changed'])
  })
})

describe("a person's own connections", () => {
  it('is dark where the deployment does not ship MCP, before the session check', async () => {
    const apiKey = authFor({ id: ABSENT }, tenantA, 'owner', { session: 'api-key:x' })
    for (const call of [
      () => listMyMcpConnectionsAs({ db: untouchable, cfg: dark, units, auth: apiKey }, 'live'),
      () => revokeMyMcpConnectionAs({ db: untouchable, cfg: dark, units, auth: apiKey }, BAD),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404, code: 'feature_disabled' })
    }
  })

  it('refuses an API key, then a malformed id, before the database', async () => {
    const apiKey = authFor({ id: ABSENT }, tenantA, 'owner', { session: 'api-key:x' })
    await expect(
      listMyMcpConnectionsAs({ db: untouchable, cfg, units, auth: apiKey }, 'live')
    ).rejects.toMatchObject({ statusCode: 403, code: 'insufficient_scope' })
    await expect(
      revokeMyMcpConnectionAs({ db: untouchable, cfg, units, auth: apiKey }, BAD)
    ).rejects.toMatchObject({ statusCode: 403 })
    const session = authFor({ id: ABSENT }, tenantA, 'owner')
    await expect(
      revokeMyMcpConnectionAs({ db: untouchable, cfg, units, auth: session }, BAD)
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
  })

  it("reaches only the person's own connections, in every organisation", async () => {
    const mine = await connectMcp(db, env, { tenantId: tenantB.id, userId: adminB.id })
    const theirs = await connectMcp(db, env, { tenantId: tenantA.id, userId: adminA.id })
    const me = { db, cfg, units, auth: authFor(adminB, tenantA, 'admin') }
    const listed = (await listMyMcpConnectionsAs(me, 'all')).map(c => c.id)
    expect(listed).toContain(mine.grant.id)
    expect(listed).not.toContain(theirs.grant.id)
    await expect(revokeMyMcpConnectionAs(me, theirs.grant.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    await revokeMyMcpConnectionAs(me, mine.grant.id)
    expect((await listMyMcpConnectionsAs(me, 'live')).map(c => c.id)).not.toContain(mine.grant.id)
  })
})
