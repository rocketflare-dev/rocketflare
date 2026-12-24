/**
 * An EXTERNAL role (`AddedRole.external`): an outside person with a real membership, whose own
 * surface is elsewhere. The "app" is the real Hono app over the real unit list with kit-core's
 * unit rebuilt from a matrix that adds `fixturePartner`. Every case runs as a deployment for many
 * organisations with row-level security enforced, and as one for a single organisation without it.
 *
 * - The fence: on this host only the session plumbing answers it. Members, invitations, chat,
 *   documents, agents, `/mcp`, `/oauth/authorize`, `/auth/cli` and `/ws` refuse it with
 *   `role_confined`, over a cookie, an API key and an MCP token, and no key or grant is minted.
 * - A group's domain grant neither raises it nor opens a unit for it.
 * - The roster: only a holder of `read ExternalMember` lists, counts, changes or removes one; no
 *   picker (`kind=staff`), group, role change or SCIM listing takes one for staff.
 *
 * What the declaration refuses is `tests/config/added-role-refusals.test.ts`.
 */

import { createApp } from '@kit-app/api/index'
import { AGENTS } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import {
  apiKeys,
  domainGrants,
  domainSettings,
  groupMembers,
  groups,
  groupTypes,
  mcpGrants,
  tenantUsers,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { recipientsFor } from '@rocketflare/kit-agents/interrupts/internal/hitl'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { Member } from '@rocketflare/kit-contracts/org/tenants'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { isExternalRole } from '@rocketflare/kit-sdk/auth'
import { provisionFor } from '@rocketflare/kit-sdk/identity'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { connectMcp, enableMcp } from '@rocketflare/kit-testkit/fixtures/mcp'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import {
  authorizePath,
  freshIp,
  requestIdFrom,
  seedOAuthClient,
  validAuthorize,
} from '@rocketflare/kit-testkit/internal/oauth'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createRouter } from '../../src/http/router'
import { openDomainsFor } from '../../src/org/internal/domain-settings'
import { getSingleTenant } from '../../src/org/internal/tenant-creation'
import { changeMemberRole } from '../../src/org/members'
import {
  abilityFromPackedRules,
  buildAbility,
  checkMatrix,
  kitRoles,
  withAppRoles,
} from '../../src/permissions/internal'
import { resolveDomainRoles } from '../../src/permissions/internal/domains'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()
const PARTNER = 'fixturePartner' as never
const UNIT = 'external-fixture'
const UPGRADE = { Upgrade: 'websocket', Connection: 'Upgrade' }

const APP_ROLES = buildRoleContracts({
  fixturePartner: { label: 'Partner', rank: 50, like: 'member', external: true },
})
const router = createRouter()
router.get('/', c => c.json({ ok: true }))
const UNITS = [
  ...kit.units.map(u =>
    u.id === KIT_UNIT_IDS.core
      ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, APP_ROLES)))
      : u
  ),
  // A unit that grants its members something, and an outside person nothing.
  {
    id: UNIT,
    kind: 'plugin',
    shared: { id: UNIT, label: UNIT },
    mounts: [[`/api/${UNIT}`, router]],
  } as unknown as CoreUnit,
]
const app = createApp(UNITS as never) as never

describe.each([
  { TENANCY_MODE: 'multi', TENANT_SCOPE_MODE: 'enforce' },
  { TENANCY_MODE: 'single', TENANT_SCOPE_MODE: 'off' },
] as const)('$TENANCY_MODE, row-level security $TENANT_SCOPE_MODE', mode => {
  const env = createTestEnv({ ...mode, FEATURES_ENABLED: 'mcp' } as never)
  const call = (path: string, init: RequestInit = {}, options: { json?: unknown } = {}) =>
    request(path, init, { app, env, ...options })

  async function person(tenantId: string, role: string) {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role as never)
    const token = await createTestSession(db, user.id, tenantId)
    return { id: user.id, email: user.email, token, cookie: sessionCookieHeader(token) }
  }

  async function org() {
    const tenant = await createTestTenant(db)
    return {
      tenant,
      owner: await person(tenant.id, 'owner'),
      admin: await person(tenant.id, 'admin'),
      member: await person(tenant.id, 'member'),
      partner: await person(tenant.id, PARTNER),
    }
  }

  const refused = async (res: Response, what: string) => {
    expect(res.status, what).toBe(403)
    expect(await json(res), what).toMatchObject({ code: ERROR_CODES.roleConfined })
  }

  const DOORS: [string, string][] = [
    ['GET', '/api/members'],
    ['GET', '/api/invitations'],
    ['POST', '/api/invitations'],
    ['GET', '/api/groups'],
    ['GET', '/api/me'],
    ['GET', '/api/notifications'],
    ['GET', '/api/tenant'],
    ['GET', '/api/keys'],
    ['POST', '/api/keys'],
    ['GET', '/api/chat/conversations'],
    ['POST', '/api/chat'],
    ['GET', '/api/knowledge/documents'],
    ['GET', '/api/agents'],
    ['GET', '/api/agents/runs'],
    ['POST', `/api/agents/${Object.keys(AGENTS)[0] ?? 'none'}/runs`],
    ['GET', '/api/mcp/connections'],
    ['GET', `/api/${UNIT}`],
  ]

  describe('the fence', () => {
    it('refuses every route over a cookie and an API key, and a member reaches them', async () => {
      const o = await org()
      const { key } = await createTestApiKey(db, o.tenant.id, o.partner.id, { scopes: ['*'] })
      for (const [method, path] of DOORS) {
        const send = (headers: Record<string, string>) =>
          call(path, { method, headers }, method === 'POST' ? { json: {} } : {})
        await refused(await send(o.partner.cookie), `cookie ${method} ${path}`)
        await refused(await send(bearerHeader(key)), `key ${method} ${path}`)
        const theirs = await send(o.member.cookie)
        expect(await theirs.text(), `member ${method} ${path}`).not.toContain(
          ERROR_CODES.roleConfined
        )
      }
    })

    it('answers the session, the organisation switch and sign-out, and nothing it can do', async () => {
      const o = await org()
      const res = await call('/auth/session', { headers: o.partner.cookie })
      expect(res.status).toBe(200)
      const session = await json<SessionResponse>(res)
      expect(session.tenant).toMatchObject({ id: o.tenant.id, role: PARTNER })
      const ability = abilityFromPackedRules(session.permissions as never)
      expect(ability.can('read', 'Tenant')).toBe(true)
      for (const subject of ['TenantMember', 'ExternalMember', 'Document', 'Notification']) {
        expect(ability.can('read', subject as never), subject).toBe(false)
      }
      const picked = await call(
        '/auth/select-tenant',
        { method: 'POST', headers: o.partner.cookie },
        { json: { tenantId: o.tenant.id } }
      )
      // One organisation has none to switch to: the switch is not there, for anybody.
      expect(picked.status).toBe(mode.TENANCY_MODE === 'single' ? 404 : 200)
      const out = await call('/auth/logout', { method: 'POST', headers: o.partner.cookie })
      expect(out.status).toBe(204)
      expect((await call('/api/me', { headers: o.partner.cookie })).status).toBe(401)
    })

    it('refuses an MCP token it was granted while staff', async () => {
      const o = await org()
      await enableMcp(db as never, o.tenant.id, o.owner.id, { connectPolicy: 'everyone' })
      const list = async (userId: string) => {
        const { path, accessToken } = await connectMcp(db as never, env, {
          tenantId: o.tenant.id,
          userId,
        })
        const headers = {
          ...bearerHeader(accessToken),
          Accept: 'application/json, text/event-stream',
        }
        const body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        return call(path, { method: 'POST', headers }, { json: body })
      }
      expect((await list(o.member.id)).status).toBe(200)
      const res = await list(o.partner.id)
      expect(res.status).toBe(403)
      expect(await res.text()).toContain(ERROR_CODES.roleConfined)
    })

    it('starts no OAuth connection, from its own organisation or another it is staff in', async () => {
      const o = await org()
      await enableMcp(db as never, o.tenant.id, o.owner.id, { connectPolicy: 'everyone' })
      await seedOAuthClient(db as never)
      const start = (cookie: Record<string, string>) =>
        call(authorizePath(validAuthorize(env)), {
          headers: { ...cookie, 'cf-connecting-ip': freshIp() },
        })
      await refused(await start(o.partner.cookie), 'authorize')

      // Signed in to another organisation as its member: this one is not among those offered.
      const elsewhere = await createTestTenant(db)
      await linkUserToTenant(db, o.partner.id, elsewhere.id, 'member')
      const cookie = sessionCookieHeader(await createTestSession(db, o.partner.id, elsewhere.id))
      const sent = await start(cookie)
      expect(sent.status).toBe(302)
      const id = requestIdFrom(sent.headers.get('location'))
      const details = await call(`/oauth/consent/${id}`, { headers: cookie })
      expect(details.status).toBe(200)
      const { organisations } = await json<{ organisations: { id: string }[] }>(details)
      expect(organisations.map(t => t.id)).not.toContain(o.tenant.id)
      const consent = await call(
        '/oauth/consent',
        { method: 'POST', headers: cookie },
        { json: { request: id, decision: 'approve', tenantId: o.tenant.id, scopes: ['mcp:read'] } }
      )
      expect(consent.status).toBeGreaterThanOrEqual(400)
      expect(
        await db.query.mcpGrants.findMany({ where: eq(mcpGrants.userId, o.partner.id) })
      ).toEqual([])
    })

    it('mints no key through the CLI sign-in', async () => {
      const o = await org()
      const uri = 'http://localhost:4242/callback'
      const page = `/auth/cli?redirect_uri=${encodeURIComponent(uri)}`
      const confirm = (headers: Record<string, string>) =>
        call('/auth/cli/confirm', { method: 'POST', headers }, { json: { redirectUri: uri } })
      const keysOf = (userId: string) =>
        db.query.apiKeys.findMany({ where: eq(apiKeys.createdByUserId, userId) })
      await refused(await call(page, { headers: o.partner.cookie }), 'GET /auth/cli')
      await refused(await confirm(o.partner.cookie), 'POST /auth/cli/confirm')
      expect(await keysOf(o.partner.id)).toEqual([])
      expect((await confirm(o.member.cookie)).status).toBe(200)
      expect(await keysOf(o.member.id)).toHaveLength(1)
    })

    it('is refused the socket, from its own organisation or another', async () => {
      const o = await org()
      const socket = (headers: Record<string, string>, tenantId = o.tenant.id) =>
        call(`/ws?tenantId=${tenantId}`, { headers: { ...headers, ...UPGRADE } })
      await refused(await socket(o.partner.cookie), 'its own')
      const elsewhere = await createTestTenant(db)
      await linkUserToTenant(db, o.partner.id, elsewhere.id, 'member')
      const cookie = sessionCookieHeader(await createTestSession(db, o.partner.id, elsewhere.id))
      await refused(await socket(cookie), 'from another')
      expect((await socket(cookie, elsewhere.id)).status).not.toBe(403)
    })
  })

  describe('a group in which it was left', () => {
    it("raises it on no unit and opens none, whatever the group's grant", async () => {
      const o = await org()
      const [type] = await db
        .insert(groupTypes)
        .values({ tenantId: o.tenant.id, name: `Type ${uniqueId()}` })
        .returning()
      const [group] = await db
        .insert(groups)
        .values({ tenantId: o.tenant.id, groupTypeId: type?.id as string, name: 'Sales' })
        .returning()
      const groupId = group?.id as string
      for (const userId of [o.partner.id, o.member.id]) {
        await db.insert(groupMembers).values({ tenantId: o.tenant.id, groupId, userId })
      }
      await db
        .insert(domainSettings)
        .values({ tenantId: o.tenant.id, domain: UNIT, enabled: true, access: 'groups' })
      await db
        .insert(domainGrants)
        .values({ tenantId: o.tenant.id, domain: UNIT, groupId, role: 'admin' })
      const domains = async (cookie: Record<string, string>) =>
        (await json<SessionResponse>(await call('/auth/session', { headers: cookie }))).domains
      expect(await domains(o.member.cookie)).toContain(UNIT)
      expect(await domains(o.partner.cookie)).not.toContain(UNIT)
      await refused(await call(`/api/${UNIT}`, { headers: o.partner.cookie }), 'the unit')
      // Nor is it asked anything: as an admin of the unit through the group, or as an assignee.
      const run = { tenantId: o.tenant.id, requestedByUserId: null, domain: UNIT }
      const matrix = checkMatrix(withAppRoles(kitRoles, APP_ROLES))
      const asked = (assigneeUserIds: string[], assigneeGroupIds: string[] = []) => {
        const ask = { tenantId: o.tenant.id, assigneeUserIds, assigneeGroupIds } as never
        return recipientsFor(db as never, run, 'admin', ask, matrix)
      }
      const admins = [o.owner.id, o.admin.id]
      expect((await asked([])).sort()).toEqual([...admins, o.member.id].sort())
      expect(await asked([], [groupId])).toEqual([o.member.id])
      expect(await asked([o.partner.id])).not.toContain(o.partner.id)
      const grants = [{ domain: UNIT, role: 'admin' }]
      const open = (tenantRole: string) =>
        openDomainsFor(UNITS, { tenantRole, bypass: false, grants, settings: [] } as never).granted
      expect(open('member')).toEqual([UNIT])
      expect(open(PARTNER)).toEqual([])
      expect(resolveDomainRoles('member', grants as never, APP_ROLES)).toEqual({ [UNIT]: 'admin' })
      expect(resolveDomainRoles(PARTNER, grants as never, APP_ROLES)).toEqual({})
    })
  })

  describe('the roster', () => {
    const roster = async (cookie: Record<string, string>, query = 'pageSize=100') => {
      const res = await call(`/api/members?${query}`, { headers: cookie })
      expect(res.status).toBe(200)
      const body = await json<{ items: Member[]; pagination: { total: number } }>(res)
      return { ids: body.items.map(m => m.userId), total: body.pagination.total }
    }

    it('lists and counts them for owner and admin alone, and for nobody who asks for staff', async () => {
      const o = await org()
      const support = await person(o.tenant.id, 'support')
      const staff = [o.owner.id, o.admin.id, o.member.id, support.id]
      for (const who of [o.owner, o.admin]) {
        const all = await roster(who.cookie)
        expect(all.ids).toEqual(expect.arrayContaining([...staff, o.partner.id]))
        expect(all.total).toBe(5)
        const picker = await roster(who.cookie, 'pageSize=100&kind=staff')
        expect(picker).toEqual({ ids: expect.not.arrayContaining([o.partner.id]), total: 4 })
      }
      for (const who of [o.member, support]) {
        expect(await roster(who.cookie)).toEqual({
          ids: expect.not.arrayContaining([o.partner.id]),
          total: 4,
        })
        // Paging past the end finds nobody the first page left out.
        expect((await roster(who.cookie, 'page=5&pageSize=1')).ids).toEqual([])
      }
      expect((await call('/api/members?kind=external', { headers: o.owner.cookie })).status).toBe(
        400
      )
    })

    it('hides one from an acting role that cannot read them: 404, as for a stranger', async () => {
      const o = await org()
      const support = await person(o.tenant.id, 'support')
      const target = `/api/members/${o.partner.id}`
      const change = (who: { cookie: Record<string, string> }, role: string) =>
        call(target, { method: 'PATCH', headers: who.cookie }, { json: { role } })
      expect((await change(support, 'member')).status).toBe(404)
      expect((await call(target, { method: 'DELETE', headers: support.cookie })).status).toBe(404)
      // An admin may end the membership.
      expect((await call(target, { method: 'DELETE', headers: o.admin.cookie })).status).toBe(204)
    })

    it('makes nobody external by a role change, at the route or in the service', async () => {
      const o = await org()
      const res = await call(
        `/api/members/${o.member.id}`,
        { method: 'PATCH', headers: o.owner.cookie },
        { json: { role: PARTNER } }
      )
      expect(res.status).toBe(400)
      const matrix = checkMatrix(withAppRoles(kitRoles, APP_ROLES))
      const ability = buildAbility({ role: 'owner', isGlobalAdmin: false, features: [] }, [
        createKitCoreUnit(matrix),
      ])
      await expect(
        changeMemberRole(db, {
          tenantId: o.tenant.id,
          targetUserId: o.member.id,
          role: PARTNER,
          actor: { user: { id: o.owner.id }, tenantUser: { role: 'owner' }, ability } as never,
        } as never)
      ).rejects.toMatchObject({ statusCode: 403, code: 'external_role_locked' })
      const invited = await call(
        '/api/invitations',
        { method: 'POST', headers: o.owner.cookie },
        { json: { email: `${uniqueId()}@example.com`, role: PARTNER } }
      )
      expect(invited.status).toBe(400)
      const row = await db.query.tenantUsers.findFirst({
        where: and(eq(tenantUsers.tenantId, o.tenant.id), eq(tenantUsers.userId, o.member.id)),
      })
      expect(row?.role).toBe('member')
    })

    it('puts none in a group, from the group or from the person', async () => {
      const o = await org()
      const headers = o.owner.cookie
      const typeRes = await call(
        '/api/groups/types',
        { method: 'POST', headers },
        { json: { name: `Type ${uniqueId()}` } }
      )
      const type = await json<{ id: string }>(typeRes)
      const groupRes = await call(
        '/api/groups',
        { method: 'POST', headers },
        { json: { groupTypeId: type.id, name: `Group ${uniqueId()}` } }
      )
      const group = await json<{ id: string }>(groupRes)
      const add = (userId: string) =>
        call(
          `/api/groups/${group.id}/members`,
          { method: 'POST', headers },
          { json: { userIds: [userId] } }
        )
      const put = (userId: string) =>
        call(
          `/api/members/${userId}/groups`,
          { method: 'PUT', headers },
          { json: { groupIds: [group.id] } }
        )
      for (const write of [add, put]) {
        const res = await write(o.partner.id)
        expect(res.status).toBe(400)
        expect(await json(res)).toMatchObject({ code: 'not_a_member' })
        expect((await write(o.member.id)).status).toBeLessThan(300)
      }
      expect(
        await db.query.groupMembers.findMany({ where: eq(groupMembers.userId, o.partner.id) })
      ).toEqual([])
    })

    it('leaves them out of the directory listing a plugin reads, and tells one apart', async () => {
      const o = await org()
      // In single mode the one organisation is the oldest row, whichever test made it.
      const tenant =
        mode.TENANCY_MODE === 'single' ? ((await getSingleTenant(db)) ?? o.tenant) : o.tenant
      const partner = await person(tenant.id, PARTNER)
      const member = await person(tenant.id, 'member')
      const ctx = {
        db,
        env,
        config: loadConfig(env),
        units: UNITS,
        contracts: kit.contracts,
        platform: testPlatform(env),
        logger: { info() {}, warn() {}, error() {}, debug() {} },
      } as never
      const listed = await provisionFor(ctx, UNIT).listMembers({ tenantId: tenant.id })
      const ids = listed.map(m => m.userId)
      expect(ids).toContain(member.id)
      expect(ids).not.toContain(partner.id)
      expect(isExternalRole(ctx, PARTNER)).toBe(true)
      for (const role of ['owner', 'member', 'gone', null]) {
        expect(isExternalRole(ctx, role), String(role)).toBe(false)
      }
    })
  })
})
