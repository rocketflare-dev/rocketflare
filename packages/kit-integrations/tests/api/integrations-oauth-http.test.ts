// @vitest-isolate
/**
 * The OAuth connect over HTTP, through every middleware, against a fake vendor (a stubbed `fetch`,
 * never the network): start answers the vendor's URL, the vendor's redirect lands on the public
 * callback, the connection is active and sealed. Also what must be refused (a tampered, expired,
 * other-organisation or other-person state; a person who lost the ability meanwhile; no session),
 * that every failure is a redirect to Settings with a stable code and nothing else, client
 * credentials connecting at once, admin consent through the provider's hook, and the real health
 * probe behind the Test button.
 */
import { integrationConnections, integrationCredentials } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { settingsRedirect } from '../../src/callback'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { KEY } from './integrations-fixture'
import { fakeVendor, json, tokens } from './integrations-vendor'

const oz = defineIntegration({
  id: 'oz',
  title: 'Oz',
  description: 'Things in Oz.',
  hosts: ['api.oz.example.com', 'login.oz.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.oz.example.com/authorize',
      tokenUrl: 'https://login.oz.example.com/token',
      adminConsentUrl: 'https://login.oz.example.com/consent',
      scopes: ['things.read'],
      clientCredentialsScope: 'oz/.default',
      pkce: true,
      flows: ['auth_code', 'client_credentials', 'admin_consent'],
      operatorApp: { clientIdKey: 'OZ_CLIENT_ID', clientSecretKey: 'OZ_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  settings: z.object({}).strict(),
  identify: async client => {
    const me = (await (await client.fetch('https://api.oz.example.com/me')).json()) as {
      name: string
      id: string
    }
    return { label: me.name, externalAccountId: me.id }
  },
  completeConsent: async ({ params, exchange }) => {
    if (params.admin_consent !== 'True' || !params.tenant) throw new Error('not consented')
    await exchange(params.tenant)
    return { externalTenantId: params.tenant, label: `Oz ${params.tenant}` }
  },
  health: async client => {
    const res = await client.fetch('https://api.oz.example.com/health')
    return res.ok ? { ok: true } : { ok: false, code: 'down', message: 'Oz is down.' }
  },
})

/** A vendor that wants commas between scopes. */
const comma = defineIntegration({
  id: 'oz-comma',
  title: 'Oz with commas',
  description: 'Things in Oz.',
  hosts: oz.hosts,
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.oz.example.com/authorize',
      tokenUrl: 'https://login.oz.example.com/token',
      scopes: ['data:read', 'data:delete'],
      scopeSeparator: ',',
      pkce: true,
      flows: ['auth_code', 'client_credentials'],
      operatorApp: { clientIdKey: 'OZ_CLIENT_ID', clientSecretKey: 'OZ_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  health: async () => ({ ok: true }),
})

const db = setupTestDatabase()
withServerPlugins([{ shared: { id: 'integrations-oauth-fixture' }, integrations: [oz, comma] }])
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
const ACCESS = 'oz-access-token-secret'
const REFRESH = 'oz-refresh-token-secret'
const CLIENT_SECRET = 'oz-own-app-client-secret'

type Cookie = Record<string, string>
interface Person {
  id: string
  cookie: Cookie
}
async function person(tenantId: string, role: string): Promise<Person> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return {
    id: user.id,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
  }
}

const api = (who: Person, method: string, path: string, body?: unknown) =>
  request(`/api/integrations${path}`, { method, headers: who.cookie }, { env, json: body })
const callback = (who: Person | null, query: Record<string, string>) =>
  request(
    `/api/integrations/callback?${new URLSearchParams(query)}`,
    { method: 'GET', headers: who?.cookie ?? {} },
    { env }
  )

let vendor: ReturnType<typeof fakeVendor>
/** Replace the network with a vendor that answers token, identify and health. */
function vendorUp(health = 200) {
  vendor = fakeVendor(call => {
    if (call.url.pathname === '/token') {
      return tokens(ACCESS, { refresh_token: REFRESH, scope: 'things.read' })
    }
    if (call.url.pathname === '/health') return new Response('', { status: health })
    return json({ name: 'Ada at Oz', id: 'acct-oz' })
  })
  vi.stubGlobal('fetch', vendor.fetch)
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Org = { tenant: { id: string }; admin: Person; admin2: Person; member: Person }
async function org(): Promise<Org> {
  const tenant = await createTestTenant(db)
  const o: Org = {
    tenant,
    admin: await person(tenant.id, 'admin'),
    admin2: await person(tenant.id, 'admin'),
    member: await person(tenant.id, 'member'),
  }
  const on = await api(o.admin, 'PUT', '/oz/installation', {
    enabled: true,
    appMode: 'own_app',
    ownApp: { clientId: 'oz-client', clientSecret: CLIENT_SECRET },
  })
  expect(on.status).toBe(200)
  return o
}

/** Start an organisation sign-in and answer the vendor URL's parts. */
async function start(_o: Org, who: Person, body: object = {}) {
  const res = await api(who, 'POST', '/oz/connections', { method: 'oauth2', owner: 'org', ...body })
  expect(res.status).toBe(200)
  const answer = (await res.json()) as { kind: string; url: string }
  expect(answer.kind).toBe('redirect')
  const url = new URL(answer.url)
  return { url, state: url.searchParams.get('state') as string }
}
const location = (res: Response) => new URL(res.headers.get('location') as string, 'http://app')
const rowsOf = (tenantId: string) =>
  db.select().from(integrationConnections).where(eq(integrationConnections.tenantId, tenantId))

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

let a: Org
let b: Org
beforeAll(async () => {
  a = await org()
  b = await org()
})

describe('R1 the OAuth round trip, start to active connection, over HTTP', () => {
  it('R1 start answers the vendor URL, the callback connects it, PKCE is verified, no secret is answered', async () => {
    vendorUp()
    const { url, state } = await start(a, a.admin, { label: 'Ada at Oz' })
    expect(url.host).toBe('login.oz.example.com')
    expect(url.searchParams.get('client_id')).toBe('oz-client')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const redirectUri = new URL(url.searchParams.get('redirect_uri') as string)
    expect(redirectUri.pathname).toBe('/api/integrations/callback')
    // Starting wrote nothing and called nobody.
    expect(await rowsOf(a.tenant.id)).toHaveLength(0)
    expect(vendor.calls).toHaveLength(0)

    const res = await callback(a.admin, { state, code: 'the-code' })
    expect(res.status).toBe(302)
    expect(location(res).pathname).toBe('/settings/integrations')
    expect(location(res).searchParams.get('connected')).toBe('oz')
    expect(res.headers.get('location')).not.toContain(ACCESS)

    const token = vendor.calls.find(c => c.url.pathname === '/token')
    const sent = new URLSearchParams(token?.body ?? '')
    expect(sent.get('code')).toBe('the-code')
    expect(sent.get('client_id')).toBe('oz-client')
    expect(sent.get('client_secret')).toBe(CLIENT_SECRET)
    // The verifier the kit kept (sealed in the state) is the one whose S256 the vendor was shown.
    expect(await s256(sent.get('code_verifier') as string)).toBe(
      url.searchParams.get('code_challenge')
    )

    const list = await api(a.admin, 'GET', '/connections')
    const text = await list.text()
    expect(JSON.parse(text)).toMatchObject({
      items: [{ integrationId: 'oz', state: 'healthy', label: 'Ada at Oz', ownerType: 'org' }],
    })
    for (const secret of [ACCESS, REFRESH, CLIENT_SECRET]) expect(text).not.toContain(secret)
    const stored = JSON.stringify(
      await db
        .select()
        .from(integrationCredentials)
        .where(eq(integrationCredentials.tenantId, a.tenant.id))
    )
    for (const secret of [ACCESS, REFRESH]) expect(stored).not.toContain(secret)
  })

  it('R1 a tampered, expired, other-organisation or other-person state connects nothing and calls nobody', async () => {
    vendorUp()
    const { state } = await start(b, b.admin)
    const before = (await rowsOf(b.tenant.id)).length
    const code = (res: Response) => location(res).searchParams.get('integration_error')

    const tampered = await callback(b.admin, { state: `${state}x`, code: 'c' })
    expect(tampered.status).toBe(302)
    expect(code(tampered)).toBe('invalid_state')
    const garbage = await callback(b.admin, { state: 'not-a-state', code: 'c' })
    expect(code(garbage)).toBe('invalid_state')
    const noState = await callback(b.admin, { code: 'c' })
    expect(code(noState)).toBe('invalid_state')
    // The same organisation, another person: the state is the starter's alone.
    expect(code(await callback(b.admin2, { state, code: 'c' }))).toBe('state_mismatch')
    // Another organisation's administrator with the same link.
    expect(code(await callback(a.admin, { state, code: 'c' }))).toBe('state_mismatch')
    // Past its ten minutes.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 })
    expect(code(await callback(b.admin, { state, code: 'c' }))).toBe('invalid_state')
    vi.useRealTimers()

    expect(await rowsOf(b.tenant.id)).toHaveLength(before)
    expect(vendor.calls).toHaveLength(0)
  })

  it('R1 a callback by a person who lost the ability meanwhile is refused, and nothing is stored', async () => {
    vendorUp()
    const o = await org()
    const { state } = await start(o, o.admin)
    // Demoted between the start and the vendor's redirect: a signed state outlives a demotion.
    const { tenantUsers } = await import('@kit-app/db/schema')
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, o.tenant.id), eq(tenantUsers.userId, o.admin.id)))
    const res = await callback(o.admin, { state, code: 'c' })
    expect(res.status).toBe(302)
    expect(location(res).searchParams.get('integration_error')).toBe('forbidden')
    expect(await rowsOf(o.tenant.id)).toHaveLength(0)
    expect(vendor.calls.filter(c => c.url.pathname === '/token')).toHaveLength(0)
  })

  it('R1 no session, or the vendor refusing, lands on Settings with a code and nothing else', async () => {
    vendorUp()
    const o = await org()
    const { state } = await start(o, o.admin)
    const out = await callback(null, { state, code: 'c' })
    expect(out.status).toBe(302)
    expect(location(out).searchParams.get('integration_error')).toBe('signed_out')
    const denied = await callback(o.admin, {
      state,
      error: 'access_denied',
      error_description: 'a vendor sentence with secret-detail in it',
    })
    const where = location(denied)
    expect(where.searchParams.get('integration_error')).toBe('access_denied')
    expect(where.search).not.toContain('secret-detail')
    expect([...where.searchParams.keys()].sort()).toEqual(['integration_error'])
    expect(await rowsOf(o.tenant.id)).toHaveLength(0)
  })

  it('R1 a vendor that refuses the code is a coded redirect, never its text', async () => {
    const o = await org()
    vendor = fakeVendor(() =>
      json({ error: 'invalid_grant', error_description: 'secret-detail' }, { status: 400 })
    )
    vi.stubGlobal('fetch', vendor.fetch)
    const { state } = await start(o, o.admin)
    const res = await callback(o.admin, { state, code: 'bad' })
    expect(location(res).searchParams.get('integration_error')).toBe('grant_refused')
    expect(res.headers.get('location')).not.toContain('secret-detail')
    expect(await rowsOf(o.tenant.id)).toHaveLength(0)
  })

  it('R1 client credentials connect at once; admin consent goes through the provider’s hook', async () => {
    vendorUp()
    const o = await org()
    const direct = await api(o.admin, 'POST', '/oz/connections', {
      method: 'oauth2',
      owner: 'org',
      flow: 'client_credentials',
    })
    expect(direct.status).toBe(200)
    expect(await direct.json()).toMatchObject({
      kind: 'connected',
      connection: { integrationId: 'oz', state: 'healthy' },
    })
    expect(
      new URLSearchParams(vendor.calls.find(c => c.url.pathname === '/token')?.body ?? '').get(
        'grant_type'
      )
    ).toBe('client_credentials')

    const c = await org()
    const { url, state } = await start(c, c.admin, { flow: 'admin_consent' })
    expect(url.pathname).toBe('/consent')
    expect(url.searchParams.get('code_challenge')).toBeNull()
    const done = await callback(c.admin, { state, admin_consent: 'True', tenant: 'oz-tenant-1' })
    expect(location(done).searchParams.get('connected')).toBe('oz')
    expect(await rowsOf(c.tenant.id)).toMatchObject([{ label: 'Ada at Oz', state: 'healthy' }])
    // Consent the provider's hook does not accept is refused with a code.
    const d = await org()
    const second = await start(d, d.admin, { flow: 'admin_consent' })
    const refused = await callback(d.admin, { state: second.state, admin_consent: 'False' })
    expect(location(refused).searchParams.get('integration_error')).toBe('consent_refused')
    expect(await rowsOf(d.tenant.id)).toHaveLength(0)
  })

  it('R1 parts scopes as the vendor wants them, an organisation’s own included', async () => {
    vendorUp()
    const o = await org()
    const on = await api(o.admin, 'PUT', '/oz-comma/installation', {
      enabled: true,
      appMode: 'own_app',
      ownApp: { clientId: 'oz-client', clientSecret: CLIENT_SECRET },
      policy: { extraScopes: ['project:delete'] },
    })
    expect(on.status).toBe(200)
    const connect = async (flow: string) => {
      const body = { method: 'oauth2', owner: 'org', flow }
      const res = await api(o.admin, 'POST', '/oz-comma/connections', body)
      expect(res.status).toBe(200)
      return (await res.json()) as { url: string }
    }
    const { url } = await connect('auth_code')
    expect(new URL(url).searchParams.get('scope')).toBe('data:read,data:delete,project:delete')
    await connect('client_credentials')
    const token = vendor.calls.find(c => c.url.pathname === '/token')
    expect(new URLSearchParams(token?.body ?? '').get('scope')).toBe('data:read,data:delete')
  })

  it('R1 Test runs the integration’s own health through the client: healthy, then an error that names no vendor text', async () => {
    vendorUp()
    const o = await org()
    const { state } = await start(o, o.admin)
    await callback(o.admin, { state, code: 'c' })
    const [row] = await rowsOf(o.tenant.id)
    const up = await api(o.admin, 'POST', `/connections/${row?.id}/test`)
    expect(up.status).toBe(200)
    expect(await up.json()).toMatchObject({ state: 'healthy', problem: null })
    const probe = vendor.calls.find(c => c.url.pathname === '/health')
    expect(probe?.headers.get('authorization')).toBe(`Bearer ${ACCESS}`)

    vendorUp(503)
    // The stored access token was sealed on connect and is still live: only /health answers 503.
    const down = await api(o.admin, 'POST', `/connections/${row?.id}/test`)
    expect(await down.json()).toMatchObject({ state: 'error', problem: { code: 'down' } })
    // A person without the ability to change it cannot probe it.
    expect((await api(o.member, 'POST', `/connections/${row?.id}/test`)).status).toBe(404)
  })
})

describe('R1 the return path of a sign-in', () => {
  it('R1 comes back to a same-origin relative path, and any other falls back to Settings', async () => {
    vendorUp()
    const back = async (returnTo: string) => {
      const { state } = await start(a, a.admin, { returnTo })
      const res = await callback(a.admin, { state, code: 'the-code' })
      expect(res.status).toBe(302)
      return location(res)
    }
    const ok = await back('/chat/12121212-1212-4121-8121-121212121212')
    expect(ok.pathname).toBe('/chat/12121212-1212-4121-8121-121212121212')
    expect(ok.origin).toBe('http://app')
    const evil = await back('https://evil.example/chat')
    expect(evil.origin).toBe('http://app')
    expect(evil.pathname).toBe('/settings/integrations')
    // The rest of what is not a relative path of this app, by the rule the redirect itself uses.
    for (const bad of [
      '//evil.example/chat',
      '/\\evil.example',
      'chat/abc',
      'javascript:alert(1)',
    ]) {
      expect(settingsRedirect({ connected: 'oz' }, bad)).toBe('/settings/integrations?connected=oz')
    }
  })
})
