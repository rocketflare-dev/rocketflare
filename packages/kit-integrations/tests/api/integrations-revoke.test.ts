/**
 * Disconnect and remove revoke the credential at the vendor first, best effort: the refresh token
 * when there is one, through the integration's pinned hosts, and a vendor that fails never keeps a
 * person from disconnecting.
 */
import { integrationConnections, integrationCredentials } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  createConnectionAs,
  disconnectConnectionAs,
  type IntegrationsScope,
  removeConnectionAs,
} from '../../src/connections'
import {
  apiKeyAuth,
  defineIntegration,
  IntegrationDefinitionError,
  oauth2Auth,
} from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import type { IntegrationUnit } from '../../src/registry'
import { fakeVendor, json } from './integrations-vendor'
import { cfgZ, rowOf, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

const oauthAuth = (extra: Record<string, unknown> = {}) =>
  oauth2Auth({
    authorizeUrl: 'https://login.rev.example.com/authorize',
    tokenUrl: 'https://login.rev.example.com/token',
    revocationUrl: 'https://login.rev.example.com/revoke',
    scopes: ['read'],
    pkce: true,
    flows: ['auth_code'],
    operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    ...extra,
  })

const rev = defineIntegration({
  id: 'rev',
  title: 'Rev',
  description: 'An OAuth vendor with an RFC 7009 endpoint.',
  hosts: ['login.rev.example.com', 'api.rev.example.com'],
  auth: [oauthAuth()],
  ownership: 'both',
})

const hooked: string[] = []
const custom = defineIntegration({
  id: 'custom',
  title: 'Custom',
  description: 'An API-key vendor with its own revoke call.',
  hosts: ['api.custom.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
  ],
  ownership: 'both',
  revoke: async ({ client, accessToken }) => {
    hooked.push(accessToken ?? '')
    const res = await client.fetch('https://api.custom.example.com/revoke', { method: 'POST' })
    if (!res.ok) throw new Error(`vendor said ${res.status} for ${accessToken}`)
  },
})

const plain = defineIntegration({
  id: 'plain',
  title: 'Plain',
  description: 'No revocation declared.',
  hosts: ['api.plain.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
  ],
  ownership: 'both',
})

const units = [
  { id: 'fixture-revoke', kind: 'plugin', integrations: [rev, custom, plain] },
] as unknown as readonly IntegrationUnit[]

function logs() {
  const lines: unknown[][] = []
  return { lines, logger: { warn: (...args: unknown[]) => void lines.push(args) } }
}

async function connected(
  w: World,
  integrationId: string,
  creds: { name: string; value: string }[],
  extra: Partial<IntegrationsScope>
) {
  const admin = scopeIn(w, 'admin', [], { units, ...extra })
  await updateInstallationAs(admin, integrationId, { enabled: true, policy: {} })
  const made = await createConnectionAs(admin, {
    integrationId,
    owner: 'org',
    label: integrationId,
  })
  for (const c of creds) {
    await putCredential(w.db as never, cfgZ, { tenantId: w.tenant.id, connectionId: made.id }, c)
  }
  return { admin, id: made.id }
}

const tokenCreds = [
  { name: 'access', value: 'ACCESS-SECRET' },
  { name: 'refresh', value: 'REFRESH-SECRET' },
]

describe('revoking at the vendor', () => {
  it('R1 disconnect revokes the refresh token at the declared RFC 7009 endpoint, with the app’s client authentication, then deletes the credentials', async () => {
    const w = await world(db)
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    const { admin, id } = await connected(w, 'rev', tokenCreds, { client: { fetch: vendor.fetch } })
    const result = await disconnectConnectionAs(admin, id)
    expect(result).toMatchObject({ state: 'disconnected', lastProblem: null })
    expect(vendor.calls).toHaveLength(1)
    const [call] = vendor.calls
    expect(call?.method).toBe('POST')
    expect(call?.url.href).toBe('https://login.rev.example.com/revoke')
    const body = new URLSearchParams(call?.body ?? '')
    expect(body.get('token')).toBe('REFRESH-SECRET')
    expect(body.get('token_type_hint')).toBe('refresh_token')
    expect(body.get('client_id')).toBe('zed-client')
    expect(body.get('client_secret')).toBe('zed-secret')
    const left = await w.db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, id))
    expect(left).toHaveLength(0)
  })

  it('R1 remove revokes too, and falls back to the access token when there is no refresh token', async () => {
    const w = await world(db)
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    const { admin, id } = await connected(w, 'rev', [tokenCreds[0] as never], {
      client: { fetch: vendor.fetch },
    })
    await removeConnectionAs(admin, id)
    const body = new URLSearchParams(vendor.calls[0]?.body ?? '')
    expect(body.get('token')).toBe('ACCESS-SECRET')
    expect(body.get('token_type_hint')).toBe('access_token')
    const gone = await w.db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, id))
    expect(gone).toHaveLength(0)
  })

  it('R1 an integration’s own revoke(ctx) is called before the credentials are deleted', async () => {
    const w = await world(db)
    hooked.length = 0
    const vendor = fakeVendor(() => new Response(null, { status: 204 }))
    const { admin, id } = await connected(w, 'custom', [{ name: 'token', value: 'KEY-SECRET' }], {
      client: { fetch: vendor.fetch },
    })
    await disconnectConnectionAs(admin, id)
    expect(hooked).toEqual(['KEY-SECRET'])
    expect(vendor.calls.map(c => c.url.href)).toEqual(['https://api.custom.example.com/revoke'])
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer KEY-SECRET')
  })

  it('R2 a vendor 500 still disconnects, notes it in plain words on the connection and logs no secret', async () => {
    const w = await world(db)
    const { lines, logger } = logs()
    const vendor = fakeVendor(() => json({ error: 'REFRESH-SECRET boom' }, { status: 500 }))
    const { admin, id } = await connected(w, 'rev', tokenCreds, {
      client: { fetch: vendor.fetch },
      logger,
    })
    const result = await disconnectConnectionAs(admin, id)
    expect(result.state).toBe('disconnected')
    expect(result.lastProblem).toMatchObject({ code: 'revoke_failed' })
    expect(result.lastProblem?.message).toMatch(/could not be told to revoke/)
    expect((await rowOf(w, id)).state).toBe('disconnected')
    expect(lines).toHaveLength(1)
    const logged = JSON.stringify(lines)
    for (const secret of [
      'REFRESH-SECRET',
      'ACCESS-SECRET',
      'zed-secret',
      'login.rev.example.com',
    ]) {
      expect(logged).not.toContain(secret)
    }
  })

  it('R2 a vendor that times out or is unreachable never blocks a remove, and a throwing revoke hook never blocks a disconnect', async () => {
    const w = await world(db)
    const { lines, logger } = logs()
    const down = fakeVendor(() => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    const a = await connected(w, 'rev', tokenCreds, { client: { fetch: down.fetch }, logger })
    await removeConnectionAs(a.admin, a.id)
    expect(
      await w.db.select().from(integrationConnections).where(eq(integrationConnections.id, a.id))
    ).toHaveLength(0)

    const refusing = fakeVendor(() => new Response(null, { status: 503 }))
    hooked.length = 0
    const b = await connected(w, 'custom', [{ name: 'token', value: 'KEY-SECRET' }], {
      client: { fetch: refusing.fetch },
      logger,
    })
    const result = await disconnectConnectionAs(b.admin, b.id)
    expect(result.state).toBe('disconnected')
    expect(result.lastProblem?.code).toBe('revoke_failed')
    expect(lines).toHaveLength(2)
    expect(JSON.stringify(lines)).not.toContain('KEY-SECRET')
  })

  it('R2 an integration without revoke disconnects as before, with no vendor call', async () => {
    const w = await world(db)
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    const { admin, id } = await connected(w, 'plain', [{ name: 'token', value: 'T' }], {
      client: { fetch: vendor.fetch },
    })
    const result = await disconnectConnectionAs(admin, id)
    expect(result).toMatchObject({ state: 'disconnected', lastProblem: null })
    expect(vendor.calls).toHaveLength(0)
  })

  it('R1 a revocation URL off the pinned hosts is refused at definition', () => {
    expect(() =>
      defineIntegration({
        id: 'bad',
        title: 'Bad',
        description: 'Revokes elsewhere.',
        hosts: ['login.rev.example.com'],
        auth: [oauthAuth({ revocationUrl: 'https://evil.example.net/revoke' })],
        ownership: 'org',
      })
    ).toThrow(IntegrationDefinitionError)
    expect(() =>
      defineIntegration({
        id: 'bad',
        title: 'Bad',
        description: 'Revokes in the clear.',
        hosts: ['login.rev.example.com'],
        auth: [oauthAuth({ revocationUrl: 'http://login.rev.example.com/revoke' })],
        ownership: 'org',
      })
    ).toThrow(/revocationUrl/)
  })
})
