/**
 * An app that ADDS a tenant role, with no edit to any kit file: it declares `reviewer` once
 * (`buildRoleContracts`, what its `APP_ROLES` hands the contracts), the matrix gains it as a copy
 * of `member` (`withAppRoles`), and its cells differ from member's by two (`withCells`): it reads
 * every agent run, and it creates no document. The "app" is the real Hono app over the real unit
 * list with kit-core's unit rebuilt from that matrix (`createApp(units)`); the kit's own app
 * (`request` with no `app`) answers beside it. Every case is its own test.
 *
 * Indifferent to what else is installed: each assertion names the fixture's role and the kit's
 * three, never a count of units, prompts or permissions.
 */

import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { activityEvents, agentRuns, emailOutbox, tenantUsers } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { requestCancel } from '@rocketflare/kit-agents/runs/internal/runs'
import { runAudience } from '@rocketflare/kit-agents/runs/internal/subject'
import { cancelRunAs } from '@rocketflare/kit-agents/runs/run-actions'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
import { updateMcpSettings } from '@rocketflare/kit-mcp/internal/settings'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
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
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq, inArray } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { coreConfig } from '../../src/config'
import { readIdpClaims, reconcileIdpClaims } from '../../src/identity/idp/internal/idp-tenancy'
import {
  actorRef,
  buildAbility,
  checkMatrix,
  kitRoles,
  personActor,
  type RoleMatrix,
  roleContractsOf,
  unknownRoleOf,
  withAppRoles,
  withCells,
} from '../../src/permissions/internal'
import { memberAbility, runRequester } from '../../src/permissions/internal/member-ability'
import { instanceOf } from '../../src/permissions/internal/subjects'
import { createKitCoreUnit } from '../../src/unit'
import { type CoreUnit, KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

/** The app's declaration, as its `APP_ROLES` would hand it to `buildKitContracts`. */
const APP_ROLES = buildRoleContracts({
  fixtureReviewer: { label: 'Reviewer', rank: 150, like: 'member' },
})
const me = actorRef('userId')
type Can = (action: string, subject: string) => void

/** Its matrix: member's cells, but every run read and no document created. */
const REVIEWER: RoleMatrix<string> = checkMatrix(
  withCells(withAppRoles(kitRoles, APP_ROLES), 'fixtureReviewer', {
    AgentRun: [
      { actions: ['create', 'read'] },
      { actions: ['manage'], when: { requestedByUserId: me } },
    ],
    Document: [{ actions: ['read'] }, { actions: ['update', 'delete'], when: { ownerUserId: me } }],
  })
)

/** A unit of the app's own that grants per built-in role, as a published plugin does. */
const GRANTING_UNIT = {
  shared: { id: 'roles-fixture-unit', label: 'Roles fixture unit' },
  grants: {
    owner: (can: Can) => can('manage', 'RolesFixtureThing'),
    admin: (can: Can) => can('manage', 'RolesFixtureThing'),
    member: (can: Can) => can('read', 'RolesFixtureThing'),
  },
} as unknown as CoreUnit

const unitsWith = (matrix: RoleMatrix<string>, extra: CoreUnit[] = []) => [
  ...kit.units.map(u => (u.id === KIT_UNIT_IDS.core ? createKitCoreUnit(matrix) : u)),
  ...extra,
]
const UNITS = unitsWith(REVIEWER)
const app = createApp(UNITS as never)
const host = { units: UNITS, contracts: kit.contracts }

type Role = 'owner' | 'admin' | 'member' | 'fixtureReviewer'

async function org() {
  const tenant = await createTestTenant(db)
  const ids = {} as Record<Role, string>
  const cookies = {} as Record<Role, Record<string, string>>
  for (const role of ['owner', 'admin', 'member', 'fixtureReviewer'] as const) {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, role as never)
    ids[role] = user.id
    cookies[role] = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  }
  return { tenant, ids, cookies }
}

const roleOf = async (tenantId: string, userId: string) =>
  (
    await db.query.tenantUsers.findFirst({
      where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)),
    })
  )?.role

const session = async (headers: Record<string, string>, target = app) => {
  const res = await request('/auth/session', { headers }, { app: target })
  expect(res.status).toBe(200)
  return json<SessionResponse>(res)
}

/** The token of the invitation email the route queued for `to`: the job names the outbox row. */
async function tokenSentTo(env: ReturnType<typeof createTestEnv>, to: string): Promise<string> {
  const ids = stubs(env)
    .queue.messages.map(m => (m.body as { payload?: { emailId?: string } }).payload?.emailId)
    .filter((id): id is string => typeof id === 'string')
  const rows = ids.length
    ? await db.select().from(emailOutbox).where(inArray(emailOutbox.id, ids))
    : []
  const link = rows.find(row => row.recipient === to)?.link
  if (!link) throw new Error(`no invitation email queued for ${to}`)
  return new URL(link).pathname.split('/').pop() as string
}

const newEmail = () => `role_${uniqueId().toLowerCase()}@example.test`

describe('an app that adds a role', () => {
  it('declares it once: the contracts carry it in rank order, label and all', () => {
    const roles = roleContractsOf(REVIEWER)
    expect(roles.keys).toEqual(['owner', 'admin', 'support', 'fixtureReviewer', 'member'])
    expect(roles.definitions.fixtureReviewer).toMatchObject({
      label: 'Reviewer',
      invite: true,
      idp: true,
    })
    expect(roles.assignableRoleSchema.safeParse('fixtureReviewer').success).toBe(true)
    expect(kit.contracts.roles.assignableRoleSchema.safeParse('fixtureReviewer').success).toBe(
      false
    )
  })

  it('is offered in an invitation by an admin, and accepted', async () => {
    const o = await org()
    const env = createTestEnv()
    const email = newEmail()
    const offer = (target?: ReturnType<typeof createApp>) =>
      request(
        '/api/invitations',
        { method: 'POST', headers: o.cookies.admin },
        { json: { email, role: 'fixtureReviewer' }, env, ...(target ? { app: target } : {}) }
      )
    expect((await offer()).status).toBe(400) // the kit's app has no such role
    const res = await offer(app)
    expect(res.status).toBe(201)
    expect(await json(res)).toMatchObject({ role: 'fixtureReviewer' })
    const invitee = await createTestUser(db, { email })
    const cookie = sessionCookieHeader(await createTestSession(db, invitee.id))
    const accepted = await request(
      `/api/invite/${await tokenSentTo(env, email)}/accept`,
      { method: 'POST', headers: cookie },
      { app }
    )
    expect(accepted.status).toBe(200)
    expect((await json<SessionResponse>(accepted)).tenant).toMatchObject({
      role: 'fixtureReviewer',
    })
  })

  it('accepting never demotes, by the registry rank', async () => {
    const o = await org()
    const invite = async (email: string, role: string) => {
      const env = createTestEnv()
      const res = await request(
        '/api/invitations',
        { method: 'POST', headers: o.cookies.owner },
        { json: { email, role }, env, app }
      )
      expect(res.status).toBe(201)
      return await tokenSentTo(env, email)
    }
    // A member already here, invited as fixtureReviewer: raised (150 > 100). An admin: kept (200 > 150).
    for (const [held, after] of [
      ['member', 'fixtureReviewer'],
      ['admin', 'admin'],
    ] as const) {
      const user = await createTestUser(db, { email: newEmail() })
      const token = await invite(user.email, 'fixtureReviewer')
      await linkUserToTenant(db, user.id, o.tenant.id, held)
      const cookie = sessionCookieHeader(await createTestSession(db, user.id))
      const res = await request(
        `/api/invite/${token}/accept`,
        { method: 'POST', headers: cookie },
        { app }
      )
      expect(res.status).toBe(200)
      expect(await roleOf(o.tenant.id, user.id)).toBe(after)
    }
  })

  it('is shown in the roster and changed to and from it', async () => {
    const o = await org()
    const to = (role: string) =>
      request(
        `/api/members/${o.ids.member}`,
        { method: 'PATCH', headers: o.cookies.owner },
        { json: { role }, app }
      )
    expect((await to('fixtureReviewer')).status).toBe(200)
    const roster = await request('/api/members?pageSize=100', { headers: o.cookies.admin }, { app })
    const items = (await json<{ items: { userId: string; role: string }[] }>(roster)).items
    expect(items.find(m => m.userId === o.ids.member)?.role).toBe('fixtureReviewer')
    expect(items.find(m => m.userId === o.ids.fixtureReviewer)?.role).toBe('fixtureReviewer')
    expect((await to('member')).status).toBe(200)
    expect(await roleOf(o.tenant.id, o.ids.member)).toBe('member')
    // The kit's app refuses the role it does not have.
    const kitAnswer = await request(
      `/api/members/${o.ids.member}`,
      { method: 'PATCH', headers: o.cookies.owner },
      { json: { role: 'fixtureReviewer' } }
    )
    expect(kitAnswer.status).toBe(400)
  })

  it('is mapped from an IdP claim and appears in the session', async () => {
    const map = coreConfig({
      APP_SLUG: 'x',
      APP_NAME: 'x',
      EMAIL_FROM: 'x',
      idpRoles: APP_ROLES,
    }).shape.OIDC_ROLE_MAP
    const kitMap = coreConfig({ APP_SLUG: 'x', APP_NAME: 'x', EMAIL_FROM: 'x' }).shape.OIDC_ROLE_MAP
    expect(kitMap.safeParse('rev:fixtureReviewer').success).toBe(false)
    expect(map.safeParse('rev:owner').success).toBe(false)
    const parsed = map.parse('rev:fixtureReviewer')
    const idpCfg = { ...cfg, OIDC_ROLE_MAP: parsed }
    const user = await createTestUser(db)
    const orgId = `org-${uniqueId()}`
    const claims = readIdpClaims(
      idpCfg,
      { orgs: [{ id: orgId, name: 'Reviewers Inc', role: 'rev' }], iat: Date.now() / 1000 },
      logger
    )
    expect(claims?.orgs[0]?.appRole).toBe('fixtureReviewer')
    const { tenantIds } = await reconcileIdpClaims(
      db,
      user,
      claims as NonNullable<typeof claims>,
      logger,
      host,
      idpCfg
    )
    const [tenantId] = tenantIds as [string]
    expect(await roleOf(tenantId, user.id)).toBe('fixtureReviewer')
    const body = await session(sessionCookieHeader(await createTestSession(db, user.id, tenantId)))
    expect(body.tenant).toMatchObject({ id: tenantId, role: 'fixtureReviewer' })
  })

  it("gets a unit's member grants (its `like`), and the unit's own grant when it names the role", () => {
    const units = unitsWith(REVIEWER, [GRANTING_UNIT])
    const reviewer = buildAbility(
      { role: 'fixtureReviewer' as never, isGlobalAdmin: false, features: [] },
      units
    )
    expect(reviewer.can('read', 'RolesFixtureThing' as never)).toBe(true)
    expect(reviewer.can('manage', 'RolesFixtureThing' as never)).toBe(false)
    const naming = {
      ...GRANTING_UNIT,
      grants: {
        ...GRANTING_UNIT.grants,
        fixtureReviewer: (can: Can) => can('manage', 'RolesFixtureThing'),
      },
    } as unknown as CoreUnit
    const own = buildAbility(
      { role: 'fixtureReviewer' as never, isGlobalAdmin: false, features: [] },
      unitsWith(REVIEWER, [naming])
    )
    expect(own.can('manage', 'RolesFixtureThing' as never)).toBe(true)
  })

  it('is answered by its cells on every principal', async () => {
    const o = await org()
    const other = instanceOf('AgentRun', {
      requestedByUserId: o.ids.owner,
      agentKey: 'any',
      domain: 'core',
    } as never)
    // A session and an API key, through the app's routes.
    const key = (await createTestApiKey(db, o.tenant.id, o.ids.fixtureReviewer)).key
    for (const headers of [o.cookies.fixtureReviewer, bearerHeader(key)]) {
      expect((await request('/api/ai/documents', { headers }, { app })).status).toBe(200)
      const ingest = await request(
        '/api/ai/documents/ingest',
        { method: 'POST', headers },
        { json: { title: 'x', text: 'y' }, app }
      )
      expect(ingest.status).toBe(403)
    }
    // The member beside it ingests: the refusal is the reviewer's cell, not the route.
    const memberIngest = await request(
      '/api/ai/documents/ingest',
      { method: 'POST', headers: o.cookies.member },
      { json: { title: 'x', text: 'y' }, app }
    )
    expect(memberIngest.status).not.toBe(403)
    // An MCP client, an agent run's requester, a plugin's member check.
    await updateMcpSettings(db, o.tenant.id, o.ids.owner, {
      enabled: true,
      connectPolicy: 'everyone',
      connectGroupIds: [],
    })
    const mcp = await resolveMcpMember(
      db,
      { ...cfg, FEATURES_ENABLED: ['mcp'] },
      {
        units: UNITS,
        contracts: kit.contracts,
        userId: o.ids.fixtureReviewer,
        tenantId: o.tenant.id,
        sessionId: 'mcp-session',
      }
    )
    expect(mcp?.role).toBe('fixtureReviewer')
    const requester = await runRequester(db, cfg, host, o.tenant.id, o.ids.fixtureReviewer)
    const member = await memberAbility(db, cfg, host, o.tenant.id, o.ids.fixtureReviewer)
    for (const ability of [mcp?.auth.ability, member]) {
      expect(ability?.can('read', other)).toBe(true)
      expect(ability?.can('create', 'Document')).toBe(false)
      expect(ability?.can('read', 'Document')).toBe(true)
    }
    expect(requester.can('create', 'Document')).toBe(false)
    expect(requester.can('read', 'Document')).toBe(true)
  })

  it('lists exactly the runs its cells allow: every run, where a member lists their own', async () => {
    const o = await org()
    const seed = (requestedByUserId: string) =>
      db
        .insert(agentRuns)
        .values({
          tenantId: o.tenant.id,
          agentKey: 'roles-fixture-agent' as never,
          input: {},
          requestedByUserId,
          status: 'succeeded',
          domain: 'core',
          visibility: 'tenant',
        })
        .returning({ id: agentRuns.id })
    const all = [
      ...(await seed(o.ids.owner)),
      ...(await seed(o.ids.member)),
      ...(await seed(o.ids.fixtureReviewer)),
    ].map(r => r.id)
    const list = async (role: Role) => {
      const res = await request(
        '/api/agents/runs?pageSize=100',
        { headers: o.cookies[role] },
        { app }
      )
      expect(res.status).toBe(200)
      return (await json<{ items: { id: string }[] }>(res)).items.map(r => r.id).sort()
    }
    expect(await list('fixtureReviewer')).toEqual([...all].sort())
    expect(await list('member')).toEqual([all[1]])
  })

  it('hears a subject nudge on a run it may read, under the app matrix and not the kit’s', async () => {
    const o = await org()
    const run = {
      tenantId: o.tenant.id,
      domain: 'core',
      visibility: 'tenant',
      requestedByUserId: o.ids.member,
    }
    expect(await runAudience(db, run as never, REVIEWER)).toContain(o.ids.fixtureReviewer)
    expect(await runAudience(db, run as never, kitRoles)).not.toContain(o.ids.fixtureReviewer)
    // Through a caller: a cancel threads the app's matrix down to the subject's nudge.
    const [queued] = await db
      .insert(agentRuns)
      .values({
        ...run,
        agentKey: 'roles-fixture-agent' as never,
        input: {},
        status: 'queued',
        subjectType: 'roles-fixture-thing',
        subjectId: crypto.randomUUID(),
      } as never)
      .returning()
    const heard: string[][] = []
    const pending: Promise<unknown>[] = []
    const realtime = {
      defer: (work: () => Promise<unknown>) => void pending.push(work()),
      hub: {
        toTenant: async () => {},
        toUser: async () => {},
        toUsers: async (_tenant: string, userIds: string[], event: { type: string }) => {
          if (event.type === 'entity.changed') heard.push(userIds)
        },
      },
    }
    await requestCancel(
      db,
      o.tenant.id,
      (queued as { id: string }).id,
      realtime as never,
      null,
      null,
      REVIEWER
    )
    await Promise.all(pending)
    expect(heard.flat()).toContain(o.ids.fixtureReviewer)

    // `cancelRunAs` with no `units`: the matrix comes from the caller's ability, the app's.
    const [second] = await db
      .insert(agentRuns)
      .values({
        ...run,
        agentKey: 'roles-fixture-agent' as never,
        input: {},
        status: 'queued',
        subjectType: 'roles-fixture-thing',
        subjectId: crypto.randomUUID(),
      } as never)
      .returning()
    heard.length = 0
    const facts = {
      userId: o.ids.owner,
      tenantId: o.tenant.id,
      role: 'owner' as const,
      groupIds: [],
    }
    const actor = personActor('session', facts)
    const ability = buildAbility(
      { role: 'owner', isGlobalAdmin: false, features: [], actor },
      UNITS
    )
    const auth = {
      user: { id: o.ids.owner, name: null },
      tenantId: o.tenant.id,
      isGlobalAdmin: false,
      tenantUser: { role: 'owner' },
      domainRoles: {},
      domains: [],
      ability,
      actor,
    }
    const cancelled = await cancelRunAs(
      {
        db,
        tenantId: o.tenant.id,
        auth: auth as never,
        realtime: realtime as never,
        defer: () => {},
        runs: null,
      },
      (second as { id: string }).id
    )
    await Promise.all(pending)
    expect(cancelled.status).toBe('cancelled')
    expect(heard.flat()).toContain(o.ids.fixtureReviewer)
  })

  it('holds the owner backstops even when its cells try to govern people', async () => {
    expect(() =>
      checkMatrix(
        withCells(withAppRoles(kitRoles, APP_ROLES), 'fixtureReviewer', { Tenant: ['manage'] })
      )
    ).toThrow(/reads the organisation at most/)
    const governing = checkMatrix(
      withCells(REVIEWER, 'fixtureReviewer', { Invitation: ['manage'], TenantMember: ['manage'] })
    )
    const target = createApp(unitsWith(governing) as never)
    const o = await org()
    const asReviewer = (path: string, method: string, body?: unknown) =>
      request(path, { method, headers: o.cookies.fixtureReviewer }, { app: target, json: body })
    expect(
      (await asReviewer('/api/invitations', 'POST', { email: newEmail(), role: 'owner' })).status
    ).toBe(403)
    expect(
      (await asReviewer(`/api/members/${o.ids.owner}`, 'PATCH', { role: 'member' })).status
    ).toBe(403)
    expect(
      (await asReviewer(`/api/members/${o.ids.member}`, 'PATCH', { role: 'owner' })).status
    ).toBe(403)
    expect((await asReviewer(`/api/members/${o.ids.owner}`, 'DELETE')).status).toBe(403)
    expect(await roleOf(o.tenant.id, o.ids.owner)).toBe('owner')
  })
})

describe('a stored role the app does not declare', () => {
  it('grants nothing, says so once, and an owner repairs it in the roster', async () => {
    const o = await org()
    await db
      .update(tenantUsers)
      .set({ role: 'ghost' as never })
      .where(and(eq(tenantUsers.tenantId, o.tenant.id), eq(tenantUsers.userId, o.ids.member)))
    const before = await session(o.cookies.member)
    expect(before.tenant).toMatchObject({ role: 'ghost' })
    expect(before.permissions).toEqual([])
    expect(
      (await request('/api/ai/documents', { headers: o.cookies.member }, { app })).status
    ).toBe(403)
    const rows = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, o.tenant.id),
          eq(activityEvents.type, 'member.role_unknown')
        )
      )
    expect(rows.map(r => r.metadata)).toEqual([{ role: 'ghost' }])
    // An app with no external role hides one too: the holder may have been external.
    const roster = async (role: Role) => {
      const res = await request('/api/members?pageSize=100', { headers: o.cookies[role] }, { app })
      expect(res.status).toBe(200)
      return (await json<{ items: { userId: string }[] }>(res)).items.map(m => m.userId)
    }
    expect(await roster('owner')).toContain(o.ids.member)
    expect(await roster('fixtureReviewer')).toEqual(expect.not.arrayContaining([o.ids.member]))
    expect(await roster('fixtureReviewer')).toHaveLength(3)
    const repaired = await request(
      `/api/members/${o.ids.member}`,
      { method: 'PATCH', headers: o.cookies.owner },
      { json: { role: 'member' }, app }
    )
    expect(repaired.status).toBe(200)
    const after = await session(o.cookies.member)
    expect(after.permissions.length).toBeGreaterThan(0)
    expect(
      unknownRoleOf(buildAbility({ role: 'member', isGlobalAdmin: false, features: [] }, UNITS))
    ).toBeUndefined()
  })
  it('still names whoever left in the activity feed, with no external role to protect', async () => {
    const o = await org()
    const support = await createTestUser(db)
    await linkUserToTenant(db, support.id, o.tenant.id, 'support')
    const headers = sessionCookieHeader(await createTestSession(db, support.id, o.tenant.id))
    const gone = await createTestUser(db)
    await db
      .insert(activityEvents)
      .values({ tenantId: o.tenant.id, userId: gone.id, type: 'test.acted' })
    const res = await request('/api/activity?type=test.acted', { headers }, { app })
    const { items } = await json<{ items: { actor: unknown }[] }>(res)
    expect(items.map(i => i.actor)).toEqual([{ name: gone.name, email: gone.email }])
  })
})
