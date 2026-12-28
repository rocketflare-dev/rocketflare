/**
 * A CONFINED role (`AddedRole.confinedTo`): an outside party's, shut by default. The "app" is the
 * real Hono app over the real unit list with kit-core's unit rebuilt from a matrix that adds
 * `fixtureOutsider`, confined to one unit's prefix, and two fixture units: that one, and another
 * whose route nobody shut for the role (a route added later). Through every door:
 *
 * - a cookie outside its prefixes and the session plumbing is 403 `role_confined` — the later
 *   route and a kit route alike — while a member of the same organisation is answered;
 * - its own prefix and the session paths (`CONFINED_ROLE_SESSION_PATHS`) answer;
 * - an API key and an MCP token held in the role never resolve, even on its own prefix;
 * - `/ws` is refused, both for the organisation it is confined in and when the socket asked for is
 *   that organisation's while the session is another's;
 * - an upload is started, sent and confirmed on its own prefix, and on no other path: the kit's own
 *   confirm route, the one path the session's fence leaves to the service, refuses it and deletes
 *   the bytes.
 *
 * The role's declaration checks are `tests/config/added-role-refusals.test.ts`; a group's domain
 * grant never raising it, `tests/config/domain-roles.test.ts`.
 */

import { createApp } from '@kit-app/api/index'
import { AGENTS } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { files, pendingUploads } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
import { updateMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createRouter, requestCtx } from '@rocketflare/kit-sdk/http'
import { memberCan } from '@rocketflare/kit-sdk/public'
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
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { putUpload, ticketOf } from '@rocketflare/kit-testkit/internal/uploads'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { confirmUpload, createUpload } from '../../src/files/uploads'
import { notify } from '../../src/notifications/notifications'
import { checkMatrix, kitRoles, withAppRoles } from '../../src/permissions/internal'
import { authRequester, runRequester } from '../../src/permissions/internal/member-ability'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = { ...loadConfig(env), FEATURES_ENABLED: ['mcp'] }

const OWN = '/api/confined-fixture'
const LATER = '/api/confined-fixture-later'

const APP_ROLES = buildRoleContracts({
  fixtureOutsider: { label: 'Outsider', rank: 50, like: 'member', confinedTo: [OWN] },
})

const fixtureUnit = (id: string): CoreUnit => {
  const router = createRouter()
  router.get('/', c => c.json({ unit: id }))
  // A unit's code inside the prefix acting for the person off-request: an agent run. The key is
  // the app's first agent, if it has one; the refusal comes before the agent is looked up.
  router.post('/start', async c =>
    c.json(
      await requestCtx(c).startAgentRun({
        agentKey: (Object.keys(AGENTS)[0] ?? 'no-agent') as never,
        input: { text: 'hello' },
      }),
      202
    )
  )
  // The unit's own upload path, over the kit's service: the kit's `/api/uploads` is shut to the role.
  router.post('/uploads', async c => c.json(await createUpload(c, await c.req.json()), 201))
  router.post('/uploads/:id/confirm', async c => {
    const { status, body } = await confirmUpload(c, c.req.param('id'))
    return c.json(body as object, status)
  })
  return {
    id,
    kind: 'plugin',
    shared: { id, label: id },
    mounts: [[`/api/${id}`, router]],
  } as unknown as CoreUnit
}

const UNITS = [
  ...kit.units.map(u =>
    u.id === KIT_UNIT_IDS.core
      ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, APP_ROLES)))
      : u
  ),
  fixtureUnit('confined-fixture'),
  // A route added later, with no thought of the confined role: shut to it by default.
  fixtureUnit('confined-fixture-later'),
]
const app = createApp(UNITS as never)
const call = (path: string, init: RequestInit = {}, options: { json?: unknown } = {}) =>
  request(path, init, { app: app as never, env, ...options })

async function outsider() {
  const tenant = await createTestTenant(db)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'fixtureOutsider' as never)
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  return {
    tenant,
    user,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
    memberCookie: sessionCookieHeader(await createTestSession(db, member.id, tenant.id)),
  }
}

const refused = async (res: Response, what: string) => {
  expect(res.status, what).toBe(403)
  expect(await json(res), what).toMatchObject({ code: ERROR_CODES.roleConfined })
}

describe('a confined role is shut by default', () => {
  it('is refused outside its prefixes with a cookie, on a route added later and a kit route', async () => {
    const o = await outsider()
    for (const path of [LATER, '/api/me', '/api/members']) {
      await refused(await call(path, { headers: o.cookie }), path)
    }
    // The same routes answer a member of the same organisation: the refusal is the role's.
    expect((await call(LATER, { headers: o.memberCookie })).status).toBe(200)
    expect((await call('/api/me', { headers: o.memberCookie })).status).toBe(200)
  })

  it('is answered on its own prefix and the session paths', async () => {
    const o = await outsider()
    const own = await call(OWN, { headers: o.cookie })
    expect(own.status).toBe(200)
    expect(await json(own)).toEqual({ unit: 'confined-fixture' })

    const session = await call('/auth/session', { headers: o.cookie })
    expect(session.status).toBe(200)
    expect((await json<SessionResponse>(session)).tenant?.id).toBe(o.tenant.id)

    const switched = await call(
      '/auth/select-tenant',
      { method: 'POST', headers: o.cookie },
      { json: { tenantId: o.tenant.id } }
    )
    expect(switched.status).toBe(200)

    expect((await call('/auth/logout', { method: 'POST', headers: o.cookie })).status).toBe(204)
  })

  it("signs in through development's quick login, which no other environment has", async () => {
    const o = await outsider()
    const login = (APP_ENV: 'development' | 'staging' | 'production') =>
      request(
        '/auth/dev-login',
        { method: 'POST', headers: o.cookie },
        { app: app as never, env: createTestEnv({ APP_ENV }), json: { email: o.user.email } }
      )
    const signedIn = await login('development')
    expect(signedIn.status).toBe(200)
    expect((await json<SessionResponse>(signedIn)).tenant?.role).toBe('fixtureOutsider')
    // The session it answers is as confined as any other of theirs.
    const cookie = { Cookie: signedIn.headers.getSetCookie()[0]?.split(';')[0] ?? '' }
    expect((await call(OWN, { headers: cookie })).status).toBe(200)
    await refused(await call('/api/members', { headers: cookie }), 'the new session')
    for (const deployed of ['staging', 'production'] as const) {
      const res = await login(deployed)
      expect(res.status, deployed).toBe(404)
      expect(res.headers.getSetCookie(), deployed).toEqual([])
    }
  })

  it('never resolves an API key, even on its own prefix', async () => {
    const o = await outsider()
    const { key } = await createTestApiKey(db, o.tenant.id, o.user.id, { scopes: ['*'] })
    for (const path of [OWN, LATER, '/api/me']) {
      await refused(await call(path, { headers: bearerHeader(key) }), path)
    }
  })

  it('never resolves an MCP token', async () => {
    const o = await outsider()
    await updateMcpSettings(db, o.tenant.id, o.user.id, {
      enabled: true,
      connectPolicy: 'everyone',
      connectGroupIds: [],
    })
    await expect(
      resolveMcpMember(db, cfg, {
        units: UNITS,
        contracts: kit.contracts,
        userId: o.user.id,
        tenantId: o.tenant.id,
        sessionId: 'mcp-confined',
      })
    ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.roleConfined })
  })

  it('is refused the WebSocket of the organisation it is confined in', async () => {
    const UPGRADE = { Upgrade: 'websocket', Connection: 'Upgrade' }
    const o = await outsider()
    await refused(
      await call(`/ws?tenantId=${o.tenant.id}`, { headers: { ...o.cookie, ...UPGRADE } }),
      'its session'
    )

    // A member elsewhere, signed in there: the socket asked for is the confined organisation's.
    const home = await createTestTenant(db)
    await linkUserToTenant(db, o.user.id, home.id, 'member')
    const homeCookie = sessionCookieHeader(await createTestSession(db, o.user.id, home.id))
    await refused(
      await call(`/ws?tenantId=${o.tenant.id}`, { headers: { ...homeCookie, ...UPGRADE } }),
      'the requested organisation'
    )
    // Their own organisation's socket is theirs: the request reaches the hub.
    const own = await call(`/ws?tenantId=${home.id}`, { headers: { ...homeCookie, ...UPGRADE } })
    expect(own.status).not.toBe(403)
  })
})

describe('a confined role uploads on its own prefix alone', () => {
  const TEXT = 'hello world'

  /** An outsider with the bytes of an upload, started on their own prefix, already stored. */
  async function sent() {
    const o = await outsider()
    const ticket = await ticketOf(
      await call(
        `${OWN}/uploads`,
        { method: 'POST', headers: o.cookie },
        {
          json: {
            target: 'uploads',
            name: 'notes.txt',
            contentType: 'text/plain',
            size: TEXT.length,
          },
        }
      )
    )
    expect((await putUpload(env, ticket, TEXT)).status).toBe(200)
    const confirm = (prefix: string, headers = o.cookie) =>
      call(`${prefix}/${ticket.uploadId}/confirm`, { method: 'POST', headers })
    const state = async () => ({
      stored: [...stubs(env).files.objects.keys()].filter(key => key.includes(o.tenant.id)).length,
      recorded: (
        await db.select({ id: files.id }).from(files).where(eq(files.tenantId, o.tenant.id))
      ).length,
      claimed: (
        await db
          .select({ at: pendingUploads.confirmedAt })
          .from(pendingUploads)
          .where(eq(pendingUploads.id, ticket.uploadId))
      ).some(row => row.at !== null),
    })
    return { o, confirm, state }
  }

  it('confirms on its own prefix, once', async () => {
    const { confirm, state } = await sent()
    expect((await confirm(`${OWN}/uploads`)).status).toBe(201)
    expect(await state()).toEqual({ stored: 1, recorded: 1, claimed: true })
    expect((await confirm(`${OWN}/uploads`)).status).toBe(404)
  })

  it("is refused on the kit's confirm route, which deletes the bytes", async () => {
    const { confirm, state } = await sent()
    await refused(await confirm('/api/uploads'), 'the kit confirm route')
    expect(await state()).toEqual({ stored: 0, recorded: 0, claimed: false })
  })

  it("is refused on another unit's path, and starts nothing on the kit's or that unit's", async () => {
    const { o, confirm, state } = await sent()
    await refused(await confirm(`${LATER}/uploads`), 'another unit')
    // The fence refused it before the service ran: the upload is still theirs to confirm.
    expect(await state()).toEqual({ stored: 1, recorded: 0, claimed: false })
    for (const path of ['/api/uploads', `${LATER}/uploads`]) {
      await refused(
        await call(path, { method: 'POST', headers: o.cookie }, { json: { target: 'uploads' } }),
        path
      )
    }
  })

  it("never confirms another person's upload on its own prefix", async () => {
    const { o, confirm, state } = await sent()
    expect((await confirm(`${OWN}/uploads`, o.memberCookie)).status).toBe(404)
    expect(await state()).toEqual({ stored: 1, recorded: 0, claimed: false })
  })
})

describe("a confined role is never acted for by a unit's code", () => {
  it('starts no agent run from a route inside its own prefix', async () => {
    const o = await outsider()
    await refused(await call(`${OWN}/start`, { method: 'POST', headers: o.cookie }), 'start')
    // A member reaches the start itself: the refusal is the role's.
    const started = await call(`${OWN}/start`, { method: 'POST', headers: o.memberCookie })
    expect(await json(started)).not.toMatchObject({ code: ERROR_CODES.roleConfined })
  })

  it('has no run requester, no tool requester and no memberCan answer', async () => {
    const o = await outsider()
    const host = { units: UNITS, contracts: kit.contracts }
    const confined = { statusCode: 403, code: ERROR_CODES.roleConfined }
    await expect(runRequester(db, cfg, host, o.tenant.id, o.user.id)).rejects.toMatchObject(
      confined
    )
    const ctx = { db, config: cfg, env, units: UNITS, contracts: kit.contracts } as never
    await expect(
      memberCan(ctx, { tenantId: o.tenant.id, userId: o.user.id }, 'read', 'Document' as never)
    ).rejects.toMatchObject(confined)
    const session = await call('/auth/session', { headers: o.cookie })
    expect(session.status).toBe(200)
    const auth = {
      user: { id: o.user.id },
      isGlobalAdmin: false,
      tenantUser: { role: 'fixtureOutsider' },
      groups: [],
      domainRoles: {},
      domains: [],
    } as never
    expect(() => authRequester(auth, UNITS)).toThrow(/only use what was shared/)
  })
})

/**
 * `.claude/skills/rf-how-do-i/roles.md`'s own example, built as written: an outsider confined to one shared surface of an
 * app unit and to the kit's inbox. The app starts with it (the kit's per-person routes are
 * confinable, `CONFINABLE_KIT_PREFIXES`), the inbox answers the person's own rows only, the shared
 * surface answers, and everything else stays shut.
 */
describe(".claude/skills/rf-how-do-i/roles.md's outsider", () => {
  const ROLES_MD = buildRoleContracts({
    outsider: {
      label: 'Outsider',
      rank: 50,
      like: 'member',
      idp: false,
      countsAsMember: false,
      unitGrantsAs: null,
      confinedTo: ['/api/orders/shared', '/api/notifications'],
    },
  })
  const orders = (() => {
    const router = createRouter()
    router.get('/shared', c => c.json({ shared: true }))
    router.get('/', c => c.json({ all: true }))
    return {
      id: 'orders',
      kind: 'domain',
      shared: { id: 'orders', label: 'Orders' },
      mounts: [['/api/orders', router]],
    } as unknown as CoreUnit
  })()
  const units = [
    ...kit.units.map(u =>
      u.id === KIT_UNIT_IDS.core
        ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, ROLES_MD)))
        : u
    ),
    orders,
  ]
  const rolesApp = createApp(units as never)
  const at = (path: string, init: RequestInit = {}, options: { json?: unknown } = {}) =>
    request(path, init, { app: rolesApp as never, env, ...options })

  it('starts the app, reaches its inbox and the shared surface, and nothing else', async () => {
    const tenant = await createTestTenant(db)
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, 'outsider' as never)
    const other = await createTestUser(db)
    await linkUserToTenant(db, other.id, tenant.id, 'member')
    await notify(db, { tenantId: tenant.id, userId: user.id, type: 'test', title: 'For you' })
    await notify(db, { tenantId: tenant.id, userId: other.id, type: 'test', title: 'Not yours' })
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))

    const inbox = await at('/api/notifications', { headers: cookie })
    expect(inbox.status).toBe(200)
    expect((await json<{ items: { title: string }[] }>(inbox)).items.map(n => n.title)).toEqual([
      'For you',
    ])
    const unread = await at('/api/notifications/unread-count', { headers: cookie })
    expect(await json(unread)).toEqual({ count: 1 })
    const read = await at(
      '/api/notifications/read',
      { method: 'POST', headers: cookie },
      { json: { all: true } }
    )
    expect(read.status).toBe(200)
    expect(await json(read)).toEqual({ updated: 1 })

    const shared = await at('/api/orders/shared', { headers: cookie })
    expect(shared.status).toBe(200)
    expect(await json(shared)).toEqual({ shared: true })

    for (const path of ['/api/orders', '/api/me', '/api/members', '/api/keys']) {
      await refused(await at(path, { headers: cookie }), path)
    }
  })
})
