/**
 * Generic OAuth router: start sets the single `oauth_state` cookie and redirects to the
 * provider; the callback validates state, exchanges the code (stubbed token endpoint), fetches the
 * profile (stubbed fetch), links/creates the user under sign-up gating and sets the session cookie.
 */

import { oauthProviders, users } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { generateKeyPair, type JWTPayload, SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decrypt } from '../../src/identity/providers/internal/oauth-encryption'
import { OAUTH_STATE_COOKIE_NAME, SESSION_COOKIE_NAME } from '../../src/identity/sessions/cookies'

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

interface Profile {
  sub: string
  email: string
  email_verified?: boolean
  name?: string
  picture?: string
  /** Google's Workspace domain; absent for a consumer account. */
  hd?: string
}

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const ENTRA = 'https://login.microsoftonline.com'
const ENTRA_DISCOVERY = {
  issuer: `${ENTRA}/{tenantid}/v2.0`,
  authorization_endpoint: `${ENTRA}/common/oauth2/v2.0/authorize`,
  token_endpoint: `${ENTRA}/common/oauth2/v2.0/token`,
  jwks_uri: `${ENTRA}/common/discovery/v2.0/keys`,
  id_token_signing_alg_values_supported: ['RS256'],
}

let profile: Profile
/** The token endpoint's answer to the next exchange; null = a normal token response. */
let tokenFailure: (() => Response) | null
/** Claims of the `id_token` the next token response carries; null = no `id_token`. */
let idTokenClaims: JWTPayload | null
/** The Microsoft directory does not list the address's domain: a personal account's sign-in name. */
let msDomainUnverified = false
let tokenRequests: Array<{ url: string; authorization: string | null; body: URLSearchParams }>
const realFetch = globalThis.fetch
const signingKey = await generateKeyPair('RS256')

function entraIdToken(tenant: { iss: string; tid: string }): JWTPayload {
  const now = Math.floor(Date.now() / 1000)
  return {
    ...tenant,
    aud: createTestEnv().MICROSOFT_CLIENT_ID,
    sub: `entra-${uniqueId()}`,
    iat: now,
    exp: now + 300,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function tokenResponse(req: Request): Promise<Response> {
  const body = new URLSearchParams(await req.text())
  tokenRequests.push({ url: req.url, authorization: req.headers.get('authorization'), body })
  const code = body.get('code') ?? ''
  if (tokenFailure) return tokenFailure()
  if (code === 'bad-code') return jsonResponse({ error: 'invalid_grant' }, 400)
  const idToken = idTokenClaims
    ? await new SignJWT(idTokenClaims)
        .setProtectedHeader({ alg: 'RS256' })
        .sign(signingKey.privateKey)
    : undefined
  return jsonResponse({
    access_token: `access-${code}`,
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: 'refresh-token',
    id_token: idToken,
  })
}

beforeEach(() => {
  tokenFailure = null
  msDomainUnverified = false
  idTokenClaims = null
  tokenRequests = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init)
    const url = req.url
    if (url === GOOGLE_TOKEN_ENDPOINT || url === ENTRA_DISCOVERY.token_endpoint) {
      return tokenResponse(req)
    }
    if (url === `${ENTRA}/common/v2.0/.well-known/openid-configuration`) {
      return jsonResponse(ENTRA_DISCOVERY)
    }
    if (url.startsWith('https://openidconnect.googleapis.com/')) {
      return new Response(JSON.stringify(profile), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.startsWith('https://graph.microsoft.com/v1.0/organization')) {
      const domain = msDomainUnverified
        ? 'contoso.invalid'
        : profile.email.slice(profile.email.indexOf('@') + 1)
      return jsonResponse({ value: [{ verifiedDomains: [{ name: domain }] }] })
    }
    if (url.startsWith('https://graph.microsoft.com/')) {
      return new Response(
        JSON.stringify({
          id: profile.sub,
          displayName: profile.name ?? null,
          mail: profile.email,
          userPrincipalName: profile.email,
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }
    return realFetch(input, init)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function cookieValue(res: Response, name: string): string | undefined {
  return res.headers
    .getSetCookie()
    .find(c => c.startsWith(`${name}=`))
    ?.split(';')[0]
    ?.slice(name.length + 1)
}

function location(res: Response): URL {
  return new URL(res.headers.get('location') ?? '', 'http://localhost:3001')
}

async function start(provider = 'google', env = createTestEnv(), query = '') {
  const res = await request(`/auth/${provider}${query}`, {}, { env })
  expect(res.status).toBe(302)
  const flowCookie = cookieValue(res, OAUTH_STATE_COOKIE_NAME) as string
  expect(flowCookie).toBeTruthy()
  const state = location(res).searchParams.get('state') as string
  return { flowCookie, state, env }
}

async function callback(
  provider: string,
  flow: { flowCookie: string; state: string; env: ReturnType<typeof createTestEnv> },
  overrides: { code?: string; state?: string; cookie?: string } = {}
) {
  const params = new URLSearchParams({
    code: overrides.code ?? 'good-code',
    state: overrides.state ?? flow.state,
  })
  const cookie = overrides.cookie ?? `${OAUTH_STATE_COOKIE_NAME}=${flow.flowCookie}`
  return request(
    `/auth/${provider}/callback?${params}`,
    { headers: { Cookie: cookie } },
    { env: flow.env }
  )
}

describe('GET /auth/:provider', () => {
  it('redirects to the provider with state + PKCE and sets ONE oauth_state cookie', async () => {
    const res = await request('/auth/google')
    expect(res.status).toBe(302)
    const target = location(res)
    expect(target.hostname).toBe('accounts.google.com')
    expect(target.searchParams.get('code_challenge')).toBeTruthy()
    const cookies = res.headers.getSetCookie()
    expect(cookies.filter(c => c.startsWith(`${OAUTH_STATE_COOKIE_NAME}=`))).toHaveLength(1)
    expect(cookies[0]).toContain('HttpOnly')
    expect(cookies[0]).toContain('SameSite=Lax')
  })

  it('404 envelope for an unknown provider', async () => {
    const res = await request('/auth/facebook')
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ statusCode: 404, code: 'not_found' })
  })

  it('404 for a provider without credentials', async () => {
    const env = createTestEnv({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' })
    expect((await request('/auth/google', {}, { env })).status).toBe(404)
    expect((await request('/auth/microsoft', {}, { env })).status).toBe(302)
  })

  it('503 oauth_encryption_key_missing when OAUTH_ENCRYPTION_KEY is unset', async () => {
    const env = createTestEnv({ OAUTH_ENCRYPTION_KEY: '' })
    const res = await request('/auth/google', {}, { env })
    expect(res.status).toBe(503)
    expect(await json(res)).toMatchObject({ code: 'oauth_encryption_key_missing' })
  })
})

describe('GET /auth/:provider/callback', () => {
  it('links an existing user by verified email, encrypts tokens, sets the session cookie', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    profile = {
      sub: `sub_${uniqueId()}`,
      email: user.email.toUpperCase(),
      email_verified: true,
      name: 'G User',
      picture: 'https://img.test/a.png',
    }
    const flow = await start()
    const res = await callback('google', flow)
    expect(res.status).toBe(302)
    expect(location(res).pathname).toBe('/')
    const token = cookieValue(res, SESSION_COOKIE_NAME) as string
    expect(token).toBeTruthy()
    // the flow cookie is cleared
    expect(
      res.headers
        .getSetCookie()
        .some(
          c =>
            c.startsWith(`${OAUTH_STATE_COOKIE_NAME}=;`) || /__Host-oauth_state=.*Max-Age=0/.test(c)
        )
    ).toBe(true)
    const session = await json<{ user: { id: string }; tenant: { id: string } }>(
      await request('/auth/session', { headers: sessionCookieHeader(token) })
    )
    expect(session.user.id).toBe(user.id)
    expect(session.tenant.id).toBe(tenant.id)
    const [link] = await db
      .select()
      .from(oauthProviders)
      .where(eq(oauthProviders.providerUserId, profile.sub))
    expect(link?.userId).toBe(user.id)
    expect(link?.accessTokenEnc).not.toContain('access-good-code')
    expect(
      await decrypt(link?.accessTokenEnc as string, process.env.OAUTH_ENCRYPTION_KEY as string)
    ).toBe('access-good-code')
    expect(link?.refreshTokenEnc).toBeTruthy()
  })

  it('a second login with the same provider subject resolves the same user (no email lookup)', async () => {
    const user = await createTestUser(db)
    profile = { sub: `sub_${uniqueId()}`, email: user.email, email_verified: true }
    await callback('google', await start())
    // Change the asserted email: the link by subject must still win.
    profile = { ...profile, email: `changed_${uniqueId().toLowerCase()}@example.test` }
    const res = await callback('google', await start())
    const token = cookieValue(res, SESSION_COOKIE_NAME) as string
    const session = await json<{ user: { id: string } }>(
      await request('/auth/session', { headers: sessionCookieHeader(token) })
    )
    expect(session.user.id).toBe(user.id)
    expect(await db.select().from(users).where(eq(users.email, profile.email))).toHaveLength(0)
  })

  it('state mismatch → /login?error=oauth_state_mismatch', async () => {
    profile = { sub: 'x', email: 'x@example.test', email_verified: true }
    const flow = await start()
    const res = await callback('google', flow, { state: 'forged' })
    expect(location(res).searchParams.get('error')).toBe('oauth_state_mismatch')
  })

  it('callback for a different provider than the cookie → oauth_state_mismatch', async () => {
    profile = { sub: 'x', email: 'x@example.test', email_verified: true }
    const flow = await start('google')
    const res = await callback('microsoft', flow)
    expect(location(res).searchParams.get('error')).toBe('oauth_state_mismatch')
  })

  it('missing cookie → oauth_state_mismatch; provider error → oauth_failed; bad code → oauth_failed', async () => {
    profile = { sub: 'x', email: 'x@example.test', email_verified: true }
    const flow = await start()
    expect(location(await callback('google', flow, { cookie: '' })).searchParams.get('error')).toBe(
      'oauth_state_mismatch'
    )
    const err = await request(`/auth/google/callback?error=access_denied&state=${flow.state}`, {
      headers: { Cookie: `${OAUTH_STATE_COOKIE_NAME}=${flow.flowCookie}` },
    })
    expect(location(err).searchParams.get('error')).toBe('oauth_failed')
    const flow2 = await start()
    expect(
      location(await callback('google', flow2, { code: 'bad-code' })).searchParams.get('error')
    ).toBe('oauth_failed')
  })

  it('email_verified === false is refused', async () => {
    const user = await createTestUser(db)
    profile = { sub: `sub_${uniqueId()}`, email: user.email, email_verified: false }
    const res = await callback('google', await start())
    expect(location(res).searchParams.get('error')).toBe('email_unverified')
    expect(
      await db.select().from(oauthProviders).where(eq(oauthProviders.providerUserId, profile.sub))
    ).toHaveLength(0)
  })

  it('email_verified === false: an identity already linked still signs in to its account', async () => {
    const user = await createTestUser(db)
    profile = { sub: `sub_${uniqueId()}`, email: user.email, email_verified: true }
    expect(location(await callback('google', await start())).pathname).toBe('/')
    profile = { ...profile, email_verified: false }
    const res = await callback('google', await start())
    expect(location(res).pathname).toBe('/')
    const token = cookieValue(res, SESSION_COOKIE_NAME) as string
    const session = await json<{ user: { id: string } }>(
      await request('/auth/session', { headers: sessionCookieHeader(token) })
    )
    expect(session.user.id).toBe(user.id)
  })

  it('new user under invite_only → not_invited; under open → created with a workspace', async () => {
    profile = {
      sub: `sub_${uniqueId()}`,
      email: `oauth_new_${uniqueId().toLowerCase()}@example.test`,
      email_verified: true,
      name: 'New Person',
    }
    const denied = await callback('google', await start())
    expect(location(denied).searchParams.get('error')).toBe('not_invited')

    const env = createTestEnv({ SIGNUP_MODE: 'open' })
    const res = await callback('google', await start('google', env))
    expect(location(res).pathname).toBe('/')
    const token = cookieValue(res, SESSION_COOKIE_NAME) as string
    const session = await json<{ user: { name: string; email: string }; tenant: { role: string } }>(
      await request('/auth/session', { headers: sessionCookieHeader(token) }, { env })
    )
    expect(session.user).toMatchObject({ name: 'New Person', email: profile.email })
    expect(session.tenant.role).toBe('owner')
  })

  it('microsoft: profile from Graph, UPN on a verified domain → linked by email', async () => {
    const user = await createTestUser(db)
    profile = { sub: `ms_${uniqueId()}`, email: user.email, name: 'MS User' }
    const res = await callback('microsoft', await start('microsoft'))
    expect(location(res).pathname).toBe('/')
    const [link] = await db
      .select()
      .from(oauthProviders)
      .where(eq(oauthProviders.providerUserId, profile.sub))
    expect(link).toMatchObject({ provider: 'microsoft', userId: user.id })
  })

  it("microsoft (common): an id_token from the person's own tenant is accepted", async () => {
    const user = await createTestUser(db)
    profile = { sub: `ms_${uniqueId()}`, email: user.email }
    const tid = '72f988bf-86f1-41af-91ab-2d7cd011db47'
    idTokenClaims = entraIdToken({ iss: `${ENTRA}/${tid}/v2.0`, tid })
    const res = await callback('microsoft', await start('microsoft'))
    expect(location(res).pathname).toBe('/')
    expect(cookieValue(res, SESSION_COOKIE_NAME)).toBeTruthy()
  })

  it('microsoft: the code exchange uses HTTP Basic, no secret in the body', async () => {
    const user = await createTestUser(db)
    profile = { sub: `microsoft_${uniqueId()}`, email: user.email, email_verified: true }
    await callback('microsoft', await start('microsoft'))
    const exchange = tokenRequests.find(r => r.url === ENTRA_DISCOVERY.token_endpoint)
    expect(exchange?.authorization).toMatch(/^Basic /)
    expect(exchange?.body.get('client_secret')).toBeNull()
  })

  it('google: the code exchange sends id and secret in the body, never as Basic', async () => {
    const user = await createTestUser(db)
    profile = { sub: `google_${uniqueId()}`, email: user.email, email_verified: true }
    await callback('google', await start('google'))
    const exchange = tokenRequests.find(r => r.url === GOOGLE_TOKEN_ENDPOINT)
    expect(exchange?.authorization).toBeNull()
    expect(exchange?.body.get('client_id')).toBe('test_google_client_id')
    expect(exchange?.body.get('client_secret')).toBe('test_google_client_secret')
  })

  it('microsoft: an id_token whose iss names a tenant other than its tid is refused', async () => {
    const user = await createTestUser(db)
    profile = { sub: `ms_${uniqueId()}`, email: user.email }
    idTokenClaims = entraIdToken({
      iss: `${ENTRA}/72f988bf-86f1-41af-91ab-2d7cd011db47/v2.0`,
      tid: '9188040d-6c67-4c5b-b112-36a304b66dad',
    })
    const res = await callback('microsoft', await start('microsoft'))
    expect(location(res).searchParams.get('error')).toBe('oauth_failed')
    expect(cookieValue(res, SESSION_COOKIE_NAME) ?? '').toBe('')
  })

  it.each([
    ['a 500', () => new Response('upstream down', { status: 500 })],
    [
      'a 400 with a non-JSON body',
      () =>
        new Response('<html>Bad Request</html>', {
          status: 400,
          headers: { 'Content-Type': 'text/html' },
        }),
    ],
  ])('a token endpoint answering %s → oauth_failed, nobody signed in', async (_l, answer) => {
    const user = await createTestUser(db)
    profile = { sub: `g_${uniqueId()}`, email: user.email, email_verified: true }
    tokenFailure = answer
    const res = await callback('google', await start('google'))
    expect(location(res).searchParams.get('error')).toBe('oauth_failed')
    expect(cookieValue(res, SESSION_COOKIE_NAME) ?? '').toBe('')
  })

  it('link mode attaches the provider to the signed-in user; GET/DELETE /auth/providers manage it', async () => {
    const user = await createTestUser(db)
    const other = await createTestUser(db)
    const { createTestSession } = await import('@rocketflare/kit-testkit/fixtures/auth')
    const token = await createTestSession(db, user.id)
    profile = { sub: `link_${uniqueId()}`, email: other.email, email_verified: true }
    const startRes = await request('/auth/google?link=1&redirectTo=/settings/profile', {
      headers: sessionCookieHeader(token),
    })
    expect(startRes.status).toBe(302)
    const flowCookie = cookieValue(startRes, OAUTH_STATE_COOKIE_NAME) as string
    const state = location(startRes).searchParams.get('state') as string
    const res = await request(`/auth/google/callback?code=good-code&state=${state}`, {
      headers: {
        Cookie: `${OAUTH_STATE_COOKIE_NAME}=${flowCookie}; ${SESSION_COOKIE_NAME}=${token}`,
      },
    })
    expect(location(res).pathname).toBe('/settings/profile')
    const list = await json<{ providers: Array<{ provider: string }> }>(
      await request('/auth/providers', { headers: sessionCookieHeader(token) })
    )
    expect(list.providers.map(p => p.provider)).toEqual(['google'])
    // the same subject cannot now be linked to `other`
    const otherToken = await createTestSession(db, other.id)
    const s2 = await request('/auth/google?link=1', { headers: sessionCookieHeader(otherToken) })
    const res2 = await request(
      `/auth/google/callback?code=good-code&state=${location(s2).searchParams.get('state')}`,
      {
        headers: {
          Cookie: `${OAUTH_STATE_COOKIE_NAME}=${cookieValue(s2, OAUTH_STATE_COOKIE_NAME)}; ${SESSION_COOKIE_NAME}=${otherToken}`,
        },
      }
    )
    expect(location(res2).searchParams.get('error')).toBe('provider_linked_elsewhere')
    const del = await request('/auth/providers/google', {
      method: 'DELETE',
      headers: sessionCookieHeader(token),
    })
    expect(del.status).toBe(204)
    expect(
      (
        await request('/auth/providers/google', {
          method: 'DELETE',
          headers: sessionCookieHeader(token),
        })
      ).status
    ).toBe(404)
    expect((await request('/auth/providers')).status).toBe(401)
  })
})

describe('ALLOWED_EMAIL_DOMAINS', () => {
  const fenced = (overrides: Record<string, unknown> = {}) =>
    createTestEnv({ SIGNUP_MODE: 'open', ALLOWED_EMAIL_DOMAINS: 'fence.test', ...overrides })
  const inFence = () => `in_${uniqueId().toLowerCase()}@fence.test`
  const outside = () => `out_${uniqueId().toLowerCase()}@elsewhere.test`

  it('one allowed domain: Google gets hd and Microsoft domain_hint; several or none, neither', async () => {
    const google = await request('/auth/google', {}, { env: fenced() })
    expect(location(google).searchParams.get('hd')).toBe('fence.test')
    const ms = await request('/auth/microsoft', {}, { env: fenced() })
    expect(location(ms).searchParams.get('domain_hint')).toBe('fence.test')
    for (const env of [
      fenced({ ALLOWED_EMAIL_DOMAINS: 'fence.test,other.test' }),
      createTestEnv(),
    ]) {
      expect(location(await request('/auth/google', {}, { env })).searchParams.get('hd')).toBeNull()
      expect(
        location(await request('/auth/microsoft', {}, { env })).searchParams.get('domain_hint')
      ).toBeNull()
    }
  })

  it('google: an allowed address on an allowed Workspace signs in', async () => {
    profile = { sub: `sub_${uniqueId()}`, email: inFence(), email_verified: true, hd: 'fence.test' }
    const res = await callback('google', await start('google', fenced()))
    expect(location(res).pathname).toBe('/')
    expect(cookieValue(res, SESSION_COOKIE_NAME)).toBeTruthy()
  })

  it('google: an allowed address on a consumer account (no hd) is refused, and nothing is written', async () => {
    profile = { sub: `sub_${uniqueId()}`, email: inFence(), email_verified: true }
    const res = await callback('google', await start('google', fenced()))
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
    expect(cookieValue(res, SESSION_COOKIE_NAME)).toBeFalsy()
    expect(await db.select().from(users).where(eq(users.email, profile.email))).toHaveLength(0)
    expect(
      await db.select().from(oauthProviders).where(eq(oauthProviders.providerUserId, profile.sub))
    ).toHaveLength(0)
  })

  it('google: an address outside the domains is refused, whatever hd says', async () => {
    profile = { sub: `sub_${uniqueId()}`, email: outside(), email_verified: true, hd: 'fence.test' }
    const res = await callback('google', await start('google', fenced()))
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
  })

  it('google: a BOOTSTRAP_ADMIN_EMAILS address is admitted from any domain, with no hd', async () => {
    const admin = outside()
    profile = { sub: `sub_${uniqueId()}`, email: admin, email_verified: true }
    const env = fenced({ BOOTSTRAP_ADMIN_EMAILS: admin, SIGNUP_MODE: 'invite_only' })
    const res = await callback('google', await start('google', env))
    expect(location(res).pathname).toBe('/')
    const [row] = await db.select().from(users).where(eq(users.email, admin))
    expect(row?.isGlobalAdmin).toBe(true)
  })

  it('microsoft: a UPN outside the domains is refused; one inside signs in', async () => {
    profile = { sub: `ms_${uniqueId()}`, email: outside() }
    const refused = await callback('microsoft', await start('microsoft', fenced()))
    expect(location(refused).searchParams.get('error')).toBe('email_domain_not_allowed')
    profile = { sub: `ms_${uniqueId()}`, email: inFence() }
    const admitted = await callback('microsoft', await start('microsoft', fenced()))
    expect(location(admitted).pathname).toBe('/')
  })

  it('microsoft: an address its directory did not verify is refused, even once linked', async () => {
    const user = await createTestUser(db, { email: inFence() })
    const sub = `ms_${uniqueId()}`
    await db.insert(oauthProviders).values({
      userId: user.id,
      provider: 'microsoft',
      providerUserId: sub,
      email: user.email,
    })
    profile = { sub, email: user.email }
    msDomainUnverified = true
    // Unfenced, a linked identity signs in on its link, verified or not.
    expect(location(await callback('microsoft', await start('microsoft'))).pathname).toBe('/')
    const res = await callback('microsoft', await start('microsoft', fenced()))
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
    expect(cookieValue(res, SESSION_COOKIE_NAME)).toBeFalsy()
  })

  it('google: a bootstrap admin AT a listed domain still needs the Workspace hd', async () => {
    const admin = inFence()
    const env = fenced({ BOOTSTRAP_ADMIN_EMAILS: admin })
    profile = { sub: `sub_${uniqueId()}`, email: admin, email_verified: true }
    const consumer = await callback('google', await start('google', env))
    expect(location(consumer).searchParams.get('error')).toBe('email_domain_not_allowed')
    expect(await db.select().from(users).where(eq(users.email, admin))).toHaveLength(0)
    profile = { ...profile, hd: 'fence.test' }
    expect(location(await callback('google', await start('google', env))).pathname).toBe('/')
  })

  it('a LINKED identity whose account is outside the domains is refused', async () => {
    const user = await createTestUser(db, { email: outside() })
    profile = { sub: `sub_${uniqueId()}`, email: user.email, email_verified: true }
    expect(location(await callback('google', await start())).pathname).toBe('/')
    profile = { ...profile, email: inFence(), hd: 'fence.test' }
    const res = await callback('google', await start('google', fenced()))
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
  })

  it('unset: every domain signs in as before', async () => {
    profile = { sub: `sub_${uniqueId()}`, email: outside(), email_verified: true }
    const res = await callback(
      'google',
      await start('google', createTestEnv({ SIGNUP_MODE: 'open' }))
    )
    expect(location(res).pathname).toBe('/')
  })
})
