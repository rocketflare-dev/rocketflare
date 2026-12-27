/**
 * The connect flows (`connect.ts`): API key, OAuth authorization code with PKCE S256, client
 * credentials and the admin-consent hook, plus a reconnect. Tested for what must hold: the state
 * is signed, short-lived and bound to organisation, person and installation; the callback asks the
 * ability again; the PKCE verifier never travels readable; a vendor's refusal is worded for a
 * person; a vendor tenant belongs to one organisation.
 */
import { integrationConnections, integrationCredentials } from '@kit-app/db/schema'
import { signState } from '@rocketflare/kit-core/identity/providers/internal/signed-state'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  CONNECT_STATE_PURPOSE,
  completeConnectAs,
  connectApiKeyAs,
  connectClientCredentialsAs,
  startConnectAs,
} from '../../src/connect'
import { updateInstallationAs } from '../../src/installations'
import { readCredentials } from '../../src/internal/credentials'
import { fakeVendor, json, tokens } from './integrations-vendor'
import { cfgZ, rowOf, scopeIn, turnOn, world } from './integrations-world'

const db = setupTestDatabase()
const REDIRECT = 'https://app.example.com/api/integrations/callback'

/** The `state` and PKCE challenge of the URL a start answered. */
function parts(url: string) {
  const u = new URL(url)
  return {
    url: u,
    state: u.searchParams.get('state') as string,
    challenge: u.searchParams.get('code_challenge'),
  }
}

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function vendorOK() {
  return fakeVendor(call => {
    if (call.url.pathname.endsWith('/token')) {
      return tokens('access-1', { refresh_token: 'refresh-1', scope: 'things.read' })
    }
    return json({ name: 'Ada at Zed', id: 'acct-9' })
  })
}

describe('OAuth authorization code with PKCE', () => {
  it('sends the person to the vendor with a signed state and an S256 challenge, and the verifier is not readable', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const { url, state, challenge } = parts(
      (
        await startConnectAs(scopeIn(w, 'member'), {
          integrationId: 'zed',
          owner: 'user',
          flow: 'auth_code',
          redirectUri: REDIRECT,
        })
      ).url
    )
    expect(url.host).toBe('login.zed.example.com')
    expect(url.pathname).toBe('/common/authorize')
    expect(url.searchParams.get('client_id')).toBe('zed-client')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('things.read')
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // The state is signed, not encrypted: it names who, and does not carry the verifier in the clear.
    const body = JSON.parse(
      atob((state.split('.')[0] as string).replace(/-/g, '+').replace(/_/g, '/'))
    )
    expect(body).toMatchObject({
      tenantId: w.tenant.id,
      userId: w.people.member.id,
      integrationId: 'zed',
      flow: 'auth_code',
    })
    expect(body.vs).toMatch(/^v1\./)
    expect(JSON.stringify(body)).not.toContain(challenge as string)
  })

  it('completes the callback: the verifier matches the challenge, tokens are sealed, the provider names the account', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const member = scopeIn(w, 'member')
    const { state, challenge } = parts(
      (
        await startConnectAs(member, {
          integrationId: 'zed',
          owner: 'user',
          flow: 'auth_code',
          redirectUri: REDIRECT,
        })
      ).url
    )
    const vendor = vendorOK()
    const connection = await completeConnectAs(
      { ...member, client: { fetch: vendor.fetch } },
      { state, params: { code: 'the-code' } }
    )
    expect(connection).toMatchObject({
      ownerType: 'user',
      ownerUserId: w.people.member.id,
      label: 'Ada at Zed',
      externalAccountId: 'acct-9',
      scopes: ['things.read'],
      state: 'healthy',
    })
    const token = vendor.calls.find(c => c.url.pathname.endsWith('/token'))
    const body = new URLSearchParams(token?.body ?? '')
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('the-code')
    expect(body.get('redirect_uri')).toBe(REDIRECT)
    expect(await s256(body.get('code_verifier') as string)).toBe(challenge)
    const opened = await readCredentials(db as never, cfgZ, {
      tenantId: w.tenant.id,
      connectionId: connection.id,
    })
    expect(opened.values).toMatchObject({
      access: 'access-1',
      refresh: 'refresh-1',
      grant: 'auth_code',
    })
    const stored = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connection.id))
    expect(JSON.stringify(stored)).not.toContain('access-1')
    expect(JSON.stringify(connection)).not.toContain('access-1')
  })

  it('refuses a state from another person, another organisation, a bad signature or a stale link', async () => {
    const w = await world(db)
    const other = await world(db)
    await turnOn(w, 'zed')
    await turnOn(other, 'zed')
    const start = async (scope: ReturnType<typeof scopeIn>) =>
      parts(
        (
          await startConnectAs(scope, {
            integrationId: 'zed',
            owner: 'user',
            flow: 'auth_code',
            redirectUri: REDIRECT,
          })
        ).url
      ).state
    const state = await start(scopeIn(w, 'member'))
    const vendor = vendorOK()
    const finish = (scope: ReturnType<typeof scopeIn>, st: string) =>
      completeConnectAs(
        { ...scope, client: { fetch: vendor.fetch } },
        { state: st, params: { code: 'c' } }
      )

    await expect(finish(scopeIn(w, 'member2'), state)).rejects.toMatchObject({
      code: 'state_mismatch',
      statusCode: 403,
    })
    await expect(finish(scopeIn(other, 'member'), state)).rejects.toMatchObject({
      code: 'state_mismatch',
    })
    await expect(finish(scopeIn(w, 'member'), `${state}x`)).rejects.toMatchObject({
      code: 'invalid_state',
    })
    const expired = await signState(cfgZ, CONNECT_STATE_PURPOSE, { v: 1 }, { ttlSeconds: -5 })
    await expect(finish(scopeIn(w, 'member'), expired)).rejects.toMatchObject({
      code: 'invalid_state',
    })
    const wrongPurpose = await signState(cfgZ, 'something:else', { v: 1 })
    await expect(finish(scopeIn(w, 'member'), wrongPurpose)).rejects.toMatchObject({
      code: 'invalid_state',
    })
    expect(vendor.calls).toHaveLength(0)
  })

  it('asks the ability again at the callback: a policy turned off meanwhile stops it before the vendor is called', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const member = scopeIn(w, 'member')
    const { state } = parts(
      (
        await startConnectAs(member, {
          integrationId: 'zed',
          owner: 'user',
          flow: 'auth_code',
          redirectUri: REDIRECT,
        })
      ).url
    )
    await updateInstallationAs(scopeIn(w, 'admin'), 'zed', {
      policy: { allowUserConnections: false },
    })
    const vendor = vendorOK()
    await expect(
      completeConnectAs(
        { ...member, client: { fetch: vendor.fetch } },
        { state, params: { code: 'c' } }
      )
    ).rejects.toMatchObject({ code: 'user_connections_off' })
    expect(vendor.calls).toHaveLength(0)
    // And a member can never start an organisation connection.
    await updateInstallationAs(scopeIn(w, 'admin'), 'zed', {
      policy: { allowUserConnections: true },
    })
    await expect(
      startConnectAs(member, {
        integrationId: 'zed',
        owner: 'org',
        flow: 'auth_code',
        redirectUri: REDIRECT,
      })
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it.each([
    ['a 400', { error: 'invalid_grant' }, 400],
    ['a 200, as GitHub does', { error: 'bad_verification_code' }, 200],
  ])(
    'words a vendor refusal for a person and keeps what the vendor said out of it, said with %s',
    async (_how, refusal, status) => {
      const w = await world(db)
      await turnOn(w, 'zed')
      const member = scopeIn(w, 'member')
      const { state } = parts(
        (
          await startConnectAs(member, {
            integrationId: 'zed',
            owner: 'user',
            flow: 'auth_code',
            redirectUri: REDIRECT,
          })
        ).url
      )
      const vendor = fakeVendor(() =>
        json({ ...refusal, error_description: 'code the-code reused' }, { status })
      )
      const failure = await completeConnectAs(
        { ...member, client: { fetch: vendor.fetch } },
        { state, params: { code: 'the-code' } }
      ).catch(e => e)
      expect(failure.code).toBe('grant_refused')
      expect(failure.message).not.toContain('the-code')
      expect(
        await db
          .select()
          .from(integrationConnections)
          .where(eq(integrationConnections.tenantId, w.tenant.id))
      ).toHaveLength(0)
    }
  )

  it('reconnects an existing connection: new credentials, the problem cleared, the same row', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const member = scopeIn(w, 'member')
    const first = parts(
      (
        await startConnectAs(member, {
          integrationId: 'zed',
          owner: 'user',
          flow: 'auth_code',
          redirectUri: REDIRECT,
        })
      ).url
    )
    const vendor = vendorOK()
    const made = await completeConnectAs(
      { ...member, client: { fetch: vendor.fetch } },
      { state: first.state, params: { code: 'c1' } }
    )
    await db
      .update(integrationConnections)
      .set({
        state: 'needs_reconnect',
        lastProblem: { code: 'invalid_grant', message: 'x', at: new Date() },
      })
      .where(eq(integrationConnections.id, made.id))
    const again = parts(
      (
        await startConnectAs(member, {
          integrationId: 'zed',
          owner: 'user',
          flow: 'auth_code',
          redirectUri: REDIRECT,
          reconnectId: made.id,
        })
      ).url
    )
    const vendor2 = fakeVendor(call =>
      call.url.pathname.endsWith('/token')
        ? tokens('access-2', { refresh_token: 'refresh-2' })
        : json({ name: 'Ada', id: 'acct-9' })
    )
    const renewed = await completeConnectAs(
      { ...member, client: { fetch: vendor2.fetch } },
      { state: again.state, params: { code: 'c2' } }
    )
    expect(renewed.id).toBe(made.id)
    expect(renewed.state).toBe('healthy')
    expect((await rowOf(w, made.id)).lastProblem).toBeNull()
    const opened = await readCredentials(db as never, cfgZ, {
      tenantId: w.tenant.id,
      connectionId: made.id,
    })
    expect(opened.values).toMatchObject({ access: 'access-2', refresh: 'refresh-2' })
  })
})

describe('connecting again after the connection ended', () => {
  const connect = async (scope: ReturnType<typeof scopeIn>, owner: 'org' | 'user') => {
    const { state } = parts(
      (
        await startConnectAs(scope, {
          integrationId: 'zed',
          owner,
          flow: 'auth_code',
          redirectUri: REDIRECT,
        })
      ).url
    )
    return completeConnectAs(
      { ...scope, client: { fetch: vendorOK().fetch } },
      { state, params: { code: 'c' } }
    )
  }

  it.each(['disconnected', 'needs_reconnect'] as const)('renews a %s one', async state => {
    const w = await world(db)
    await turnOn(w, 'zed')
    for (const [who, owner] of [
      ['member', 'user'],
      ['admin', 'org'],
    ] as const) {
      const made = await connect(scopeIn(w, who), owner)
      await db
        .update(integrationConnections)
        .set({ state })
        .where(eq(integrationConnections.id, made.id))
      expect(await connect(scopeIn(w, who), owner)).toMatchObject({ id: made.id, state: 'healthy' })
    }
  })

  it('still refuses a second connection beside a working one, and never takes someone else’s', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const made = await connect(scopeIn(w, 'member'), 'user')
    await expect(connect(scopeIn(w, 'member'), 'user')).rejects.toMatchObject({
      code: 'already_connected',
    })
    await db
      .update(integrationConnections)
      .set({ state: 'disconnected' })
      .where(eq(integrationConnections.id, made.id))
    const own = await connect(scopeIn(w, 'admin'), 'user')
    expect(own.id).not.toBe(made.id)
    expect((await rowOf(w, made.id)).state).toBe('disconnected')
  })
})

describe('admin consent and client credentials', () => {
  it('runs the provider hook, binds the vendor tenant to the installation and stores a client-credentials grant', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const admin = scopeIn(w, 'admin')
    const { url, state } = parts(
      (
        await startConnectAs(admin, {
          integrationId: 'zed',
          owner: 'org',
          flow: 'admin_consent',
          redirectUri: REDIRECT,
        })
      ).url
    )
    expect(url.pathname).toBe('/consent')
    expect(url.searchParams.get('code_challenge')).toBeNull()
    const vendor = fakeVendor(call => {
      if (call.url.pathname.endsWith('/token'))
        return tokens('app-token', { scope: 'zed/.default' })
      return json({ name: 'x', id: 'y' })
    })
    const connection = await completeConnectAs(
      { ...admin, client: { fetch: vendor.fetch } },
      { state, params: { admin_consent: 'True', tenant: 'entra-111' } }
    )
    expect(connection).toMatchObject({ ownerType: 'org', label: 'x' }) // `identify` names the account over the consent's label
    const tokenCalls = vendor.calls.filter(c => c.url.pathname.endsWith('/token'))
    expect(tokenCalls.length).toBeGreaterThanOrEqual(2) // the hook's proof, then the stored grant
    expect(tokenCalls[0]?.url.pathname).toBe('/entra-111/token')
    expect(new URLSearchParams(tokenCalls[0]?.body ?? '').get('grant_type')).toBe(
      'client_credentials'
    )
    const opened = await readCredentials(db as never, cfgZ, {
      tenantId: w.tenant.id,
      connectionId: connection.id,
    })
    expect(opened.values).toMatchObject({ access: 'app-token', grant: 'client_credentials' })
    expect(opened.values.refresh).toBeUndefined()

    // The same vendor tenant cannot be claimed by a second organisation.
    const rival = await world(db)
    await turnOn(rival, 'zed')
    const rivalAdmin = scopeIn(rival, 'admin')
    const second = parts(
      (
        await startConnectAs(rivalAdmin, {
          integrationId: 'zed',
          owner: 'org',
          flow: 'admin_consent',
          redirectUri: REDIRECT,
        })
      ).url
    )
    await expect(
      completeConnectAs(
        { ...rivalAdmin, client: { fetch: vendor.fetch } },
        { state: second.state, params: { admin_consent: 'True', tenant: 'entra-111' } }
      )
    ).rejects.toMatchObject({ code: 'tenant_already_bound' })
  })

  it('refuses a consent the provider does not confirm', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const admin = scopeIn(w, 'admin')
    const { state } = parts(
      (
        await startConnectAs(admin, {
          integrationId: 'zed',
          owner: 'org',
          flow: 'admin_consent',
          redirectUri: REDIRECT,
        })
      ).url
    )
    const vendor = vendorOK()
    await expect(
      completeConnectAs(
        { ...admin, client: { fetch: vendor.fetch } },
        { state, params: { error: 'access_denied' } }
      )
    ).rejects.toMatchObject({ code: 'consent_refused' })
    expect(
      await db
        .select()
        .from(integrationConnections)
        .where(eq(integrationConnections.tenantId, w.tenant.id))
    ).toHaveLength(0)
  })

  it('connects by client credentials with no sign-in', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const vendor = vendorOK()
    const connection = await connectClientCredentialsAs(
      { ...scopeIn(w, 'admin'), client: { fetch: vendor.fetch } },
      { integrationId: 'zed' }
    )
    expect(connection.ownerType).toBe('org')
    const body = new URLSearchParams(vendor.calls[0]?.body ?? '')
    expect(body.get('grant_type')).toBe('client_credentials')
    expect(body.get('scope')).toBe('zed/.default')
    await expect(
      connectClientCredentialsAs(
        { ...scopeIn(w, 'member'), client: { fetch: vendor.fetch } },
        { integrationId: 'zed' }
      )
    ).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('API key', () => {
  it('seals each field of the form, refuses unknown and missing ones, and never returns the key', async () => {
    const w = await world(db)
    await turnOn(w, 'mine')
    const member = scopeIn(w, 'member')
    await expect(
      connectApiKeyAs(member, { integrationId: 'mine', owner: 'user', fields: { token: ' ' } })
    ).rejects.toMatchObject({ code: 'field_required' })
    await expect(
      connectApiKeyAs(member, {
        integrationId: 'mine',
        owner: 'user',
        fields: { token: 't', extra: 'x' },
      })
    ).rejects.toMatchObject({ code: 'unknown_field' })
    const connection = await connectApiKeyAs(member, {
      integrationId: 'mine',
      owner: 'user',
      fields: { token: 'mine-token-9' },
    })
    expect(JSON.stringify(connection)).not.toContain('mine-token-9')
    const opened = await readCredentials(db as never, cfgZ, {
      tenantId: w.tenant.id,
      connectionId: connection.id,
    })
    expect(opened.values).toEqual({ token: 'mine-token-9' })
    // `mine` is personal only: an organisation connection is refused.
    await expect(
      connectApiKeyAs(scopeIn(w, 'admin'), {
        integrationId: 'mine',
        owner: 'org',
        fields: { token: 't' },
      })
    ).rejects.toMatchObject({ code: 'user_connections_off' })
  })
})
