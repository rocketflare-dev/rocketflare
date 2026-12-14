/**
 * The kill switch at sign-in: an identity plugin turned off for an organisation signs nobody in
 * THERE, and never locks that organisation's people out of the kit's own methods.
 *
 * - `identityFor(c, id).signIn` naming a tenant where the plugin is off redirects to
 *   `/login?error=domain_unavailable` before any link, account or membership is written; the same
 *   assertion for an organisation where it is on signs in;
 * - a `ssoPolicy` claim that names its `tenantId` is dropped while the plugin is off there, so
 *   dev login and the magic link work again — the admin signs in that way and turns the plugin
 *   back on, after which the claim (and the plugin's sign-in) hold again; a claim without a
 *   `tenantId` cannot be gated and stands;
 * - under `TENANCY_MODE=single` the login page leaves out the plugin's method while it is off for
 *   THE tenant.
 *
 * The plugin is a fixture (`withServerPlugins`), not an installed one.
 */

import { type AppConfig, loadConfig } from '@kit-app/config'
import { domainSettings, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { ssoDecisionFor } from '@kit-app/units/sso'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { identityFor } from '@rocketflare/kit-sdk/identity'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testDatabaseMiddleware, testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../src/db/client'
import { configMiddleware } from '../../src/http/middleware/config'
import { contractsMiddleware } from '../../src/http/middleware/contracts'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import { unitsMiddleware } from '../../src/http/middleware/units'
import { createRouter } from '../../src/http/router'
import { SESSION_COOKIE_NAME } from '../../src/identity/sessions/cookies'
import { requestSignInEmail as sendSignInEmail } from '../../src/identity/sign-in/magic-link-sign-in'
import { createLogger } from '../../src/observability/logger'
import { getSingleTenant } from '../../src/org/internal/tenant-creation'

/** A bare router with the app's units and contracts mounted, as the app's own routes have them. */
const hostRouter = () => {
  const router = createRouter()
  router.use('*', unitsMiddleware(testHost.units))
  router.use('*', contractsMiddleware(testHost.contracts))
  return router
}

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const PLUGIN = 'switch-sso'
/** Email domain → the organisation whose connection claims it (`null`: a claim with no tenant). */
const claims = new Map<string, string | null>()

withServerPlugins([
  {
    shared: { id: PLUGIN, label: 'Switch SSO' },
    loginMethods: () => [
      { id: 'sso', label: 'Switch SSO', startPath: `/api/hooks/${PLUGIN}/start` },
    ],
    ssoPolicy: async (_db: unknown, email: string) => {
      const domain = email.split('@')[1] ?? ''
      if (!claims.has(domain)) return null
      const tenantId = claims.get(domain)
      return { required: true, methodId: 'sso', ...(tenantId ? { tenantId } : {}) }
    },
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()

/** What `POST /auth/magic-link/request` does: bind the app's SSO check, then run the flow. */
function requestSignInEmail(
  db: Database,
  cfg: AppConfig,
  logger: Parameters<typeof sendSignInEmail>[0]['logger'],
  input: { email: string; redirectTo?: string | null }
) {
  const sso = (emails: readonly (string | null | undefined)[]) =>
    ssoDecisionFor(db, cfg, emails, logger)
  return sendSignInEmail(
    { db, config: cfg, logger, sso, units: kit.units, contracts: kit.contracts },
    input
  )
}
const env = createTestEnv({ APP_ENV: 'development', SIGNUP_MODE: 'open' })
const cfg = loadConfig(env)
const logger = createLogger({ level: 'silent' })

/** The plugin's ACS, on the kit's own middleware: the "assertion" is the query string. */
const idp = hostRouter()
idp.onError(errorHandler)
idp.use(
  '*',
  requestIdMiddleware,
  requestLogger(loadConfig),
  configMiddleware(loadConfig),
  testDatabaseMiddleware
)
idp.get('/acs', c => {
  const q = c.req.query()
  return identityFor(c, PLUGIN).signIn({
    subject: `conn|${q.email}`,
    email: q.email ?? '',
    emailVerified: true,
    linkByEmail: true,
    tenantId: q.tenantId ?? '',
    role: 'member',
  })
})
const acs = (email: string, tenantId: string) =>
  request(`/acs?${new URLSearchParams({ email, tenantId })}`, {}, { app: idp, env })

const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`))
    ?.split(';')[0]

async function setSwitch(tenantId: string, enabled: boolean) {
  await db
    .insert(domainSettings)
    .values({ tenantId, domain: PLUGIN, enabled })
    .onConflictDoUpdate({
      target: [domainSettings.tenantId, domainSettings.domain],
      set: { enabled },
    })
}

/** An organisation whose (fixture) connection claims its own email domain, with an admin. */
async function claimedOrg() {
  const tenantId = (await createTestTenant(db)).id
  const domain = `${uniqueId().toLowerCase()}.switch.test`
  claims.set(domain, tenantId)
  const admin = await createTestUser(db, { email: `admin@${domain}` })
  await linkUserToTenant(db, admin.id, tenantId, 'admin')
  return { tenantId, domain, admin }
}

const devLogin = (email: string) =>
  request('/auth/dev-login', { method: 'POST' }, { env, json: { email } })

describe('identityFor().signIn', () => {
  it('refuses an organisation where the plugin is off before writing anything, and signs in where it is on', async () => {
    const on = await claimedOrg()
    const off = await claimedOrg()
    await setSwitch(off.tenantId, false)

    const refusedEmail = `new-${uniqueId().toLowerCase()}@${off.domain}`
    const refused = await acs(refusedEmail, off.tenantId)
    expect(refused.status).toBe(302)
    expect(refused.headers.get('location')).toBe('/login?error=domain_unavailable')
    expect(sessionCookie(refused)).toBeUndefined()
    expect(await db.query.users.findFirst({ where: eq(users.email, refusedEmail) })).toBeUndefined()

    const accepted = await acs(`new-${uniqueId().toLowerCase()}@${on.domain}`, on.tenantId)
    expect(accepted.headers.get('location')).toBe('/')
    expect(sessionCookie(accepted)).toBeDefined()
  })
})

describe('ssoPolicy while the plugin is off', () => {
  it('drops the claim so the admin signs in another way, turns the plugin back on, and the claim holds again', async () => {
    const o = await claimedOrg()

    // On: SSO is required, so the kit's own methods refuse the address.
    const required = await devLogin(o.admin.email)
    expect(required.status).toBe(403)
    expect(await json(required)).toMatchObject({ code: 'sso_required' })
    expect((await requestSignInEmail(db, cfg, logger, { email: o.admin.email })).kind).toBe(
      'sso_required'
    )

    // Off for this organisation: the plugin cannot sign anybody in here, so its claim is dropped.
    await setSwitch(o.tenantId, false)
    expect((await acs(o.admin.email, o.tenantId)).headers.get('location')).toBe(
      '/login?error=domain_unavailable'
    )
    expect((await requestSignInEmail(db, cfg, logger, { email: o.admin.email })).kind).toBe(
      'magic_link'
    )
    const signedIn = await devLogin(o.admin.email)
    expect(signedIn.status).toBe(200)
    const cookie = sessionCookie(signedIn)
    expect(cookie).toBeDefined()

    // The admin turns it back on from that session.
    const turnedOn = await request(
      `/api/domain-grants/${PLUGIN}`,
      { method: 'PATCH', headers: { Cookie: cookie ?? '' } },
      { env, json: { enabled: true } }
    )
    expect(turnedOn.status).toBe(200)
    expect(await json(turnedOn)).toMatchObject({ domain: PLUGIN, enabled: true })

    expect((await devLogin(o.admin.email)).status).toBe(403)
    const viaPlugin = await acs(o.admin.email, o.tenantId)
    expect(viaPlugin.headers.get('location')).toBe('/')
    expect(sessionCookie(viaPlugin)).toBeDefined()
  })

  it('keeps a claim that names no organisation, which the switch cannot reach', async () => {
    const o = await claimedOrg()
    claims.set(o.domain, null)
    await setSwitch(o.tenantId, false)
    expect((await devLogin(o.admin.email)).status).toBe(403)
  })
})

describe('/auth/methods under TENANCY_MODE=single', () => {
  const singleEnv = createTestEnv({ TENANCY_MODE: 'single' })
  let singleId: string | undefined
  afterAll(async () => {
    if (singleId) {
      await db
        .delete(domainSettings)
        .where(and(eq(domainSettings.tenantId, singleId), eq(domainSettings.domain, PLUGIN)))
    }
  })

  const methodIds = async (e = singleEnv) =>
    (
      (
        await json<{ pluginMethods?: { id: string }[] }>(
          await request('/auth/methods', {}, { env: e })
        )
      ).pluginMethods ?? []
    ).map(m => m.id)

  it('leaves out the plugin’s method while it is off for THE tenant, and only then', async () => {
    const only = (await getSingleTenant(db)) ?? (await createTestTenant(db))
    singleId = only.id
    expect(await methodIds()).toContain(`${PLUGIN}:sso`)
    await setSwitch(only.id, false)
    expect(await methodIds()).not.toContain(`${PLUGIN}:sso`)
    // Under `multi` nobody is known yet: the method shows, and the sign-in refuses where it is off.
    expect(await methodIds(env)).toContain(`${PLUGIN}:sso`)
    await setSwitch(only.id, true)
    expect(await methodIds()).toContain(`${PLUGIN}:sso`)
  })
})
