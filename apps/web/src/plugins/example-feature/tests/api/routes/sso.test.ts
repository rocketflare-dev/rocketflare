/**
 * The identity seam's sign-in half, through the example plugin: `identityFor(c, id).signIn` behind
 * the dev-only example SSO (`api/sso.ts`, scaffold), and `ServerPlugin.loginMethods` on
 * `GET /auth/methods`. Provisioning alone, with no route, is `../identity.test.ts`.
 *
 * Everything runs the REAL mount and the real database, because what is being proved is what the
 * kit writes on the plugin's behalf — a user, a provider link under `plugin:example-feature`, an
 * `idp` membership, a session pinned to the tenant — none of which the plugin touches itself.
 *
 * The flag is turned on with a per-tenant override, for the reason `notes.test.ts` gives.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import { provisionFor } from '@rocketflare/kit-sdk/identity'
import { signState } from '@rocketflare/kit-sdk/secrets'
import {
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  setupTestDatabase,
  uniqueId,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { EXAMPLE_FEATURE_FLAG } from '@rocketflare/plugin-example-feature/contracts'
import { EXAMPLE_SSO_PURPOSE } from '@rocketflare/plugin-example-feature/public'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

const HOOKS = '/api/hooks/example-feature/sso'
const PROVIDER = 'plugin:example-feature'

let tenantId: string

async function setFlagFor(tenant: string, enabled: boolean) {
  const { featureFlags, tenantFeatureOverrides } = allTables(db)
  await db
    .insert(featureFlags)
    .values({ key: EXAMPLE_FEATURE_FLAG, state: 'off' })
    .onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId: tenant, flagKey: EXAMPLE_FEATURE_FLAG, enabled })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled },
    })
}

function newEmail() {
  return `sso_${uniqueId().toLowerCase()}@example.test`
}

function location(res: Response): URL {
  return new URL(res.headers.get('location') ?? '', 'http://localhost')
}

/** The example IdP round trip: start (which signs the assertion) → callback (which signs in). */
async function ssoSignIn(params: Record<string, string>, env = createTestEnv()) {
  const start = await request(`${HOOKS}/start?${new URLSearchParams(params)}`, {}, { env })
  expect(start.status).toBe(302)
  const callback = location(start)
  expect(callback.pathname).toBe(`${HOOKS}/callback`)
  return request(`${callback.pathname}${callback.search}`, {}, { env })
}

/** A callback with an assertion the example `start` would never write (it always says verified). */
async function callbackWith(assertion: Record<string, unknown>) {
  const state = await signState(makeJobCtx({ db }).config, EXAMPLE_SSO_PURPOSE, assertion)
  return request(`${HOOKS}/callback?state=${encodeURIComponent(state)}`)
}

async function userByEmail(email: string) {
  const { users } = allTables(db)
  return db.query.users.findFirst({ where: sql`lower(${users.email}) = ${email}` })
}

async function membership(userId: string, tenant = tenantId) {
  const { tenantUsers } = allTables(db)
  return db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenant), eq(tenantUsers.userId, userId)),
  })
}

async function linksOf(userId: string) {
  const { oauthProviders } = allTables(db)
  return db
    .select({ provider: oauthProviders.provider, subject: oauthProviders.providerUserId })
    .from(oauthProviders)
    .where(eq(oauthProviders.userId, userId))
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  await setFlagFor(tenantId, true)
})

afterAll(async () => {
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, EXAMPLE_FEATURE_FLAG),
        eq(tenantFeatureOverrides.tenantId, tenantId)
      )
    )
})

describe('identity.signIn', () => {
  it('admits a new person into the tenant with an idp membership and a pinned session', async () => {
    const email = newEmail()
    const res = await ssoSignIn({ email, tenantId, role: 'member', returnUrl: '/settings' })
    expect(res.status).toBe(302)
    expect(location(res).pathname).toBe('/settings')
    expect(res.headers.get('set-cookie') ?? '').toMatch(/__Host-session=[^;]+;/)

    const user = await userByEmail(email)
    expect(user?.emailVerifiedAt).not.toBeNull()
    if (!user) throw new Error('no user')
    expect(await membership(user.id)).toMatchObject({ role: 'member', source: 'idp' })
    expect(await linksOf(user.id)).toEqual([{ provider: PROVIDER, subject: `demo|${email}` }])

    const { userSessions } = allTables(db)
    const [session] = await db
      .select({ selected: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.userId, user.id))
    expect(session?.selected).toBe(tenantId)
  })

  it('reuses the link on the next sign-in, and follows the role the IdP now asserts', async () => {
    const email = newEmail()
    await ssoSignIn({ email, tenantId, role: 'member' })
    const first = await userByEmail(email)
    const again = await ssoSignIn({ email, tenantId, role: 'admin' })
    expect(again.status).toBe(302)
    expect(location(again).pathname).toBe('/')
    const second = await userByEmail(email)
    expect(second?.id).toBe(first?.id)
    if (!second) throw new Error('no user')
    expect(await linksOf(second.id)).toHaveLength(1)
    expect(await membership(second.id)).toMatchObject({ role: 'admin', source: 'idp' })
  })

  it('refuses an unverified email and writes nothing', async () => {
    const email = newEmail()
    const res = await callbackWith({
      subject: `demo|${email}`,
      email,
      emailVerified: false,
      linkByEmail: false,
      tenantId,
      role: 'member',
    })
    expect(res.status).toBe(302)
    expect(location(res).pathname).toBe('/login')
    expect(location(res).searchParams.get('error')).toBe('email_unverified')
    expect(res.headers.get('set-cookie') ?? '').not.toMatch(/__Host-session=[^;]/)
    expect(await userByEmail(email)).toBeUndefined()
  })

  it('refuses a blocked person, whether found by link or by email', async () => {
    const { users } = allTables(db)
    const blocked = await createTestUser(db, { blockedAt: new Date() })
    const byEmail = await ssoSignIn({ email: blocked.email, tenantId, role: 'member' })
    expect(location(byEmail).searchParams.get('error')).toBe('blocked')
    expect(await membership(blocked.id)).toBeUndefined()

    const email = newEmail()
    await ssoSignIn({ email, tenantId, role: 'member' })
    const linked = await userByEmail(email)
    if (!linked) throw new Error('no user')
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, linked.id))
    const byLink = await ssoSignIn({ email, tenantId, role: 'member' })
    expect(location(byLink).searchParams.get('error')).toBe('blocked')
    expect(byLink.headers.get('set-cookie') ?? '').not.toMatch(/__Host-session=[^;]/)
  })

  it('refuses to attach to an existing account by email without linkByEmail', async () => {
    const existing = await createTestUser(db)
    const assertion = {
      subject: `demo|${existing.email}`,
      email: existing.email,
      emailVerified: true,
      tenantId,
      role: 'member',
    }
    const refused = await callbackWith({ ...assertion, linkByEmail: false })
    expect(location(refused).searchParams.get('error')).toBe('account_exists')
    expect(refused.headers.get('set-cookie') ?? '').not.toMatch(/__Host-session=[^;]/)
    expect(await linksOf(existing.id)).toHaveLength(0)
    expect(await membership(existing.id)).toBeUndefined()

    const allowed = await callbackWith({ ...assertion, linkByEmail: true })
    expect(location(allowed).pathname).toBe('/')
    expect(await linksOf(existing.id)).toEqual([
      { provider: PROVIDER, subject: `demo|${existing.email}` },
    ])
  })

  it('follows SIGNUP_MODE when no tenant is asserted (invite_only here)', async () => {
    const res = await ssoSignIn({ email: newEmail() })
    expect(location(res).searchParams.get('error')).toBe('not_invited')
  })

  it('signs nobody into a tenant that does not exist', async () => {
    const email = newEmail()
    const res = await callbackWith({
      subject: `demo|${email}`,
      email,
      emailVerified: true,
      linkByEmail: false,
      tenantId: crypto.randomUUID(),
      role: 'member',
    })
    // The plugin's own flag check answers first (a missing tenant has no flags); behind it,
    // `signIn` itself would refuse with `no_access`.
    expect(res.status).toBe(404)
    expect(await userByEmail(email)).toBeUndefined()
  })

  it('is development only, both halves', async () => {
    const env = createTestEnv({ APP_ENV: 'staging' })
    const res = await request(`${HOOKS}/start?email=${newEmail()}`, {}, { env })
    expect(res.status).toBe(404)
    expect((await request(`${HOOKS}/callback?state=x`, {}, { env })).status).toBe(404)
  })
})

describe('loginMethods', () => {
  it('puts the example method on GET /auth/methods in development, namespaced', async () => {
    const body = await json<{ pluginMethods?: unknown[] }>(await request('/auth/methods'))
    expect(body.pluginMethods).toContainEqual({
      id: 'example-feature:demo-sso',
      label: 'Example SSO (development only)',
      startPath: '/api/hooks/example-feature/sso/start',
      askEmail: true,
    })
    const staging = createTestEnv({ APP_ENV: 'staging' })
    const off = await json<{ pluginMethods?: { id: string }[] }>(
      await request('/auth/methods', {}, { env: staging })
    )
    expect((off.pluginMethods ?? []).map(m => m.id)).not.toContain('example-feature:demo-sso')
  })
})

describe('provisionFor', () => {
  it('single-tenant mode: a leaver is BLOCKED, so the example SSO cannot sign them back in', async () => {
    const singleEnv = createTestEnv({ TENANCY_MODE: 'single' })
    const single = provisionFor(makeJobCtx({ db, env: singleEnv }), 'example-feature')
    const { tenants } = allTables(db)
    // THE tenant of single-tenant mode is the oldest row; any other id is refused.
    const [anchor] = await db.select().from(tenants).orderBy(tenants.createdAt).limit(1)
    const theTenant = anchor?.id ?? ''
    await expect(single.listMembers({ tenantId })).rejects.toMatchObject({ statusCode: 404 })

    const email = newEmail()
    const person = await single.upsertUser({
      subject: `demo|${email}`,
      email,
      emailVerified: true,
      linkByEmail: true,
    })
    await single.setMembership({ tenantId: theTenant, userId: person.id, role: 'member' })
    await createTestSession(db, person.id, null)
    expect(await single.deprovision({ tenantId: theTenant, userId: person.id })).toEqual({
      removed: true,
      sessionsEnded: 1,
      retained: null,
      blocked: true,
    })
    const refused = await ssoSignIn({ email }, singleEnv)
    expect(location(refused).searchParams.get('error')).toBe('blocked')

    // The IdP reactivating them (a role again) lifts the block it set.
    await single.setMembership({ tenantId: theTenant, userId: person.id, role: 'member' })
    expect(await single.findUser({ email })).toMatchObject({ blocked: false })
    expect(location(await ssoSignIn({ email }, singleEnv)).pathname).toBe('/')
  })
})
