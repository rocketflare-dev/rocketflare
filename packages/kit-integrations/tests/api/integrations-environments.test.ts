/**
 * A vendor whose sandbox and production are different hosts: a connection belongs to the environment
 * it was made in, whatever the config says later, so neither's token, code or refresh token is ever
 * sent to the other.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { createIntegrationClient } from '../../src/client/client'
import { completeConnectAs, startConnectAs } from '../../src/connect'
import { disconnectConnectionAs, type IntegrationsScope } from '../../src/connections'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { putCredential, readCredentials } from '../../src/internal/credentials'
import { type IntegrationUnit, registeredIntegration } from '../../src/registry'
import { cfg } from './integrations-fixture'
import { fakeVendor, json, tokens, type VendorCall } from './integrations-vendor'
import { rowOf, scopeIn, type World, world } from './integrations-world'

const at = (host: string) => ({
  baseUrl: `https://${host}`,
  hosts: [host],
  oauth: {
    authorizeUrl: `https://${host}/authorize`,
    tokenUrl: `https://${host}/token`,
    revocationUrl: `https://${host}/revoke`,
  },
})
const SANDBOX = 'api.sandbox.books.example.com'
const LIVE = 'api.books.example.com'
const books = defineIntegration({
  id: 'books',
  title: 'Books',
  description: 'Read the books.',
  hosts: [],
  environments: {
    configKey: 'BOOKS_ENVIRONMENT',
    options: { sandbox: at(SANDBOX), production: at(LIVE) },
  },
  auth: [
    oauth2Auth({
      scopes: [],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'BOOKS_CLIENT_ID', clientSecretKey: 'BOOKS_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  identify: async client => {
    const res = await client.fetch('/v2/company')
    return { label: ((await res.json()) as { name: string }).name }
  },
})
const units = [
  { id: 'fixture-books', kind: 'plugin', integrations: [books] },
] as unknown as readonly IntegrationUnit[]
const cfgIn = (environment?: string) =>
  ({
    ...cfg,
    BOOKS_CLIENT_ID: 'client',
    BOOKS_CLIENT_SECRET: 'secret',
    ...(environment ? { BOOKS_ENVIRONMENT: environment } : {}),
  }) as unknown as IntegrationsScope['cfg']

const db = setupTestDatabase()
let w: World
let vendor: ReturnType<typeof fakeVendor>
let issued: number
beforeEach(async () => {
  w = await world(db)
  issued = 0
  // Every token says which host gave it.
  vendor = fakeVendor(call => {
    const from = call.url.hostname === SANDBOX ? 'sandbox' : 'live'
    if (call.url.pathname === '/token') {
      issued++
      return tokens(`${from}-access-${issued}`, { refresh_token: `${from}-refresh-${issued}` })
    }
    return json({ name: `${from} company` })
  })
  await updateInstallationAs(scope('sandbox'), 'books', { enabled: true })
})
const scope = (environment?: string) =>
  scopeIn(w, 'admin', [], { units, cfg: cfgIn(environment), client: { fetch: vendor.fetch } })
const begin = async (environment: string, reconnectId?: string) =>
  new URL(
    (
      await startConnectAs(scope(environment), {
        integrationId: 'books',
        owner: 'org',
        flow: 'auth_code',
        redirectUri: 'https://app.example.com/api/integrations/callback',
        ...(reconnectId ? { reconnectId } : {}),
      })
    ).url
  )
const finish = (environment: string, url: URL) =>
  completeConnectAs(scope(environment), {
    state: url.searchParams.get('state') as string,
    params: { code: 'the-code' },
  })
const connect = async (environment: string) => finish(environment, await begin(environment))
async function clientIn(environment: string, id: string, fetch = vendor.fetch) {
  const registered = registeredIntegration(units, 'books')
  if (!registered) throw new Error('unregistered')
  return createIntegrationClient(
    { db: db as never, cfg: cfgIn(environment), units, fetch },
    {
      registered,
      row: await rowOf(w, id),
      acting: { actor: systemActor('fixture-books'), userId: null, actingAs: 'system:x' },
      baseUrl: null,
    }
  )
}
const expire = (id: string, access: string) =>
  putCredential(
    db as never,
    cfgIn(),
    { tenantId: w.tenant.id, connectionId: id },
    { name: 'access', value: access, expiresAt: new Date(Date.now() - 1000) }
  )
/** Everything a call carried that could be a secret of an environment. */
const carried = (call: VendorCall) => `${call.headers.get('authorization')} ${call.body}`
/** No host was sent anything the other gave. */
function nothingCrossed() {
  for (const call of vendor.calls) {
    expect(carried(call)).not.toContain(call.url.hostname === SANDBOX ? 'live-' : 'sandbox-')
  }
}

describe('a connection stays in the environment it was made in', () => {
  it('its calls, refreshes and revocation, after the config changes', async () => {
    const made = await connect('sandbox')
    expect(made).toMatchObject({ environment: 'sandbox', label: 'sandbox company' })
    vendor.calls.length = 0
    await expire(made.id, 'sandbox-stale')

    const client = await clientIn('production', made.id)
    expect(client.environment).toBe('sandbox')
    expect(client.baseUrl).toBe(`https://${SANDBOX}`)
    await client.fetch('/v2/company')
    await expect(client.fetch(`https://${LIVE}/v2/company`)).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    await disconnectConnectionAs(scope('production'), made.id)
    expect(vendor.calls.map(c => `${c.url.hostname}${c.url.pathname}`)).toEqual([
      `${SANDBOX}/token`,
      `${SANDBOX}/v2/company`,
      `${SANDBOX}/revoke`,
    ])
    nothingCrossed()
  })

  it('a sign-in finishes where it was started', async () => {
    const url = await begin('sandbox')
    expect(url.hostname).toBe(SANDBOX)
    const made = await finish('production', url)
    expect(made.environment).toBe('sandbox')
    expect(new Set(vendor.calls.map(c => c.url.hostname))).toEqual(new Set([SANDBOX]))
  })

  it('reconnecting moves it to the environment the config names now', async () => {
    const made = await connect('sandbox')
    const old = await clientIn('sandbox', made.id)
    const again = await finish('production', await begin('production', made.id))
    expect(again).toMatchObject({ id: made.id, environment: 'production' })
    // A client that held the connection as it was sends the new token nowhere.
    vendor.calls.length = 0
    await expect(old.fetch('/v2/company')).rejects.toMatchObject({ code: 'needs_reconnect' })
    expect(vendor.calls).toHaveLength(0)
    expect((await rowOf(w, made.id)).state).toBe('healthy')
    await (await clientIn('production', made.id)).fetch('/v2/company')
    expect(vendor.calls.map(c => c.url.hostname)).toEqual([LIVE])
    nothingCrossed()
  })

  /** A sandbox client whose connection is made again, in production, while `during` is answered. */
  async function racing(id: string, during: string) {
    let once = false
    const fetch = (async (input: string | URL, init?: RequestInit) => {
      const response = await vendor.fetch(input, init)
      if (once || new URL(String(input)).pathname !== during) return response
      once = true
      await finish('production', await begin('production', id))
      return during === '/token' ? response : json({}, { status: 401 })
    }) as typeof globalThis.fetch
    return clientIn('sandbox', id, fetch)
  }

  it('a refresh that ends after a reconnect elsewhere stores nothing over it', async () => {
    const made = await connect('sandbox')
    await expire(made.id, 'sandbox-stale')
    const client = await racing(made.id, '/token')
    await client.fetch('/v2/company').catch(() => {})
    const { values } = await readCredentials(db as never, cfgIn(), {
      tenantId: w.tenant.id,
      connectionId: made.id,
    })
    expect(values.access).toMatch(/^live-/)
    expect(values.refresh).toMatch(/^live-/)
    nothingCrossed()
  })

  it('a call refused while it was reconnected elsewhere is not sent again with the new token', async () => {
    const made = await connect('sandbox')
    const client = await racing(made.id, '/v2/company')
    await expect(client.fetch('/v2/company')).rejects.toMatchObject({ code: 'needs_reconnect' })
    nothingCrossed()
    expect((await rowOf(w, made.id)).state).toBe('healthy')
  })
})

describe('a connection moved in by a migration', () => {
  it('works in the environment its row names, and calls nowhere when it names none', async () => {
    const made = await connect('sandbox')
    const set = (environment: string | null) =>
      db
        .update(integrationConnections)
        .set({ environment })
        .where(eq(integrationConnections.id, made.id))
    vendor.calls.length = 0
    await set('sandbox')
    await (await clientIn('production', made.id)).fetch('/v2/company')
    expect(vendor.calls.map(c => c.url.hostname)).toEqual([SANDBOX])
    vendor.calls.length = 0
    for (const unknown of [null, 'staging', 'constructor']) {
      await set(unknown)
      const client = await clientIn('production', made.id)
      await expect(client.fetch(`https://${LIVE}/v2/company`)).rejects.toMatchObject({
        code: 'needs_reconnect',
      })
      await expect(client.credentials()).rejects.toMatchObject({ code: 'needs_reconnect' })
    }
    expect(vendor.calls).toHaveLength(0)
    expect((await rowOf(w, made.id)).state).toBe('needs_reconnect')
  })
})

it('with no environment configured, or one the code does not name, nothing connects', async () => {
  for (const environment of [undefined, 'staging']) {
    const { items } = await integrationOverviewAs(scope(environment))
    expect(items[0]?.integration).toMatchObject({ id: 'books', available: false })
    await expect(begin(environment as string)).rejects.toMatchObject({ statusCode: 409 })
  }
  const { items } = await integrationOverviewAs(scope('production'))
  expect(items[0]?.integration).toMatchObject({ available: true })
})
