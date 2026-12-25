// @vitest-isolate
// Replaces the app's SSO check with a fixture policy (vi.mock), so it needs its own registry.
/**
 * Signing in to a native app through the browser (`/auth/native`, `identity/sign-in/native-sign-in.ts`):
 * the code is single use, short, bound to the app that asked and to the browser session it came
 * from, and the session it buys is never better than the browser's. Over the real app with one
 * fixture plugin declaring native apps, as a deployment for many organisations with row-level
 * security enforced and as one for a single organisation without it.
 */
import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import {
  domainSettings,
  nativeSignInCodes,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { identityFor } from '@rocketflare/kit-sdk/identity'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  SESSION_COOKIE_NAME,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { hashToken } from '../../../src/crypto/internal/hash'
import { randomToken, toBase64Url } from '../../../src/crypto/internal/ids'
import { createRouter } from '../../../src/http/router'
import { applyIdentityEvent } from '../../../src/identity/idp/internal/idp-tenancy'
import { createSiteSession } from '../../../src/identity/sessions/internal/site-sessions'
import { pruneNativeSignInCodes } from '../../../src/identity/sign-in/native-sign-in'
import { kitUnits } from '../external-people-fixture'

const APP_LINK = 'https://app.acme.test/auth/done'
const SCHEME = 'acme-fixture://auth'
const DEV_SCHEME = 'acme-preview://auth'
const LOOPBACK = 'http://127.0.0.1/callback'
const NATIVE = 'native-fixture'
const SSO_DOMAIN = '@native-sso.test'

/** Runs once while a session is being checked: after it was read, before anything is written. */
const DURING = vi.hoisted(() => ({ check: null as null | (() => Promise<unknown>) }))

/** The fixture plugin's connection `conn-a` claims the domain. */
const SSO = vi.hoisted(() => ({
  shared: { id: 'native-fixture' },
  loginMethods: () => [
    { id: 'sso', label: 'Acme SSO', startPath: '/api/hooks/native-fixture/sso' },
  ],
  ssoPolicy: async (_db: unknown, email: string) => {
    const check = DURING.check
    DURING.check = null
    await check?.()
    return email.endsWith('@native-sso.test')
      ? { required: true as const, methodId: 'sso', connectionId: 'conn-a' }
      : null
  },
}))

vi.mock('@kit-app/units/sso', async () => {
  const { evaluateSsoPolicyForAll } = await import('../../../src/identity/sign-in/sso-policy')
  return {
    ssoDecisionFor: (sql: any, cfg: any, emails: any, logger: any) =>
      evaluateSsoPolicyForAll([SSO] as any, sql, cfg, emails, logger),
  }
})

const db = setupTestDatabase()

/** What a sign-in plugin does with an assertion its identity provider made. */
const signInRouter = createRouter()
signInRouter.post('/sign-in', async c => {
  const { email } = await c.req.json()
  return identityFor(c as never, NATIVE).signIn({
    subject: `sub-${email}`,
    email,
    emailVerified: true,
    linkByEmail: true,
    connectionId: 'conn-a',
  } as never)
})
const unit = {
  id: NATIVE,
  kind: 'plugin',
  ...SSO,
  shared: { id: NATIVE, label: 'Native' },
  publicMounts: [[`/api/hooks/${NATIVE}`, signInRouter]],
  nativeSignIn: [
    { name: 'Acme', redirectUri: APP_LINK },
    { name: 'Acme', redirectUri: SCHEME },
    { name: 'Acme Desktop', redirectUri: LOOPBACK },
    { name: 'Acme Preview', redirectUri: DEV_SCHEME, developmentOnly: true },
  ],
}
const app = createApp([...kitUnits(), unit] as never) as never
const appWithNone = createApp(kitUnits() as never) as never

const VERIFIER = 'v'.repeat(64)
const STATE = 's'.repeat(32)
const challengeOf = async (verifier: string) =>
  toBase64Url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  )

describe.each([
  { TENANCY_MODE: 'multi', TENANT_SCOPE_MODE: 'enforce' },
  { TENANCY_MODE: 'single', TENANT_SCOPE_MODE: 'off' },
] as const)('$TENANCY_MODE, row-level security $TENANT_SCOPE_MODE', mode => {
  const envWith = (vars: Record<string, unknown> = {}) =>
    createTestEnv({ ...mode, APP_ENV: 'production', ...vars } as never)
  const env = envWith()
  type Env = ReturnType<typeof createTestEnv>
  /** A fresh address for each request, so no test meets another's rate limit. */
  const ip = () => ({ 'CF-Connecting-IP': `ip-${uniqueId()}` })

  async function person(options: { role?: string; email?: string; tenantId?: string } = {}) {
    const tenantId = options.tenantId ?? (await createTestTenant(db)).id
    const user = await createTestUser(db, options.email ? { email: options.email } : {})
    await linkUserToTenant(db, user.id, tenantId, (options.role ?? 'member') as never)
    const token = await createTestSession(db, user.id, tenantId)
    return { user, tenantId, token, cookie: sessionCookieHeader(token) }
  }
  type Person = Awaited<ReturnType<typeof person>>
  const sessionRow = async (token: string) => {
    const [row] = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.tokenHash, await hashToken(token)))
    return row
  }

  async function start(
    query: Record<string, string>,
    headers: Record<string, string> = {},
    options: { app?: never; env?: Env } = {}
  ) {
    const full = { challenge: await challengeOf(VERIFIER), state: STATE, ...query }
    return request(
      `/auth/native?${new URLSearchParams(full)}`,
      { headers: { ...ip(), ...headers } },
      { app, env, ...options }
    )
  }
  const details = (p: Pick<Person, 'cookie'>, redirectUri = APP_LINK, e: Env = env) =>
    request(
      `/auth/native/request?${new URLSearchParams({ redirect_uri: redirectUri })}`,
      { headers: p.cookie },
      { app, env: e }
    )
  async function confirm(
    p: Person,
    body: Record<string, unknown> = {},
    { headers = {}, env: e = env }: { headers?: Record<string, string>; env?: Env } = {}
  ) {
    return request(
      '/auth/native/confirm',
      { method: 'POST', headers: { Origin: e.APP_URL, ...ip(), ...p.cookie, ...headers } },
      {
        app,
        env: e,
        json: {
          redirectUri: APP_LINK,
          challenge: await challengeOf(VERIFIER),
          state: STATE,
          userId: p.user.id,
          tenantId: p.tenantId,
          ...body,
        },
      }
    )
  }
  const redeem = (
    code: string,
    { verifier = VERIFIER, headers = {}, env: e = env } = {} as {
      verifier?: string
      headers?: Record<string, string>
      env?: Env
    }
  ) =>
    request(
      '/auth/native/redeem',
      { method: 'POST', headers: { ...ip(), ...headers } },
      { app, env: e, json: { code, verifier } }
    )
  const cookieOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`))
      ?.split(';')[0]
      ?.slice(SESSION_COOKIE_NAME.length + 1)

  async function codeFor(p: Person, e: Env = env) {
    const res = await confirm(p, {}, { env: e })
    expect(res.status, await res.clone().text()).toBe(200)
    const { redirectTo } = await json<{ redirectTo: string }>(res)
    return new URL(redirectTo).searchParams.get('code') as string
  }
  async function expectRefused(res: Response, status: number, code: string) {
    expect(await json(res)).toMatchObject({ statusCode: status, code })
    expect(res.status).toBe(status)
    expect(cookieOf(res)).toBeUndefined()
  }
  /** The same refusal on the page, on its "yes" and on redeeming a code minted before. */
  async function refusedEverywhere(
    p: Person,
    change: () => Promise<unknown>,
    status: number,
    code: string,
    e: Env = env
  ) {
    const minted = await codeFor(p)
    await change()
    await expectRefused(await redeem(minted, { env: e }), status, code)
    await expectRefused(await details(p, APP_LINK, e), status, code)
    await expectRefused(await confirm(p, {}, { env: e }), status, code)
  }

  describe('the hand-off', () => {
    it('signs the app in as the person, in the organisation shown, with a session of its own', async () => {
      const p = await person()
      const asked = await start({ redirect_uri: APP_LINK }, p.cookie)
      expect(asked.headers.get('location')).toMatch(/^\/native\/confirm\?/)
      expect(await json(await details(p))).toMatchObject({
        app: { name: 'Acme' },
        user: { id: p.user.id, email: p.user.email },
        tenant: { id: p.tenantId },
      })
      const yes = await confirm(p)
      expect(yes.headers.get('cache-control')).toBe('no-store')
      const target = new URL((await json<{ redirectTo: string }>(yes)).redirectTo)
      expect(`${target.origin}${target.pathname}`).toBe(APP_LINK)
      expect([...target.searchParams.keys()]).toEqual(['code', 'state'])
      expect(target.searchParams.get('state')).toBe(STATE)

      const res = await redeem(target.searchParams.get('code') as string)
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
      const token = cookieOf(res) as string
      expect(token).not.toBe(p.token)
      const session = await request(
        '/auth/session',
        { headers: sessionCookieHeader(token) },
        { app, env }
      )
      expect(await json(session)).toMatchObject({
        user: { id: p.user.id },
        tenant: { id: p.tenantId },
      })
      // Signing the browser out later leaves the app signed in, as any second device.
      await db.delete(userSessions).where(eq(userSessions.tokenHash, await hashToken(p.token)))
      expect(await sessionRow(token)).toBeDefined()
    })

    it('stores the code hashed, for 60 seconds, and logs neither it nor the token', async () => {
      const lines: string[] = []
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(m =>
        vi.spyOn(console, m).mockImplementation((...args) => void lines.push(JSON.stringify(args)))
      )
      const e = envWith({ LOG_LEVEL: 'debug' })
      const p = await person()
      const code = await codeFor(p, e)
      const [row] = await db
        .select()
        .from(nativeSignInCodes)
        .where(eq(nativeSignInCodes.codeHash, await hashToken(code)))
      expect(JSON.stringify(row)).not.toContain(code)
      const seconds = ((row?.expiresAt.getTime() ?? 0) - Date.now()) / 1000
      expect(seconds).toBeGreaterThan(50)
      expect(seconds).toBeLessThanOrEqual(60)
      const token = cookieOf(await redeem(code, { env: e })) as string
      for (const spy of spies) spy.mockRestore()
      expect(token).toBeTruthy()
      for (const secret of [code, token, VERIFIER]) expect(lines.join('\n')).not.toContain(secret)
    })

    it('always asks, also a person who said yes a moment ago', async () => {
      const p = await person()
      await redeem(await codeFor(p))
      const res = await start({ redirect_uri: APP_LINK }, p.cookie)
      expect(res.headers.get('location')).toMatch(/^\/native\/confirm\?/)
    })
  })

  describe('the code', () => {
    it('is used once', async () => {
      const code = await codeFor(await person())
      expect((await redeem(code)).status).toBe(204)
      await expectRefused(await redeem(code), 400, 'invalid_code')
    })

    it('signs one in when redeemed several times at once', async () => {
      const p = await person()
      const code = await codeFor(p)
      const answers = await Promise.all(Array.from({ length: 6 }, () => redeem(code)))
      expect(answers.map(r => r.status).sort()).toEqual([204, 400, 400, 400, 400, 400])
      const rows = await db.select().from(userSessions).where(eq(userSessions.userId, p.user.id))
      expect(rows).toHaveLength(2)
    })

    it('expires, and the nightly prune removes it', async () => {
      const code = await codeFor(await person())
      const mine = eq(nativeSignInCodes.codeHash, await hashToken(code))
      const live = await codeFor(await person())
      await db
        .update(nativeSignInCodes)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(mine)
      await pruneNativeSignInCodes(db)
      expect(await db.select().from(nativeSignInCodes).where(mine)).toHaveLength(0)
      expect((await redeem(live)).status).toBe(204)

      const late = await codeFor(await person())
      await db
        .update(nativeSignInCodes)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(nativeSignInCodes.codeHash, await hashToken(late)))
      await expectRefused(await redeem(late), 400, 'invalid_code')
    })

    it('a wrong verifier is refused and uses it up', async () => {
      const code = await codeFor(await person())
      await expectRefused(await redeem(code, { verifier: 'w'.repeat(64) }), 400, 'invalid_code')
      await expectRefused(await redeem(code), 400, 'invalid_code')
    })

    it('an unknown code is refused like any other', async () => {
      await expectRefused(await redeem(randomToken(32)), 400, 'invalid_code')
    })
  })

  describe('the redirect URI', () => {
    it.each([
      ['another host', 'https://evil.test/auth/done'],
      ['a longer path', `${APP_LINK}/more`],
      ['a trailing slash', `${APP_LINK}/`],
      ['a prefix', APP_LINK.slice(0, -1)],
      ['another case', APP_LINK.replace('acme', 'ACME')],
      ['a path in another case', APP_LINK.replace('done', 'Done')],
      ['a user before the host', APP_LINK.replace('https://', 'https://app.acme.test@')],
      ['a look-alike host', 'https://app.acme.test.evil.test/auth/done'],
      ['a port', APP_LINK.replace('.test/', '.test:8443/')],
      ['the default port', APP_LINK.replace('.test/', '.test:443/')],
      ['a query', `${APP_LINK}?next=1`],
      ['a fragment', `${APP_LINK}#x`],
      ['http', APP_LINK.replace('https', 'http')],
      ['a dot segment', APP_LINK.replace('/auth', '/x/../auth')],
      ['a longer scheme name', `${SCHEME}x`],
      ['a scheme with a slash', `${SCHEME}/`],
      ['a loopback with no port', LOOPBACK],
      ['a loopback on localhost', 'http://localhost:9000/callback'],
      ['a loopback path', 'http://127.0.0.1:9000/callback/x'],
      ['a loopback look-alike', 'http://127.0.0.1:9000@evil.test/callback'],
      ['a loopback port out of range', 'http://127.0.0.1:70000/callback'],
      ['nothing', ''],
    ])('%s is refused, before anyone is asked to sign in', async (_what, redirect_uri) => {
      const p = await person()
      await expectRefused(await start({ redirect_uri }), 400, 'invalid_redirect_uri')
      await expectRefused(await details(p, redirect_uri), 400, 'invalid_redirect_uri')
      await expectRefused(
        await confirm(p, { redirectUri: redirect_uri }),
        400,
        'invalid_redirect_uri'
      )
    })

    it.each([SCHEME, 'http://127.0.0.1:9000/callback', 'http://127.0.0.1:65535/callback'])(
      '%s is taken',
      async redirectUri => {
        const p = await person()
        const { redirectTo } = await json<{ redirectTo: string }>(await confirm(p, { redirectUri }))
        expect(redirectTo.startsWith(`${redirectUri}?code=`)).toBe(true)
        expect((await redeem(new URL(redirectTo).searchParams.get('code') as string)).status).toBe(
          204
        )
      }
    )

    it('a development-only app counts only where APP_ENV is set to development', async () => {
      const p = await person()
      const development = envWith({ APP_ENV: 'development' })
      const res = await confirm(p, { redirectUri: DEV_SCHEME }, { env: development })
      expect(res.status).toBe(200)
      const { redirectTo } = await json<{ redirectTo: string }>(res)
      const code = new URL(redirectTo).searchParams.get('code') as string

      const unset = envWith()
      ;(unset as { APP_ENV?: string }).APP_ENV = undefined
      for (const e of [env, envWith({ APP_ENV: 'staging' }), unset]) {
        const query = { redirect_uri: DEV_SCHEME }
        await expectRefused(await start(query, {}, { env: e }), 400, 'invalid_redirect_uri')
        await expectRefused(
          await confirm(p, { redirectUri: DEV_SCHEME }, { env: e }),
          400,
          'invalid_redirect_uri'
        )
      }
      // Minted where it counted, redeemed where it does not.
      await expectRefused(await redeem(code), 400, 'invalid_code')
    })

    it('with no app declared every route is 404', async () => {
      const p = await person()
      const none = { app: appWithNone, env }
      const post = { method: 'POST', headers: { ...ip(), ...p.cookie, Origin: env.APP_URL } }
      const ids = { userId: p.user.id, tenantId: p.tenantId }
      const query = new URLSearchParams({ redirect_uri: APP_LINK })
      const challenge = await challengeOf(VERIFIER)
      for (const res of [
        await start({ redirect_uri: APP_LINK }, {}, none),
        await request(`/auth/native/request?${query}`, { headers: p.cookie }, none),
        await request('/auth/native/confirm', post, {
          ...none,
          json: { redirectUri: APP_LINK, challenge, state: STATE, ...ids },
        }),
        await request('/auth/native/redeem', post, {
          ...none,
          json: { code: randomToken(32), verifier: VERIFIER },
        }),
      ]) {
        await expectRefused(res, 404, 'not_found')
      }
    })
  })

  describe('where the browser goes', () => {
    it('signed out: to sign-in, whose return path is the whole request', async () => {
      const res = await start({ redirect_uri: SCHEME })
      const to = new URL(res.headers.get('location') ?? '', 'https://x.test')
      expect(to.pathname).toBe('/login')
      const back = new URL(to.searchParams.get('returnUrl') ?? '', 'https://x.test')
      expect(back.pathname).toBe('/auth/native')
      expect(Object.fromEntries(back.searchParams)).toEqual({
        redirect_uri: SCHEME,
        challenge: await challengeOf(VERIFIER),
        state: STATE,
      })
      // Another browser, signed in since, goes on from that path alone.
      const p = await person()
      const again = await request(
        `${back.pathname}${back.search}`,
        { headers: p.cookie },
        { app, env }
      )
      expect(again.headers.get('location')).toMatch(/^\/native\/confirm\?/)
    })

    it('a malformed challenge or state is refused first', async () => {
      const query = { redirect_uri: APP_LINK }
      await expectRefused(await start({ ...query, challenge: 'short' }), 400, 'validation_failed')
      await expectRefused(await start({ ...query, state: 'short' }), 400, 'validation_failed')
    })

    it('no organisation: to choose one (single mode: home), and nothing is minted', async () => {
      const user = await createTestUser(db)
      const token = await createTestSession(db, user.id, null)
      const cookie = sessionCookieHeader(token)
      const res = await start({ redirect_uri: APP_LINK }, cookie)
      const location = res.headers.get('location') ?? ''
      if (mode.TENANCY_MODE === 'single') expect(location).toBe('/')
      else expect(location).toMatch(/^\/select-tenant\?returnUrl=%2Fauth%2Fnative%3F/)
      await expectRefused(await details({ cookie }), 403, 'no_tenant')
    })

    it('a suspended organisation: to the page that says so', async () => {
      const p = await person()
      await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, p.tenantId))
      const res = await start({ redirect_uri: APP_LINK }, p.cookie)
      expect(res.headers.get('location')).toMatch(/^\/select-tenant\?returnUrl=/)
    })

    it('a blocked person: to sign-in, which says so', async () => {
      const p = await person()
      await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, p.user.id))
      const res = await start({ redirect_uri: APP_LINK }, p.cookie)
      expect(res.headers.get('location')).toBe('/login?error=blocked')
    })
  })

  describe('who is not handed on', () => {
    it('a blocked person', async () => {
      const p = await person()
      const block = () =>
        db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, p.user.id))
      await refusedEverywhere(p, block, 403, 'blocked')
    })

    it('a member of a suspended organisation', async () => {
      const p = await person()
      const suspend = () =>
        db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, p.tenantId))
      await refusedEverywhere(p, suspend, 403, 'tenant_suspended')
    })

    it('an address outside ALLOWED_EMAIL_DOMAINS', async () => {
      const p = await person()
      const fenced = envWith({ ALLOWED_EMAIL_DOMAINS: 'elsewhere.test' })
      await refusedEverywhere(p, async () => {}, 403, 'email_domain_not_allowed', fenced)
    })

    it('somebody visiting the organisation as support', async () => {
      const p = await person()
      const visit = () =>
        db.update(tenantUsers).set({ role: 'support' }).where(eq(tenantUsers.userId, p.user.id))
      await refusedEverywhere(p, visit, 403, 'acting_session')
    })

    it('an external role', async () => {
      const p = await person()
      const change = () =>
        db
          .update(tenantUsers)
          .set({ role: 'fixturePartner' as never })
          .where(eq(tenantUsers.userId, p.user.id))
      await refusedEverywhere(p, change, 403, 'role_confined')
      const res = await start({ redirect_uri: APP_LINK }, p.cookie)
      expect(res.headers.get('location')).toMatch(/^\/native\/confirm\?/)
    })

    it('an organisation that turned the unit off', async () => {
      const p = await person()
      const off = () =>
        db
          .insert(domainSettings)
          .values({ tenantId: p.tenantId, domain: NATIVE, enabled: false } as never)
      await refusedEverywhere(p, off, 404, 'domain_unavailable')
    })

    it('a member who has left between yes and redeem', async () => {
      const p = await person()
      const code = await codeFor(p)
      await db.delete(tenantUsers).where(eq(tenantUsers.userId, p.user.id))
      await expectRefused(await redeem(code), 403, 'no_tenant')
    })

    it('a browser that signed out, or whose session ended, between yes and redeem', async () => {
      const p = await person()
      const code = await codeFor(p)
      await request(
        '/auth/logout',
        { method: 'POST', headers: { ...p.cookie, Origin: env.APP_URL } },
        { app, env }
      )
      await expectRefused(await redeem(code), 400, 'invalid_code')

      const q = await person()
      const other = await codeFor(q)
      await db
        .update(userSessions)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(userSessions.userId, q.user.id))
      await expectRefused(await redeem(other), 400, 'invalid_code')
    })

    it('a deleted person', async () => {
      const p = await person()
      const code = await codeFor(p)
      await db.delete(users).where(eq(users.id, p.user.id))
      await expectRefused(await redeem(code), 400, 'invalid_code')
    })

    it('nobody signed in, an API key, or a visitor of a public site', async () => {
      const p = await person()
      const { key } = await createTestApiKey(db, p.tenantId, p.user.id)
      const site = await createSiteSession(db, {
        userId: p.user.id,
        tenantId: p.tenantId,
        host: 'site.x.test',
        ip: null,
        userAgent: null,
      })
      for (const headers of [
        { Cookie: '' },
        bearerHeader(key),
        sessionCookieHeader(site?.token as string),
        { Cookie: `__Host-visitor=${site?.token}` },
      ]) {
        await expectRefused(await confirm({ ...p, cookie: headers as never }), 401, 'unauthorized')
      }
      // A code that names a site session buys nothing either.
      const code = randomToken(32)
      const [row] = await db
        .select()
        .from(userSessions)
        .where(eq(userSessions.siteHost, 'site.x.test'))
      await db.insert(nativeSignInCodes).values({
        codeHash: await hashToken(code),
        challenge: await challengeOf(VERIFIER),
        redirectUri: APP_LINK,
        sessionId: row?.id as string,
        selectedTenantId: p.tenantId,
        expiresAt: new Date(Date.now() + 30_000),
      })
      await expectRefused(await redeem(code), 400, 'invalid_code')
    })
  })

  describe('sessions ended while a request is being checked', () => {
    const endAll = (p: Person) => () =>
      db.delete(userSessions).where(eq(userSessions.userId, p.user.id))
    const sessionsOf = (p: Person) =>
      db.select().from(userSessions).where(eq(userSessions.userId, p.user.id))

    it('redeem leaves no session and sets no cookie', async () => {
      const p = await person()
      const code = await codeFor(p)
      DURING.check = endAll(p)
      const res = await redeem(code)
      expect(res.headers.getSetCookie()).toEqual([])
      await expectRefused(res, 400, 'invalid_code')
      expect(await sessionsOf(p)).toHaveLength(0)
    })

    it('redeem waits for a delete that has not committed', async () => {
      const p = await person()
      const code = await codeFor(p)
      let ending: Promise<unknown> = Promise.resolve()
      DURING.check = () =>
        new Promise<void>(started => {
          ending = db.transaction(async tx => {
            await tx.delete(userSessions).where(eq(userSessions.userId, p.user.id))
            started()
            await new Promise(resolve => setTimeout(resolve, 400))
          })
        })
      const res = await redeem(code)
      await ending
      await expectRefused(res, 400, 'invalid_code')
      expect(await sessionsOf(p)).toHaveLength(0)
    })

    it('confirm answers as signed out', async () => {
      const p = await person()
      DURING.check = endAll(p)
      await expectRefused(await confirm(p), 401, 'unauthorized')
    })
  })

  describe('what the page showed', () => {
    it('another account or organisation since is refused, not handed over', async () => {
      const p = await person()
      const other = await person()
      await expectRefused(await confirm(p, { userId: other.user.id }), 409, 'session_changed')
      await expectRefused(await confirm(p, { tenantId: other.tenantId }), 409, 'session_changed')
    })

    it('the app gets the organisation that was shown, whatever the browser selects later', async () => {
      const p = await person()
      const second = await createTestTenant(db)
      await linkUserToTenant(db, p.user.id, second.id, 'owner')
      const code = await codeFor(p)
      await db
        .update(userSessions)
        .set({ selectedTenantId: second.id })
        .where(eq(userSessions.userId, p.user.id))
      const token = cookieOf(await redeem(code)) as string
      expect((await sessionRow(token))?.selectedTenantId).toBe(p.tenantId)
    })
  })

  describe('single sign-on', () => {
    const address = () => `p-${uniqueId().toLowerCase()}${SSO_DOMAIN}`
    async function signedInWithSso() {
      const tenantId = (await createTestTenant(db)).id
      const email = address()
      const user = await createTestUser(db, { email })
      await linkUserToTenant(db, user.id, tenantId, 'member')
      const res = await request(
        `/api/hooks/${NATIVE}/sign-in`,
        { method: 'POST', headers: ip() },
        { app, env, json: { email } }
      )
      expect(res.status, await res.clone().text()).toBe(302)
      expect(res.headers.get('location')).toBe('/')
      const token = cookieOf(res) as string
      return { user, tenantId, token, cookie: sessionCookieHeader(token) } as Person
    }

    it('a browser that did not sign in with it is refused, naming the method', async () => {
      const p = await person({ email: address() })
      const res = await confirm(p)
      expect(await json(res.clone())).toMatchObject({ details: { method: `${NATIVE}:sso` } })
      await expectRefused(res, 403, 'sso_required')
    })

    it('one that did is handed on, and the new session can be handed on in turn', async () => {
      const p = await signedInWithSso()
      const token = cookieOf(await redeem(await codeFor(p))) as string
      expect(await sessionRow(token)).toMatchObject({
        ssoPluginId: NATIVE,
        ssoConnectionId: 'conn-a',
      })
      const again = { ...p, token, cookie: sessionCookieHeader(token) }
      expect((await redeem(await codeFor(again))).status).toBe(204)
    })

    it('a session from another connection of the same plugin is refused', async () => {
      const p = await signedInWithSso()
      await db
        .update(userSessions)
        .set({ ssoConnectionId: 'conn-b' })
        .where(eq(userSessions.userId, p.user.id))
      await expectRefused(await confirm(p), 403, 'sso_required')
    })

    it('a rule that arrives between yes and redeem is applied', async () => {
      const p = await person()
      const code = await codeFor(p)
      await db.update(users).set({ email: address() }).where(eq(users.id, p.user.id))
      await expectRefused(await redeem(code), 403, 'sso_required')
    })
  })

  describe('how long the session may last', () => {
    const DAY = 24 * 60 * 60 * 1000
    const managed = () =>
      envWith({
        OIDC_ISSUER: 'https://idp.test/realms/acme',
        OIDC_CLIENT_ID: 'client',
        OIDC_CLIENT_SECRET: 'test-oidc-client-secret',
        OIDC_MANAGED_TENANCY: 'true',
        OIDC_SESSION_MAX_AGE_DAYS: '2',
      })
    const setSession = (p: Person, set: Partial<typeof userSessions.$inferInsert>) =>
      db.update(userSessions).set(set).where(eq(userSessions.userId, p.user.id))

    it("ends by the browser session's own bound", async () => {
      const p = await person()
      const bound = new Date(Date.now() + 5 * 60 * 60 * 1000)
      await setSession(p, { maxExpiresAt: bound })
      for (const e of mode.TENANCY_MODE === 'multi' ? [env, managed()] : [env]) {
        const row = await sessionRow(
          cookieOf(await redeem(await codeFor(p, e), { env: e })) as string
        )
        expect(row?.maxExpiresAt?.getTime()).toBe(bound.getTime())
        expect(row?.expiresAt.getTime()).toBeLessThanOrEqual(bound.getTime())
      }
    })

    // Managed tenancy is for many organisations only.
    it.runIf(mode.TENANCY_MODE === 'multi')(
      'counts from the start of a session older than managed tenancy, and refuses one past it',
      async () => {
        const p = await person()
        const e = managed()
        const createdAt = new Date(Date.now() - DAY)
        await setSession(p, { createdAt, maxExpiresAt: null })
        const code = await codeFor(p, e)
        const row = await sessionRow(cookieOf(await redeem(code, { env: e })) as string)
        expect(row?.maxExpiresAt?.getTime()).toBe(createdAt.getTime() + 2 * DAY)

        const q = await person()
        const early = await codeFor(q, e)
        await setSession(q, { createdAt: new Date(Date.now() - 3 * DAY), maxExpiresAt: null })
        await expectRefused(await redeem(early, { env: e }), 403, 'sign_in_again')
        await expectRefused(await confirm(q, {}, { env: e }), 403, 'sign_in_again')
      }
    )

    it.runIf(mode.TENANCY_MODE === 'multi')(
      'counts from the sign-in for a session handed on before managed tenancy, too',
      async () => {
        const p = await person()
        await setSession(p, { createdAt: new Date(Date.now() - 10 * DAY) })
        const token = cookieOf(await redeem(await codeFor(p))) as string
        const handed = { ...p, token, cookie: sessionCookieHeader(token) }
        const e = managed()
        await expectRefused(await confirm(handed, {}, { env: e }), 403, 'sign_in_again')
      }
    )

    it.runIf(mode.TENANCY_MODE === 'multi')(
      'a suspension by the issuer that arrives late ends it with the browser',
      async () => {
        const e = managed()
        const p = await person()
        const other = await person()
        for (const who of [p, other]) {
          await setSession(who, {
            createdAt: new Date(Date.now() - DAY),
            maxExpiresAt: new Date(Date.now() + DAY),
          })
        }
        await redeem(await codeFor(p, e), { env: e })
        const left = (who: Person) =>
          db.select().from(userSessions).where(eq(userSessions.userId, who.user.id))
        expect(await left(p)).toHaveLength(2)
        // Not handed on: what the event did before any of this.
        for (const who of [p, other]) {
          await applyIdentityEvent(db as never, loadConfig(e) as never, { units: kitUnits() }, {
            id: uniqueId(),
            type: 'person.suspended',
            occurredAt: new Date(Date.now() - 10 * 60_000).toISOString(),
            data: { personId: 'x', email: who.user.email },
          } as never)
          expect(await left(who)).toHaveLength(0)
        }
      }
    )

    it('has no bound where the browser had none', async () => {
      const row = await sessionRow(cookieOf(await redeem(await codeFor(await person()))) as string)
      expect(row?.maxExpiresAt).toBeNull()
    })
  })

  describe('requests from elsewhere', () => {
    it("another site's page can neither say yes nor redeem", async () => {
      const p = await person()
      for (const Origin of ['https://evil.test', 'null']) {
        await expectRefused(await confirm(p, {}, { headers: { Origin } }), 403, 'csrf_failed')
        // No cookie: signing a stranger's browser in to the attacker's account.
        const code = await codeFor(p)
        await expectRefused(await redeem(code, { headers: { Origin } }), 403, 'csrf_failed')
      }
    })

    it('a Bearer header does not take the check off the yes', async () => {
      const headers = { Origin: 'https://evil.test', Authorization: 'Bearer x' }
      await expectRefused(await confirm(await person(), {}, { headers }), 403, 'csrf_failed')
    })

    it('redeeming is limited for one address, in a bucket of its own', async () => {
      const from = ip()
      let last = 0
      let allowed = 0
      for (let i = 0; i < 61; i++) {
        last = (await redeem(randomToken(32), { headers: from })).status
        if (last === 400) allowed++
      }
      expect(allowed).toBe(60)
      expect(last).toBe(429)
    })
  })
})
