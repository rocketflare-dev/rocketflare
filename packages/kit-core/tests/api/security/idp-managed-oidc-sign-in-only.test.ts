/**
 * Under IdP-managed tenancy (`OIDC_MANAGED_TENANCY`), a person holding rights the issuer granted (an
 * `idp` membership, or global admin with `global_admin_source = 'idp'`) signs in through OIDC only,
 * where every sign-in reconciles those rights from fresh claims. Every other way in refuses them
 * with `oidc_only` and leaves no session: a magic-link request mints nothing (the same 202), a link
 * minted earlier is refused at verify, Google and Microsoft callbacks redirect to
 * `/login?error=oidc_only` without linking the identity, and dev login answers 403. A person with
 * only app-made memberships keeps the magic link, and without managed tenancy nothing changes.
 */

import { loadConfig } from '@kit-app/config'
import { magicLinkTokens, oauthProviders, tenantUsers, users } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  SESSION_COOKIE_NAME,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OAUTH_STATE_COOKIE_NAME } from '../../../src/identity/sessions/cookies'
import { requestMagicLink } from '../../../src/identity/sign-in/magic-link-sign-in'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

const OIDC = {
  OIDC_ISSUER: 'https://idp.test/realms/acme',
  OIDC_CLIENT_ID: 'client',
  OIDC_CLIENT_SECRET: 'test-oidc-client-secret',
}
const managedEnv = () => createTestEnv({ ...OIDC, OIDC_MANAGED_TENANCY: 'true' })
const unmanagedEnv = () => createTestEnv({ ...OIDC })
type Env = ReturnType<typeof createTestEnv>

/** A person with an `idp` membership, or (`globalAdmin`) only the issuer's global-admin grant. */
async function idpHolder(kind: 'membership' | 'globalAdmin' = 'membership') {
  const user = await createTestUser(db)
  if (kind === 'globalAdmin') {
    await db
      .update(users)
      .set({ isGlobalAdmin: true, globalAdminSource: 'idp' })
      .where(eq(users.id, user.id))
  } else {
    const tenant = await createTestTenant(db, { externalOrgId: `org-${uniqueId().toLowerCase()}` })
    await db
      .insert(tenantUsers)
      .values({ tenantId: tenant.id, userId: user.id, role: 'admin', source: 'idp' })
  }
  return user
}

const hasSession = (res: Response) =>
  res.headers.getSetCookie().some(c => c.startsWith(`${SESSION_COOKIE_NAME}=`))
const loginError = (res: Response) =>
  new URL(res.headers.get('location') ?? '', 'http://localhost').searchParams.get('error')

async function verifyMagicLink(env: Env, email: string) {
  const { verifyUrl } = await requestMagicLink(db, loadConfig(env), logger, { email })
  const token = new URL(verifyUrl).searchParams.get('token') as string
  return request(
    '/auth/magic-link/verify',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: env.APP_URL,
        'Sec-Fetch-Site': 'same-origin',
      },
      body: new URLSearchParams({ token }).toString(),
    },
    { env }
  )
}

// ---- Google and Microsoft, stubbed at fetch ----------------------------------------------------

const ENTRA = 'https://login.microsoftonline.com'
let profileEmail = ''
let profileSub = ''

beforeEach(() => {
  const realFetch = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new Request(input, init).url
    const reply = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
    if (
      url === 'https://oauth2.googleapis.com/token' ||
      url === `${ENTRA}/common/oauth2/v2.0/token`
    ) {
      return reply({ access_token: 'access', token_type: 'Bearer', expires_in: 3600 })
    }
    if (url === `${ENTRA}/common/v2.0/.well-known/openid-configuration`) {
      return reply({
        issuer: `${ENTRA}/{tenantid}/v2.0`,
        authorization_endpoint: `${ENTRA}/common/oauth2/v2.0/authorize`,
        token_endpoint: `${ENTRA}/common/oauth2/v2.0/token`,
        jwks_uri: `${ENTRA}/common/discovery/v2.0/keys`,
        id_token_signing_alg_values_supported: ['RS256'],
      })
    }
    if (url.startsWith('https://openidconnect.googleapis.com/')) {
      return reply({ sub: profileSub, email: profileEmail, email_verified: true })
    }
    if (url.startsWith('https://graph.microsoft.com/v1.0/organization')) {
      const domain = profileEmail.slice(profileEmail.indexOf('@') + 1)
      return reply({ value: [{ verifiedDomains: [{ name: domain }] }] })
    }
    if (url.startsWith('https://graph.microsoft.com/')) {
      return reply({ id: profileSub, mail: profileEmail, userPrincipalName: profileEmail })
    }
    return realFetch(input, init)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function oauthSignIn(provider: 'google' | 'microsoft', env: Env, email: string) {
  profileEmail = email
  profileSub = `${provider}-${uniqueId()}`
  const started = await request(`/auth/${provider}`, {}, { env })
  expect(started.status).toBe(302)
  const flow = started.headers
    .getSetCookie()
    .find(c => c.startsWith(`${OAUTH_STATE_COOKIE_NAME}=`))
    ?.split(';')[0] as string
  const state = new URL(started.headers.get('location') as string).searchParams.get('state')
  const params = new URLSearchParams({ code: 'good-code', state: state ?? '' })
  return request(`/auth/${provider}/callback?${params}`, { headers: { Cookie: flow } }, { env })
}

// ---- The cases ---------------------------------------------------------------------------------

describe('IdP-managed tenancy: issuer-granted rights sign in through OIDC only', () => {
  it('a magic-link request for an idp member answers 202 and mints nothing', async () => {
    const user = await idpHolder()
    const res = await request(
      '/auth/magic-link/request',
      { method: 'POST' },
      { env: managedEnv(), json: { email: user.email } }
    )
    expect(res.status).toBe(202)
    expect(await json(res)).toEqual({ ok: true })
    const minted = await db
      .select()
      .from(magicLinkTokens)
      .where(eq(magicLinkTokens.email, user.email.toLowerCase()))
    expect(minted).toHaveLength(0)
  })

  it.each([['membership'], ['globalAdmin']] as const)(
    'a magic link minted earlier is refused at verify (idp %s)',
    async kind => {
      const user = await idpHolder(kind)
      const res = await verifyMagicLink(managedEnv(), user.email)
      expect(loginError(res)).toBe('oidc_only')
      expect(hasSession(res)).toBe(false)
    }
  )

  it.each([['google'], ['microsoft']] as const)(
    'a %s sign-in is refused and links nothing',
    async provider => {
      const user = await idpHolder()
      const res = await oauthSignIn(provider, managedEnv(), user.email)
      expect(res.status).toBe(302)
      expect(loginError(res)).toBe('oidc_only')
      expect(hasSession(res)).toBe(false)
      const links = await db.select().from(oauthProviders).where(eq(oauthProviders.userId, user.id))
      expect(links).toHaveLength(0)
    }
  )

  it('dev login is 403 oidc_only', async () => {
    const user = await idpHolder()
    const env = managedEnv()
    expect(env.APP_ENV).toBe('development')
    const res = await request(
      '/auth/dev-login',
      { method: 'POST' },
      { json: { email: user.email }, env }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: 'oidc_only' })
    expect(hasSession(res)).toBe(false)
  })

  it('a person with only app-made memberships and global admin still signs in by magic link', async () => {
    const { user } = await createTestTenantWithUser(db, 'admin')
    await db
      .update(users)
      .set({ isGlobalAdmin: true, globalAdminSource: 'manual' })
      .where(eq(users.id, user.id))
    const res = await verifyMagicLink(managedEnv(), user.email)
    expect(res.status).toBe(303)
    expect(hasSession(res)).toBe(true)
  })

  it('without managed tenancy an idp member signs in by magic link and Google', async () => {
    const user = await idpHolder()
    const viaLink = await verifyMagicLink(unmanagedEnv(), user.email)
    expect(viaLink.status).toBe(303)
    expect(hasSession(viaLink)).toBe(true)
    const viaGoogle = await oauthSignIn('google', unmanagedEnv(), user.email)
    expect(loginError(viaGoogle)).toBeNull()
    expect(hasSession(viaGoogle)).toBe(true)
  })
})
