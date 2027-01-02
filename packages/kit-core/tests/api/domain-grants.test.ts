/**
 * Domain grants: "group X holds role R in unit D". What this file pins, in the order it matters:
 *
 * - with no grant rows nothing changes: the ability, `ctx.isAdmin`, `ctx.unitRole`;
 * - a grant raises ONLY the granted unit's own subjects, and only for that group's members — core
 *   subjects and `ctx.isAdmin` keep the tenant role;
 * - inside a call from one unit into another's public function, the CALLEE's subjects answer on the
 *   callee's grant (`ctx.can` already holds every unit's rules for this person);
 * - every credential reads them: the cookie session, an API key, an agent run's requester, a tool;
 * - the admin API is admin+ and tenant-bound.
 *
 * The units are fixtures (`withServerPlugins`), not the example domains an app may delete.
 */

import { loadConfig } from '@kit-app/config'
import { domainGrants, groupMembers, groups, groupTypes } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { pluginTools } from '@rocketflare/kit-ai/knowledge/tools'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { toolCtx } from '@rocketflare/kit-sdk/ai'
import { type RequestCtx, requestCtx } from '@rocketflare/kit-sdk/http'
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
  testContractsMiddleware,
  testDatabaseMiddleware,
  testHost,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { authMiddleware, unitMiddleware } from '../../src/http/middleware/auth'
import { configMiddleware } from '../../src/http/middleware/config'
import { seesAllRows } from '../../src/http/middleware/internal/permissions'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import type { AppEnv } from '../../src/http/types'
import { abilityFromPackedRules, buildAbility, packRules } from '../../src/permissions/internal'
import { authRequester, runRequester } from '../../src/permissions/internal/member-ability'

const A = 'grants-fixture-a'
const B = 'grants-fixture-b'
const A_SUBJECT = 'GrantsFixtureA'
const B_SUBJECT = 'GrantsFixtureB'
type Can = (action: string, subject: string) => void

/** Admins manage the unit's subject; members only read it — the shape an HR or payroll unit has. */
function fixtureUnit(id: string, subject: string, dependsOn: string[] = []) {
  return {
    shared: { id, label: id },
    ...(dependsOn.length && { dependsOn }),
    grants: {
      owner: (can: Can) => can('manage', subject),
      admin: (can: Can) => can('manage', subject),
      support: (can: Can) => can('read', subject),
      member: (can: Can) => can('read', subject),
    },
    tools: (raw: unknown) => {
      const ctx = toolCtx(raw as never)
      seenTools.set(id, { unitRole: ctx.unitRole, isUnitAdmin: ctx.isUnitAdmin })
      return []
    },
  }
}
const seenTools = new Map<string, { unitRole: string | null; isUnitAdmin: boolean }>()

withServerPlugins([
  fixtureUnit(A, A_SUBJECT),
  fixtureUnit(B, B_SUBJECT, [A]),
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const env = createTestEnv()
/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({ TENANT_SCOPE_MODE: 'off' })
const cfg = loadConfig(env)

/**
 * The real middleware chain a unit mount gets (config → database → auth → the unit stamp) over a
 * probe route that reports what `requestCtx` hands a unit's handler. `/b/hr-call` stands for B's
 * handler calling A's public function with its own ctx: A's rule is `ctx.can` on A's subject.
 */
const probe = new Hono<AppEnv>()
probe.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware
)
probe.use('*', testUnitsMiddleware, testContractsMiddleware)
probe.use('/core/*', authMiddleware)
probe.use('/a/*', authMiddleware, unitMiddleware(A))
probe.use('/b/*', authMiddleware, unitMiddleware(B))
const report = (ctx: RequestCtx) => ({
  role: ctx.role,
  isAdmin: ctx.isAdmin,
  unitRole: ctx.unitRole,
  isUnitAdmin: ctx.isUnitAdmin,
  manageA: ctx.can('manage', A_SUBJECT as never),
  manageB: ctx.can('manage', B_SUBJECT as never),
  manageGroup: ctx.can('manage', 'Group'),
  detached: { unitRole: ctx.detached().unitRole, isUnitAdmin: ctx.detached().isUnitAdmin },
})
for (const path of ['/core/ctx', '/a/ctx', '/b/ctx']) {
  probe.get(path, c => c.json(report(requestCtx(c))))
}
/** "A's public function": refuses a caller who may not manage A's subject — checked on A's rule. */
function aPublicApprove(ctx: { can: RequestCtx['can'] }): 'approved' {
  if (!ctx.can('manage', A_SUBJECT as never)) throw new Error('forbidden by A')
  return 'approved'
}
probe.get('/b/a-call', c => {
  const ctx: RequestCtx = requestCtx(c)
  try {
    return c.json({ result: aPublicApprove(ctx), isUnitAdmin: ctx.isUnitAdmin })
  } catch {
    return c.json({ result: 'refused', isUnitAdmin: ctx.isUnitAdmin })
  }
})

type Report = ReturnType<typeof report>
const probeAs = async (path: string, headers: Record<string, string>) => {
  const res = await request(path, { headers }, { app: probe, env })
  expect(res.status).toBe(200)
  return json<Report>(res)
}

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
  return { tenantId, person, group }
}

const grant = (tenantId: string, domain: string, groupId: string, role: 'admin' | 'member') =>
  db.insert(domainGrants).values({ tenantId, domain, groupId, role })

describe('with no grants', () => {
  it('builds exactly the ability it built before, for every role', () => {
    for (const role of ['owner', 'admin', 'support', 'member'] as const) {
      const before = packRules(
        buildAbility({ role, isGlobalAdmin: false, features: [] }, kit.units)
      )
      const after = packRules(
        buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units)
      )
      expect(after).toEqual(before)
    }
  })

  it('answers the tenant role for the unit role, inside a unit and out', async () => {
    const o = await org()
    const member = await o.person('member')
    const admin = await o.person('admin')
    await o.group('Finance', [member.userId, admin.userId])
    for (const path of ['/core/ctx', '/a/ctx']) {
      expect(await probeAs(path, member.cookie)).toMatchObject({
        role: 'member',
        isAdmin: false,
        unitRole: 'member',
        isUnitAdmin: false,
        manageA: false,
      })
      expect(await probeAs(path, admin.cookie)).toMatchObject({
        isAdmin: true,
        unitRole: 'admin',
        isUnitAdmin: true,
        manageA: true,
      })
    }
  })
})

describe('a grant', () => {
  it("raises its group's members in that unit only — never the tenant role or a core subject", async () => {
    const o = await org()
    const hr = await o.person('member')
    const other = await o.person('member')
    const hrGroup = await o.group('HR', [hr.userId])
    await grant(o.tenantId, A, hrGroup, 'admin')

    const inA = await probeAs('/a/ctx', hr.cookie)
    expect(inA).toMatchObject({
      role: 'member',
      isAdmin: false, // the tenant meaning, unchanged by the grant
      unitRole: 'admin',
      isUnitAdmin: true,
      manageA: true,
      manageB: false,
      manageGroup: false,
      detached: { unitRole: 'admin', isUnitAdmin: true },
    })
    expect(await probeAs('/core/ctx', hr.cookie)).toMatchObject({
      unitRole: 'member',
      isUnitAdmin: false,
      manageA: true, // the ability holds A's rules wherever it is asked
    })
    expect(await probeAs('/b/ctx', hr.cookie)).toMatchObject({
      unitRole: 'member',
      isUnitAdmin: false,
    })
    // A member of no granted group is untouched.
    expect(await probeAs('/a/ctx', other.cookie)).toMatchObject({
      unitRole: 'member',
      manageA: false,
    })
    // A core admin route stays closed to the grantee.
    expect((await request('/api/groups', { headers: hr.cookie }, { env })).status).toBe(403)
  })

  it('reaches the UI through the packed session permissions', async () => {
    const o = await org()
    const hr = await o.person('member')
    await grant(o.tenantId, A, await o.group('HR', [hr.userId]), 'admin')
    const session = await json<{ permissions: unknown }>(
      await request('/auth/session', { headers: hr.cookie }, { env })
    )
    const ability = abilityFromPackedRules(session.permissions as never)
    expect(ability.can('manage', A_SUBJECT as never)).toBe(true)
    expect(ability.can('manage', B_SUBJECT as never)).toBe(false)
    expect(ability.can('manage', 'Group')).toBe(false)
  })

  it('takes the best grant across groups, and never lowers a role', async () => {
    const o = await org()
    const member = await o.person('member')
    const admin = await o.person('admin')
    await grant(o.tenantId, A, await o.group('Readers', [member.userId, admin.userId]), 'member')
    await grant(o.tenantId, A, await o.group('Leads', [member.userId]), 'admin')
    expect(await probeAs('/a/ctx', member.cookie)).toMatchObject({ unitRole: 'admin' })
    expect(await probeAs('/a/ctx', admin.cookie)).toMatchObject({
      unitRole: 'admin',
      manageA: true,
    })
  })

  it("is read for an API key, from its creator's groups, on every request", async () => {
    const o = await org()
    const hr = await o.person('member')
    const hrGroup = await o.group('HR', [hr.userId])
    const { key } = await createTestApiKey(db, o.tenantId, hr.userId, { scopes: ['*'] })
    expect(await probeAs('/a/ctx', bearerHeader(key))).toMatchObject({ isUnitAdmin: false })
    await grant(o.tenantId, A, hrGroup, 'admin')
    expect(await probeAs('/a/ctx', bearerHeader(key))).toMatchObject({
      isAdmin: false,
      isUnitAdmin: true,
      manageA: true,
    })
  })

  it("is read for an agent run's requester and reaches each unit's tools as that unit's role", async () => {
    const o = await org()
    const hr = await o.person('member')
    await grant(o.tenantId, A, await o.group('HR', [hr.userId]), 'admin')
    const run = await runRequester(db, cfg, testHost, o.tenantId, hr.userId)
    expect(run.can('manage', A_SUBJECT as never)).toBe(true)
    expect(run.can('manage', B_SUBJECT as never)).toBe(false)
    expect(run.requester?.isAdmin).toBe(false)

    const base = {
      db,
      cfg,
      env,
      platform: testPlatform(env),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: PUBLIC_ACTOR,
      scope: run.scope,
      can: run.can,
      requester: run.requester,
    }
    for (const unit of [A, B]) {
      await pluginTools({ id: unit, tools: fixtureTools(unit) } as never, base as never)
    }
    expect(seenTools.get(A)).toEqual({ unitRole: 'admin', isUnitAdmin: true })
    expect(seenTools.get(B)).toEqual({ unitRole: 'member', isUnitAdmin: false })
  })
})

/** The fixture unit's own builder, as `buildAgentTools` would reach it. */
function fixtureTools(unit: string) {
  return fixtureUnit(unit, unit === A ? A_SUBJECT : B_SUBJECT).tools
}

describe('a call from one unit into another', () => {
  it("answers the callee's subjects on the callee's grant, whatever the caller's grant is", async () => {
    const o = await org()
    const aAdmin = await o.person('member')
    const bAdmin = await o.person('member')
    await grant(o.tenantId, A, await o.group('A admins', [aAdmin.userId]), 'admin')
    await grant(o.tenantId, B, await o.group('B admins', [bAdmin.userId]), 'admin')

    // Admin of A, member of B, calling from B's route into A's public function: A's rule passes.
    expect(
      await json(await request('/b/a-call', { headers: aAdmin.cookie }, { app: probe, env }))
    ).toEqual({ result: 'approved', isUnitAdmin: false })
    // Admin of B never gains A's powers through B's own route.
    expect(
      await json(await request('/b/a-call', { headers: bAdmin.cookie }, { app: probe, env }))
    ).toEqual({ result: 'refused', isUnitAdmin: true })
  })
})

describe('seesAllRows', () => {
  it('keeps the tenant answer without a unit, and reads the grant with one', () => {
    const member = {
      isGlobalAdmin: false,
      tenantUser: { role: 'member' as const },
      domainRoles: { [A]: 'admin' as const },
    }
    expect(seesAllRows(member)).toBe(false)
    expect(seesAllRows(member, A)).toBe(true)
    expect(seesAllRows(member, B)).toBe(false)
    expect(seesAllRows(member, 'core')).toBe(false)
  })

  it('carries the roles on the chat and MCP requester', async () => {
    const o = await org()
    const hr = await o.person('member')
    await grant(o.tenantId, A, await o.group('HR', [hr.userId]), 'admin')
    const requester = authRequester(
      {
        user: { id: hr.userId },
        tenantUser: { role: 'member' },
        isGlobalAdmin: false,
        groups: [],
        domainRoles: { [A]: 'admin' },
      } as never,
      testHost.units
    )
    expect(requester).toMatchObject({ isAdmin: false, domainRoles: { [A]: 'admin' } })
  })
})

describe('/api/domain-grants', () => {
  it('lets an admin set, change, list and remove a grant, and tells them what each unit reads', async () => {
    const o = await org()
    const owner = await o.person('owner')
    const groupId = await o.group('HR', [])
    const path = `/api/domain-grants/${A}/${groupId}`

    const put = (role: string) =>
      request(path, { method: 'PUT', headers: owner.cookie }, { env, json: { role } })
    expect((await put('member')).status).toBe(200)
    const changed = await put('admin')
    expect(changed.status).toBe(200)
    expect(await json(changed)).toMatchObject({
      domain: A,
      groupId,
      groupName: 'HR',
      role: 'admin',
    })

    const list = await json<{ units: { id: string; dependsOn: string[] }[]; items: unknown[] }>(
      await request('/api/domain-grants', { headers: owner.cookie }, { env })
    )
    expect(list.items).toEqual([expect.objectContaining({ domain: A, groupId, role: 'admin' })])
    expect(list.units).toEqual(
      expect.arrayContaining([
        { id: A, kind: 'plugin', dependsOn: [] },
        { id: B, kind: 'plugin', dependsOn: [A] },
      ])
    )

    expect((await request(path, { method: 'DELETE', headers: owner.cookie }, { env })).status).toBe(
      204
    )
    const again = await request(path, { method: 'DELETE', headers: owner.cookie }, { env })
    expect(again.status).toBe(404)
    expect(await json(again)).toMatchObject({ code: 'domain_grant_not_found' })
  })

  it('refuses a member, an unknown unit, a bad role and another organisation’s group', async () => {
    const o = await org()
    const owner = await o.person('owner')
    const member = await o.person('member')
    const groupId = await o.group('HR', [member.userId])
    const elsewhere = await org()
    const foreignGroup = await elsewhere.group('Theirs', [])
    const put = (domain: string, gid: string, role: string, headers = owner.cookie) =>
      request(
        `/api/domain-grants/${domain}/${gid}`,
        { method: 'PUT', headers },
        { env: queryFilterOnly, json: { role } }
      )

    // A member is refused on every route, and so is one their group's grant makes the unit's admin.
    const refusedOnEvery = async () => {
      const unit = `/api/domain-grants/${A}`
      const headers = member.cookie
      for (const [method, path, body] of [
        ['GET', '/api/domain-grants'],
        ['PATCH', unit, { access: 'groups' }],
        ['PUT', `${unit}/${groupId}`, { role: 'admin' }],
        ['DELETE', `${unit}/${groupId}`],
      ] as const) {
        const res = await request(path, { method, headers }, { env, ...(body && { json: body }) })
        expect(res.status, `${method} ${path}`).toBe(403)
      }
    }
    await refusedOnEvery()
    await grant(o.tenantId, A, groupId, 'admin')
    expect(await probeAs('/a/ctx', member.cookie)).toMatchObject({ isUnitAdmin: true })
    await refusedOnEvery()

    const unknown = await put('no-such-unit', groupId, 'admin')
    expect(unknown.status).toBe(404)
    expect(await json(unknown)).toMatchObject({ code: 'unknown_domain' })
    expect((await put(A, groupId, 'owner')).status).toBe(400)
    const foreign = await put(A, foreignGroup, 'admin')
    expect(foreign.status).toBe(400)
    expect(await json(foreign)).toMatchObject({ code: 'unknown_group' })
  })

  it("never shows or removes another organisation's grants", async () => {
    const a = await org()
    const b = await org()
    const aGroup = await a.group('HR', [])
    await grant(a.tenantId, A, aGroup, 'admin')
    const bOwner = await b.person('owner')
    const list = await json<{ items: unknown[] }>(
      await request('/api/domain-grants', { headers: bOwner.cookie }, { env: queryFilterOnly })
    )
    expect(list.items).toEqual([])
    const removed = await request(
      `/api/domain-grants/${A}/${aGroup}`,
      { method: 'DELETE', headers: bOwner.cookie },
      { env: queryFilterOnly }
    )
    expect(removed.status).toBe(404)
  })

  it("goes with the group: deleting a group drops its grants, and its members' raised role", async () => {
    const o = await org()
    const owner = await o.person('owner')
    const hr = await o.person('member')
    const groupId = await o.group('HR', [hr.userId])
    await grant(o.tenantId, A, groupId, 'admin')
    expect(await probeAs('/a/ctx', hr.cookie)).toMatchObject({ isUnitAdmin: true })
    const deleted = await request(
      `/api/groups/${groupId}`,
      { method: 'DELETE', headers: owner.cookie },
      { env }
    )
    expect(deleted.status).toBe(204)
    expect(await probeAs('/a/ctx', hr.cookie)).toMatchObject({ isUnitAdmin: false, manageA: false })
  })
})
