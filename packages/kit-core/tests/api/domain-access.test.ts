/**
 * Who may open a unit, and the kill switch (`domain_settings`). What this file pins:
 *
 * - with no settings every installed unit is in `auth.domains`, for every credential, and nothing
 *   about a request changes;
 * - `groups`: closed to a member of no granted group (404 at the door, out of the session, no
 *   tools), open to a member of a group holding any grant, and to the organisation's admins;
 * - off: closed to everyone, admins included; a job, a cron (a `perTenantTask` is never called
 *   for that organisation; a plain task is refused while any organisation has the unit off), a
 *   public mount once it has proved the tenant (`requireOn`,
 *   `memberCan`, identity provisioning) and another unit's call into its `definePublic` function
 *   stop too — while a call through the public function of a unit that is ON answers on the
 *   callee's grant, whatever the caller may open;
 * - an ask's notifications reach the admins of the run's unit;
 * - the unit's `hooks.onUnitToggled` hears each move of its switch (`runUnitToggledHooks`, which
 *   also invalidates the kit's public-site cache for a unit that declares one);
 * - the admin API is admin+ and tenant-bound.
 *
 * The units are fixtures (`withServerPlugins`), not the example domains an app may delete.
 */

import { loadConfig } from '@kit-app/config'
import { domainGrants, domainSettings, groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { ServerUnit } from '@kit-app/units/server'
import { recipientsFor } from '@rocketflare/kit-agents/interrupts/internal/hitl'
import { buildAgentTools } from '@rocketflare/kit-ai/knowledge/tools'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import { DomainUnavailableError, definePublic } from '@rocketflare/kit-sdk/auth'
import { createRouter, type RequestCtx, requestCtx } from '@rocketflare/kit-sdk/http'
import { provisionFor } from '@rocketflare/kit-sdk/identity'
import { perTenantTask } from '@rocketflare/kit-sdk/jobs'
import { memberCan, publicCtx } from '@rocketflare/kit-sdk/public'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  runCron,
  testContractsMiddleware,
  testDatabaseMiddleware,
  testHost,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { authMiddleware, unitDoorMiddleware, unitMiddleware } from '../../src/http/middleware/auth'
import { configMiddleware } from '../../src/http/middleware/config'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { mountPublicRoutes } from '../../src/http/middleware/public-mounts'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import type { AppEnv } from '../../src/http/types'
import { jobDispatchOf, unitMayRun } from '../../src/jobs/internal/consumer'
import { type ScheduledTask, UnitTaskUndeclaredError } from '../../src/jobs/internal/scheduled'
import { loggerFor } from '../../src/observability/logger'
import { runUnitToggledHooks } from '../../src/org/internal/domain-settings'
import { readPublicSiteSwitch } from '../../src/org/internal/public-site-switch'
import { kitRoles, resolveOpenDomains } from '../../src/permissions/internal'
import { authRequester, runRequester } from '../../src/permissions/internal/member-ability'
import { systemActor } from '../../src/permissions/internal/system-actor'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

/** "HR": the unit others read from. "Sales": reads A through A's public function. */
const A = 'access-fixture-a'
const B = 'access-fixture-b'
const A_SUBJECT = 'AccessFixtureA'
const B_SUBJECT = 'AccessFixtureB'
const A_JOB = `${A}.sync`
type Can = (action: string, subject: string) => void

const cronRan: string[] = []
const A_TASK: ScheduledTask = {
  name: 'access-fixture-a-sweep',
  allTenants: true,
  async run({ tenantsOff }) {
    cronRan.push([...(tenantsOff ?? [])].join(','))
  },
}
const plainRan: string[] = []
/**
 * Neither per-tenant nor `allTenants` — which the type refuses, so only a cast (or an untyped
 * JavaScript unit) can make one: refused while A is off anywhere.
 */
const A_PLAIN = {
  name: 'access-fixture-a-plain',
  async run() {
    plainRan.push('ran')
  },
} as unknown as ScheduledTask
/** The job dispatch over the app's units, fixtures included, as the consumer builds it. */
const jobs = () => jobDispatchOf(kit.units)
const perTenantRan: string[] = []
const A_PER_TENANT = perTenantTask('access-fixture-a-each', async ({ tenantId }) => {
  perTenantRan.push(tenantId)
})

/** What A's `hooks.onUnitToggled` heard, in order. */
const toggled: { tenantId: string; enabled: boolean }[] = []

/** A's public mount: a consent-style callback that proves the tenant from its query. */
const hooks = createRouter()
hooks.get('/proved', async c => {
  const ctx = publicCtx(c)
  await ctx.requireOn(c.req.query('tenant') ?? '')
  return c.json({ unit: ctx.unitId })
})
hooks.get('/consent', async c => {
  const ctx = publicCtx(c)
  const who = { tenantId: c.req.query('tenant') ?? '', userId: c.req.query('user') ?? '' }
  return c.json({ allowed: await memberCan(ctx, who, 'manage', A_SUBJECT as never) })
})

function fixtureUnit(id: string, subject: string, dependsOn: string[] = []) {
  return {
    shared: { id, label: id },
    ...(dependsOn.length && { dependsOn }),
    grants: {
      owner: (can: Can) => can('manage', subject),
      admin: (can: Can) => can('manage', subject),
      support: (can: Can) => can('read', subject),
      // A member of the organisation may read; only an admin (of the tenant or the unit) manages.
      member: (can: Can) => can('read', subject),
    },
    tools: () => [
      defineTool({
        egress: false,
        name: `${id.replaceAll('-', '_')}_lookup`,
        description: `Look something up in ${id}`,
        schema: z.object({}),
        handler: async () => 'ok',
      }),
    ],
    ...(id === A && {
      // A serves a cached public site (on no host), so switching it moves the kit's kill switch.
      publicSites: {
        hosts: () => [],
        router: createRouter(),
        cache: { generation: async () => 'g', ttlSeconds: 60 },
      },
      hooks: {
        onUnitToggled: async (_db: unknown, tenantId: string, enabled: boolean) => {
          toggled.push({ tenantId, enabled })
        },
      },
      jobHandlers: { [A_JOB]: async () => {} },
      scheduledTasks: { '* * * * *': [A_TASK, A_PER_TENANT, A_PLAIN] },
    }),
  }
}

withServerPlugins([
  fixtureUnit(A, A_SUBJECT),
  fixtureUnit(B, B_SUBJECT, [A]),
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

/** A's ONE public function: off → refused (the wrapper); then A's own rule, on the role in A. */
const aPublicManage = definePublic(A, async (ctx: Pick<RequestCtx, 'db' | 'tenantId' | 'can'>) =>
  ctx.can('manage', A_SUBJECT as never) ? 'managed' : 'refused by A'
)

/**
 * The real middleware chain a unit mount gets: config → database → auth → stamp → door. `/a/*`
 * and `/b/*` are the two units' mounts; `/b/a-call` is B's handler calling A's public function.
 */
const probe = new Hono<AppEnv>()
probe.onError(errorHandler)
probe.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware
)
probe.use('*', testUnitsMiddleware, testContractsMiddleware)
// A's public mount, through the host's own wiring (the stamp `publicCtx` reads).
mountPublicRoutes(probe, [[`/api/hooks/${A}`, hooks]])
probe.use('/core/*', authMiddleware)
probe.use('/a/*', authMiddleware, unitMiddleware(A), unitDoorMiddleware(A))
probe.use('/b/*', authMiddleware, unitMiddleware(B), unitDoorMiddleware(B))
probe.get('/core/domains', c => c.json({ domains: c.get('auth')?.domains }))
probe.get('/a/ping', c => c.json({ unit: A }))
probe.get('/b/ping', c => c.json({ unit: B }))
probe.get('/b/a-call', async c => {
  const ctx = requestCtx(c)
  try {
    return c.json({ result: await aPublicManage(ctx), isUnitAdmin: ctx.isUnitAdmin })
  } catch (err) {
    return c.json({ result: (err as { code?: string }).code ?? 'error' })
  }
})

const get = (path: string, headers: Record<string, string>) =>
  request(path, { headers }, { app: probe, env })
const domainsOf = async (headers: Record<string, string>) =>
  (await json<{ domains: string[] }>(await get('/core/domains', headers))).domains

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const person = async (role: 'owner' | 'admin' | 'member') => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
    return { userId: user.id, cookie }
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const group = async (name: string, userIds: string[]) => {
    const [row] = await db
      .insert(groups)
      .values({ tenantId, groupTypeId: type?.id ?? '', name })
      .returning()
    const groupId = row?.id ?? ''
    for (const userId of userIds)
      await db.insert(groupMembers).values({ tenantId, groupId, userId })
    return groupId
  }
  const grant = async (domain: string, groupId: string, role: 'admin' | 'member') => {
    await db.insert(domainGrants).values({ tenantId, domain, groupId, role })
  }
  const set = async (
    domain: string,
    values: { access?: 'tenant' | 'groups'; enabled?: boolean }
  ) => {
    await db
      .insert(domainSettings)
      .values({ tenantId, domain, ...values })
      .onConflictDoUpdate({ target: [domainSettings.tenantId, domainSettings.domain], set: values })
  }
  return { tenantId, person, group, grant, set }
}

const toolNames = async (tenantId: string, userId: string) => {
  const run = await runRequester(db, cfg, testHost, tenantId, userId)
  const tools = await buildAgentTools({
    actor: PUBLIC_ACTOR,
    units: testHost.units,
    contracts: testHost.contracts,
    db,
    cfg,
    env,
    platform: testPlatform(env),
    scope: run.scope,
    can: run.can,
    features: [],
    ...(run.requester && { requester: run.requester }),
  })
  return tools.map(t => t.name).filter(n => n.startsWith('access_fixture'))
}
const A_TOOL = 'access_fixture_a_lookup'
const B_TOOL = 'access_fixture_b_lookup'

describe('resolveOpenDomains', () => {
  const units = [{ id: 'x' }, { id: 'y', access: 'groups' as const }]
  const resolve = (input: Partial<Parameters<typeof resolveOpenDomains>[0]>) =>
    resolveOpenDomains({
      units,
      settings: [],
      tenantRole: 'member',
      bypass: false,
      grants: [],
      ...input,
    }).domains

  it('opens every tenant unit, a groups unit only to a grantee or an admin, and no unit off', () => {
    expect(resolve({})).toEqual(['x'])
    expect(resolve({ grants: [{ domain: 'y', role: 'member' }] })).toEqual(['x', 'y'])
    expect(resolve({ bypass: true })).toEqual(['x', 'y'])
    // A stored mode wins over the code's default, either way.
    expect(resolve({ settings: [{ domain: 'y', access: 'tenant', enabled: true }] })).toEqual([
      'x',
      'y',
    ])
    expect(
      resolve({ bypass: true, settings: [{ domain: 'x', access: null, enabled: false }] })
    ).toEqual(['y'])
    expect(resolve({ tenantRole: null, bypass: true })).toEqual([])
  })
})

describe('with no domain settings', () => {
  it('opens every unit to every credential, as before', async () => {
    const o = await org()
    const member = await o.person('member')
    expect(await domainsOf(member.cookie)).toEqual(expect.arrayContaining([A, B]))
    expect((await get('/a/ping', member.cookie)).status).toBe(200)
    const { key } = await createTestApiKey(db, o.tenantId, member.userId, { scopes: ['*'] })
    expect((await get('/a/ping', bearerHeader(key))).status).toBe(200)
    // The requester carries no list at all, so it is exactly what it was before.
    const run = await runRequester(db, cfg, testHost, o.tenantId, member.userId)
    expect(run.requester).not.toHaveProperty('domains')
    expect(await toolNames(o.tenantId, member.userId)).toEqual([A_TOOL, B_TOOL])
  })
})

describe('a unit restricted to groups', () => {
  it('is closed to a member of no granted group, at every door', async () => {
    const o = await org()
    const sales = await o.person('member')
    await o.set(A, { access: 'groups' })

    expect(await domainsOf(sales.cookie)).not.toContain(A)
    const refused = await get('/a/ping', sales.cookie)
    expect(refused.status).toBe(404)
    expect(await json(refused)).toMatchObject({ code: 'domain_unavailable' })
    const { key } = await createTestApiKey(db, o.tenantId, sales.userId, { scopes: ['*'] })
    expect((await get('/a/ping', bearerHeader(key))).status).toBe(404)
    expect(await toolNames(o.tenantId, sales.userId)).toEqual([B_TOOL])
    const session = await json<{ domains?: string[] }>(
      await request('/auth/session', { headers: sales.cookie }, { env })
    )
    expect(session.domains).not.toContain(A)
    expect(session.domains).toContain(B)
  })

  it('opens to a member of a group holding any grant, and to the organisation’s admins', async () => {
    const o = await org()
    const hr = await o.person('member')
    const admin = await o.person('admin')
    await o.set(A, { access: 'groups' })
    await o.grant(A, await o.group('HR', [hr.userId]), 'member')

    for (const who of [hr, admin]) {
      expect((await get('/a/ping', who.cookie)).status).toBe(200)
      expect(await toolNames(o.tenantId, who.userId)).toEqual([A_TOOL, B_TOOL])
    }
    // The MCP and chat requester carries the same list.
    expect(
      authRequester(
        {
          user: { id: hr.userId },
          tenantUser: { role: 'member' },
          isGlobalAdmin: false,
          groups: [],
          domainRoles: {},
          domains: [B],
        } as never,
        testHost.units
      )
    ).toMatchObject({ domains: [B] })
  })
})

describe('the kill switch', () => {
  it('closes the unit to everyone, owners included, and leaves the others open', async () => {
    const o = await org()
    const owner = await o.person('owner')
    await o.set(A, { enabled: false })
    expect((await get('/a/ping', owner.cookie)).status).toBe(404)
    expect((await get('/b/ping', owner.cookie)).status).toBe(200)
    expect(await domainsOf(owner.cookie)).toEqual(expect.arrayContaining([B]))
    expect(await domainsOf(owner.cookie)).not.toContain(A)
    expect(await toolNames(o.tenantId, owner.userId)).toEqual([B_TOOL])
    // A system run's tools leave it out when the caller says it is off.
    const system = await buildAgentTools({
      actor: PUBLIC_ACTOR,
      units: testHost.units,
      contracts: testHost.contracts,
      db,
      cfg,
      env,
      platform: testPlatform(env),
      scope: { tenantId: o.tenantId, userId: null, groupIds: [], bypass: false },
      can: () => false,
      features: [],
      unitsOff: new Set([A]),
    })
    expect(system.map(t => t.name)).not.toContain(A_TOOL)
  })

  it('drops the unit’s queued jobs and tells its cron which organisations to skip', async () => {
    const on = await org()
    const off = await org()
    await off.set(A, { enabled: false })
    const job = (tenantId: string) => ({ type: A_JOB, payload: { tenantId } }) as never
    expect(await unitMayRun(db, job(on.tenantId), jobs())).toBe(true)
    expect(await unitMayRun(db, job(off.tenantId), jobs())).toBe(false)
    // A core job type is never the switch's business.
    expect(
      await unitMayRun(
        db,
        { type: 'email.send', payload: { tenantId: off.tenantId } } as never,
        jobs()
      )
    ).toBe(true)

    cronRan.length = 0
    perTenantRan.length = 0
    const ctx = createExecutionContext()
    const reports = await runCron('* * * * *', env, ctx, {
      unit: A,
      tasks: [A_TASK.name, A_PER_TENANT.name],
      tenants: [on.tenantId, off.tenantId],
    })
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => r.status)).toEqual(['ok', 'ok'])
    // The task that spans every organisation is told which to skip…
    expect(cronRan).toHaveLength(1)
    expect(cronRan[0]?.split(',')).toContain(off.tenantId)
    expect(cronRan[0]?.split(',')).not.toContain(on.tenantId)
    // …and the per-organisation one is never called for the organisation where A is off.
    expect(perTenantRan).toContain(on.tenantId)
    expect(perTenantRan).not.toContain(off.tenantId)
  })

  it('skips the unit’s per-tenant task only for the organisation that turned it off', async () => {
    // No registry handed in: the tick derives its table from `kit.units`, which sees this file's
    // fixture units exactly as it sees an installed plugin. Not narrowed to organisations: the
    // all-organisations task is asserted to be told exactly the one where A is off.
    await db.delete(domainSettings).where(eq(domainSettings.domain, A))
    const on = await org()
    const off = await org()
    await off.set(A, { enabled: false })
    cronRan.length = 0
    perTenantRan.length = 0
    const ctx = createExecutionContext()
    const reports = await runCron('* * * * *', env, ctx, { unit: A })
    await waitOnExecutionContext(ctx)
    const status = Object.fromEntries(reports.map(r => [r.task, r.status]))
    // The per-tenant task and the all-tenants one both run: one organisation's switch refuses
    // neither for every organisation.
    expect(status[A_PER_TENANT.name]).toBe('ok')
    expect(status[A_TASK.name]).toBe('ok')
    expect(perTenantRan).toContain(on.tenantId)
    expect(perTenantRan).not.toContain(off.tenantId)
    // `tenantsOff` also holds every suspended organisation, and other files leave some in the
    // shared database: judge only this test's two.
    const told = cronRan[0]?.split(',') ?? []
    expect(told).toContain(off.tenantId)
    expect(told).not.toContain(on.tenantId)
  })

  it('refuses a plain cron task of the unit while it is off for any organisation', async () => {
    const run = async () => {
      plainRan.length = 0
      const ctx = createExecutionContext()
      const reports = await runCron('* * * * *', env, ctx, { unit: A, tasks: [A_PLAIN.name] })
      await waitOnExecutionContext(ctx)
      return reports
    }
    // The switch is read across every organisation, and earlier tests here turned A off in some.
    await db.delete(domainSettings).where(eq(domainSettings.domain, A))
    const on = await org()
    // On everywhere: the plain task runs as it always did.
    expect((await run()).map(r => r.status)).toEqual(['ok'])
    expect(plainRan).toEqual(['ran'])
    // Off for one organisation: it cannot be split by organisation, so it does not run at all.
    const off = await org()
    await off.set(A, { enabled: false })
    const [report] = await run()
    expect(plainRan).toEqual([])
    expect(report?.status).toBe('failed')
    expect(report?.error).toBeInstanceOf(UnitTaskUndeclaredError)
    expect(report?.error).toMatchObject({ unitId: A, task: A_PLAIN.name })
    expect(on.tenantId).not.toBe(off.tenantId)
  })

  it('refuses a published function with a typed error the caller can catch', async () => {
    const o = await org()
    await o.set(A, { enabled: false })
    const call = aPublicManage({ db, tenantId: o.tenantId, can: () => true })
    await expect(call).rejects.toBeInstanceOf(DomainUnavailableError)
    await expect(call).rejects.toMatchObject({ statusCode: 404, code: 'domain_unavailable' })
  })

  it('refuses a public mount once the handler has proved an organisation where the unit is off', async () => {
    const on = await org()
    const off = await org()
    await off.set(A, { enabled: false })
    const admin = await off.person('admin')
    const onAdmin = await on.person('admin')
    const hook = (path: string) => request(path, {}, { app: probe, env })

    const proved = await hook(`/api/hooks/${A}/proved?tenant=${on.tenantId}`)
    expect(await json(proved)).toEqual({ unit: A })
    const refused = await hook(`/api/hooks/${A}/proved?tenant=${off.tenantId}`)
    expect(refused.status).toBe(404)
    expect(await json(refused)).toMatchObject({ code: 'domain_unavailable' })

    // `memberCan` does it without a line of the handler's: a consent callback completes nothing.
    const consentOn = await hook(
      `/api/hooks/${A}/consent?tenant=${on.tenantId}&user=${onAdmin.userId}`
    )
    expect(await json(consentOn)).toEqual({ allowed: true })
    const consentOff = await hook(
      `/api/hooks/${A}/consent?tenant=${off.tenantId}&user=${admin.userId}`
    )
    expect(consentOff.status).toBe(404)

    // And so does every identity provisioning method that takes the organisation.
    const plugin = {
      db,
      config: cfg,
      env,
      logger: loggerFor(cfg, { test: 'domain-access' }),
      platform: testPlatform(env),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: systemActor(A),
    }
    await expect(
      provisionFor(plugin, A).setMembership({
        tenantId: off.tenantId,
        userId: admin.userId,
        role: 'member',
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'domain_unavailable' })
    await expect(provisionFor(plugin, A).listMembers({ tenantId: on.tenantId })).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: onAdmin.userId })])
    )
  })
})

describe('a call from one unit into another’s public function', () => {
  it('works for a user who may open only the caller, on the callee’s grant, and stops once the callee is off', async () => {
    const o = await org()
    const salesOnly = await o.person('member')
    const hrAdmin = await o.person('member')
    await o.set(A, { access: 'groups' })
    await o.grant(A, await o.group('HR admins', [hrAdmin.userId]), 'admin')
    await o.grant(B, await o.group('Sales admins', [salesOnly.userId]), 'admin')

    // Not granted A, and A is restricted: A's own door is shut to them…
    expect((await get('/a/ping', salesOnly.cookie)).status).toBe(404)
    // …but B's call into A's public function runs, and A's rule answers on their role IN A
    // (member: may read, may not manage) — never on their admin role in B, the calling unit,
    // which is what `isUnitAdmin` reports here.
    expect(await json(await get('/b/a-call', salesOnly.cookie))).toEqual({
      result: 'refused by A',
      isUnitAdmin: true,
    })
    // An admin of A calling from B, where they are a member: A's rule passes on A's grant.
    expect(await json(await get('/b/a-call', hrAdmin.cookie))).toEqual({
      result: 'managed',
      isUnitAdmin: false,
    })

    await o.set(A, { enabled: false })
    expect(await json(await get('/b/a-call', hrAdmin.cookie))).toEqual({
      result: 'domain_unavailable',
    })
    expect((await get('/b/ping', hrAdmin.cookie)).status).toBe(200)
  })
})

describe('an ask', () => {
  it('reaches the admins of the run’s unit beside the tenant’s, and nobody else', async () => {
    const o = await org()
    const owner = await o.person('owner')
    const hrAdmin = await o.person('member')
    const hrMember = await o.person('member')
    await o.grant(A, await o.group('HR admins', [hrAdmin.userId]), 'admin')
    await o.grant(A, await o.group('HR', [hrMember.userId]), 'member')
    const ask = { assigneeUserIds: [], assigneeGroupIds: [] } as never
    const run = { tenantId: o.tenantId, requestedByUserId: null }
    expect((await recipientsFor(db, { ...run, domain: A }, 'admin', ask, kitRoles)).sort()).toEqual(
      [owner.userId, hrAdmin.userId].sort()
    )
    expect(await recipientsFor(db, { ...run, domain: B }, 'admin', ask, kitRoles)).toEqual([
      owner.userId,
    ])
    expect(await recipientsFor(db, { ...run, domain: 'core' }, 'admin', ask, kitRoles)).toEqual([
      owner.userId,
    ])
  })
})

describe('/api/domain-grants settings', () => {
  it('lets an admin restrict, open, turn off and on a unit, and lists each unit’s state', async () => {
    const o = await org()
    const admin = await o.person('admin')
    const member = await o.person('member')
    const patch = (body: unknown, who = admin) =>
      request(
        `/api/domain-grants/${A}`,
        { method: 'PATCH', headers: who.cookie },
        { env, json: body }
      )

    const listed = await json<{ settings: { domain: string }[] }>(
      await request('/api/domain-grants', { headers: admin.cookie }, { env })
    )
    expect(listed.settings).toEqual(
      expect.arrayContaining([
        { domain: A, access: 'tenant', defaultAccess: 'tenant', enabled: true },
        { domain: B, access: 'tenant', defaultAccess: 'tenant', enabled: true },
      ])
    )
    const restricted = await patch({ access: 'groups' })
    expect(restricted.status).toBe(200)
    expect(await json(restricted)).toEqual({
      domain: A,
      access: 'groups',
      defaultAccess: 'tenant',
      enabled: true,
    })
    expect((await get('/a/ping', member.cookie)).status).toBe(404)
    const switchOf = () => stubs(env).kv.get(`public-site-switch:${A}`)
    const before = await switchOf()
    expect(await json(await patch({ enabled: false }))).toMatchObject({
      access: 'groups',
      enabled: false,
    })
    // The switch moved: the kit's public-site cache for A is passed over from now on.
    const afterOff = await switchOf()
    expect(afterOff).not.toBeNull()
    expect(afterOff).not.toBe(before)
    expect((await get('/a/ping', admin.cookie)).status).toBe(404)
    expect(await json(await patch({ access: 'tenant', enabled: true }))).toMatchObject({
      access: 'tenant',
      enabled: true,
    })
    expect((await get('/a/ping', member.cookie)).status).toBe(200)
    expect(await switchOf()).not.toBe(afterOff)
    // The unit heard each time its switch moved here, and only then (not the mode-only change).
    expect(toggled.filter(t => t.tenantId === o.tenantId)).toEqual([
      { tenantId: o.tenantId, enabled: false },
      { tenantId: o.tenantId, enabled: true },
    ])
    await patch({ enabled: true })
    expect(toggled.filter(t => t.tenantId === o.tenantId)).toHaveLength(2)
  })

  it('refuses a member, an unknown unit, an empty change, and never reaches another organisation', async () => {
    const o = await org()
    const other = await org()
    const admin = await o.person('admin')
    const member = await o.person('member')
    const otherMember = await other.person('member')
    const patch = (domain: string, body: unknown, who = admin) =>
      request(
        `/api/domain-grants/${domain}`,
        { method: 'PATCH', headers: who.cookie },
        { env, json: body }
      )
    expect((await patch(A, { enabled: false }, member)).status).toBe(403)
    expect((await patch('no-such-unit', { enabled: false })).status).toBe(404)
    expect((await patch(A, {})).status).toBe(400)
    expect((await patch(A, { access: 'everyone' })).status).toBe(400)

    expect((await patch(A, { enabled: false })).status).toBe(200)
    expect((await get('/a/ping', otherMember.cookie)).status).toBe(200)
    // By the query's own tenant filter too: row-level security off is a mode an app may run.
    const theirs = await json<{ settings: { domain: string; enabled: boolean }[] }>(
      await request(
        '/api/domain-grants',
        { headers: (await other.person('admin')).cookie },
        { env: createTestEnv({ TENANT_SCOPE_MODE: 'off' }) }
      )
    )
    expect(theirs.settings.find(s => s.domain === A)).toMatchObject({ enabled: true })
  })
})

describe('runUnitToggledHooks', () => {
  it('invalidates the kit’s public-site cache for a unit that declares one, then runs its hook, swallowing a failure', async () => {
    const o = await org()
    const kvEnv = createTestEnv()
    const kvPlatform = testPlatform(kvEnv)
    const heard: boolean[] = []
    const site = {
      id: 'toggle-site',
      kind: 'plugin',
      shared: { id: 'toggle-site' },
      publicSites: { cache: { generation: async () => 'g', ttlSeconds: 60 } },
      hooks: {
        onUnitToggled: async (_db: unknown, _tenantId: string, enabled: boolean) => {
          heard.push(enabled)
          throw new Error('purge failed')
        },
      },
    } as unknown as ServerUnit
    const plain = {
      id: 'toggle-plain',
      kind: 'plugin',
      shared: { id: 'toggle-plain' },
    } as unknown as ServerUnit
    const units = [site, plain]
    const warn = vi.fn()

    expect(await readPublicSiteSwitch(kvPlatform.publicSiteSwitches, 'toggle-site')).toBeNull()
    await runUnitToggledHooks(
      db,
      { tenantId: o.tenantId, unitId: 'toggle-site', enabled: false },
      units,
      kvPlatform,
      kvEnv,
      { warn }
    )
    const first = await readPublicSiteSwitch(kvPlatform.publicSiteSwitches, 'toggle-site')
    expect(first).not.toBeNull()
    expect(heard).toEqual([false])
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ unit: 'toggle-site', enabled: false }),
      'domain switch: onUnitToggled hook failed'
    )

    await runUnitToggledHooks(
      db,
      { tenantId: o.tenantId, unitId: 'toggle-site', enabled: true },
      units,
      kvPlatform,
      kvEnv,
      { warn }
    )
    expect(await readPublicSiteSwitch(kvPlatform.publicSiteSwitches, 'toggle-site')).not.toBe(first)
    expect(heard).toEqual([false, true])

    // A unit with no public-site cache writes nothing; an unknown unit is a no-op.
    await runUnitToggledHooks(
      db,
      { tenantId: o.tenantId, unitId: 'toggle-plain', enabled: false },
      units,
      kvPlatform,
      kvEnv,
      { warn }
    )
    expect(await readPublicSiteSwitch(kvPlatform.publicSiteSwitches, 'toggle-plain')).toBeNull()
    await expect(
      runUnitToggledHooks(
        db,
        { tenantId: o.tenantId, unitId: 'nobody', enabled: false },
        units,
        kvPlatform,
        kvEnv,
        { warn }
      )
    ).resolves.toBeUndefined()
  })
})
