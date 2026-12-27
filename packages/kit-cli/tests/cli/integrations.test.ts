/** `integrations list | status | connect | test`: plain status words, the contract's routes, exit codes. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  runIntegrationsConnect,
  runIntegrationsEndpoints,
  runIntegrationsList,
  runIntegrationsSettings,
  runIntegrationsStatus,
  runIntegrationsTest,
} from '../../src/commands/integrations'
import { exitCodeFor } from '../../src/errors'
import {
  captureError,
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  tempStore,
  testContext,
  USER_ID,
} from './helpers'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

async function loggedIn() {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({
    serverUrl: 'http://server.test',
    apiKey: TEST_KEY,
    tenantId: TENANT_ID,
    tenantName: 'Acme',
  })
  return t.store
}

const CONN = '33333333-2222-4111-8000-000000000001'
const INSTALL = '33333333-2222-4111-8000-000000000002'
const connection = (state: string, over: Record<string, unknown> = {}) => ({
  id: CONN,
  integrationId: 'zed',
  installationId: INSTALL,
  ownerType: 'org',
  ownerUserId: null,
  label: 'Zed workspace',
  externalAccountId: null,
  state,
  scopes: [],
  lastProblem: null,
  healthCheckedAt: null,
  lastUsedAt: '2026-12-20T10:00:00.000Z',
  credentialExpiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  createdByUserId: USER_ID,
  ...over,
})
const page = (items: unknown[]) => ({
  items,
  pagination: { page: 1, pageSize: 25, total: items.length, totalPages: 1 },
})

describe('integrations', () => {
  it('list words each state as the screens do and sends the filters the contract names', async () => {
    const store = await loggedIn()
    const api = mockFetch({
      '/api/integrations/connections': () =>
        jsonResponse(page([connection('needs_reconnect'), connection('healthy', { id: INSTALL })])),
    })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    await runIntegrationsList(ctx, { integration: 'zed', owner: 'org' })
    const text = out.content()
    expect(text).toMatch(/Integration\s+Name\s+Belongs to\s+Status/)
    expect(text).toContain('Reconnect needed')
    expect(text).toContain('Connected')
    expect(text).not.toMatch(/needs_reconnect|healthy/)
    const url = new URL(api.calls[0]?.url ?? '')
    expect(url.searchParams.get('integrationId')).toBe('zed')
    expect(url.searchParams.get('owner')).toBe('org')
  })

  it('list refuses an unknown --owner before calling the server', async () => {
    const store = await loggedIn()
    const api = mockFetch({})
    const { ctx } = await testContext({ store, fetch: api.fetch })
    const error = await captureError(runIntegrationsList(ctx, { owner: 'everyone' as never }))
    expect(exitCodeFor(error)).toBe(1)
    expect(api.calls).toHaveLength(0)
  })

  it('status tallies connections by plain status and --json is the raw body', async () => {
    const store = await loggedIn()
    const body = {
      items: [
        {
          integration: {
            id: 'zed',
            unit: 'fixture',
            title: 'Zed',
            description: 'Things in Zed.',
            iconUrl: null,
            auth: ['oauth2'],
            oauthFlows: ['auth_code'],
            ownership: 'both',
            many: false,
            credentialFields: [],
            permissions: [],
            available: true,
            baseUrl: null,
          },
          installation: null,
          organisationConnections: [connection('degraded'), connection('healthy', { id: INSTALL })],
          myConnections: [],
        },
      ],
    }
    const api = mockFetch({ '/api/integrations': () => jsonResponse(body) })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    await runIntegrationsStatus(ctx, 'zed')
    expect(out.content()).toContain('1 needs attention, 1 connected')
    const raw = await testContext({ store, fetch: api.fetch, json: true })
    await runIntegrationsStatus(raw.ctx)
    expect(JSON.parse(raw.out.content()).items).toHaveLength(1)
    const missing = await captureError(runIntegrationsStatus(ctx, 'nope'))
    expect(missing.message).toContain('No integration called nope')
  })

  it('test prints the problem in plain words and exits 1 for a connection that is not working', async () => {
    const store = await loggedIn()
    const api = mockFetch({
      [`/api/integrations/connections/${CONN}/test`]: () =>
        jsonResponse({
          state: 'needs_reconnect',
          checkedAt: '2026-12-22T10:00:00.000Z',
          problem: {
            code: 'needs_reconnect',
            message: 'Zed stopped accepting our sign-in. Reconnect it to keep it up to date.',
            at: '2026-12-22T10:00:00.000Z',
          },
        }),
    })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    const error = await captureError(runIntegrationsTest(ctx, CONN))
    expect(exitCodeFor(error)).toBe(1)
    expect(api.calls[0]?.init.method).toBe('POST')
    expect(out.content()).toContain('Reconnect needed')
    expect(out.content()).toContain('Zed stopped accepting our sign-in')
  })

  it('test succeeds quietly for a healthy connection', async () => {
    const store = await loggedIn()
    const api = mockFetch({
      [`/api/integrations/connections/${CONN}/test`]: () =>
        jsonResponse({ state: 'healthy', checkedAt: '2026-12-22T10:00:00.000Z', problem: null }),
    })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    await runIntegrationsTest(ctx, CONN)
    expect(out.content()).toContain('Connected')
  })
})

describe('integrations connect', () => {
  const SECRET = 'sk_live_do-not-print-0123456789'
  const descriptor = (over: Record<string, unknown> = {}) => ({
    id: 'crm',
    unit: 'crm',
    title: 'Crm',
    description: 'Contacts in the CRM.',
    iconUrl: null,
    auth: ['api_key'],
    oauthFlows: [],
    ownership: 'both',
    many: false,
    credentialFields: [{ name: 'apiKey', label: 'API key', secret: true }],
    permissions: [],
    available: true,
    baseUrl: null,
    ...over,
  })
  const installation = (enabled: boolean) => ({
    id: INSTALL,
    integrationId: 'crm',
    enabled,
    appMode: 'operator',
    hasOwnAppSecret: false,
    ownAppClientId: null,
    ownAppSecretExpiresAt: null,
    externalTenantId: null,
    baseUrl: null,
    policy: { allowUserConnections: true, extraScopes: [] },
    settings: {},
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    updatedByUserId: null,
  })
  const server = (opts: { enabled: boolean | null; descriptor?: Record<string, unknown> }) =>
    mockFetch({
      '/api/integrations': () =>
        jsonResponse({
          items: [
            {
              integration: descriptor(opts.descriptor),
              installation: opts.enabled === null ? null : installation(opts.enabled),
              organisationConnections: [],
              myConnections: [],
            },
          ],
        }),
      '/api/integrations/crm/installation': () => jsonResponse(installation(true)),
      '/api/integrations/crm/connections': () =>
        jsonResponse({
          kind: 'connected',
          connection: connection('healthy', { integrationId: 'crm', label: 'Crm' }),
        }),
    })
  const bodyOf = (call?: { init: RequestInit }) => JSON.parse(String(call?.init.body ?? '{}'))
  const keyOn = (text = `${SECRET}\n`) => ({ readStdin: async () => text, stdinIsTerminal: false })

  it('R1: connects an organisation key from stdin through the UI routes; the key is in the body only', async () => {
    const store = await loggedIn()
    const api = server({ enabled: true })
    const { ctx, out, log } = await testContext({ store, fetch: api.fetch })
    await runIntegrationsConnect(ctx, 'crm', keyOn())
    const post = api.calls.find(c => c.url.pathname === '/api/integrations/crm/connections')
    expect(post?.init.method).toBe('POST')
    expect(bodyOf(post)).toEqual({ method: 'api_key', owner: 'org', fields: { apiKey: SECRET } })
    expect(api.calls.some(c => c.init.method === 'PUT')).toBe(false)
    expect(out.content()).toContain('Connected Crm for your organisation')
    expect(out.content()).not.toContain(SECRET)
    expect(JSON.stringify(log)).not.toContain(SECRET)
    expect(api.calls.map(c => c.url.href).join(' ')).not.toContain(SECRET)
  })

  it('R1: --key-file is read and --owner user is sent; the key is not echoed, json included', async () => {
    const store = await loggedIn()
    const dir = await mkdtemp(join(tmpdir(), 'rf-key-'))
    const keyFile = join(dir, 'key')
    await writeFile(keyFile, `${SECRET}\n`)
    try {
      const api = server({ enabled: true })
      const { ctx, out } = await testContext({ store, fetch: api.fetch, json: true })
      await runIntegrationsConnect(ctx, 'crm', { keyFile, owner: 'user' })
      const post = api.calls.find(c => c.url.pathname === '/api/integrations/crm/connections')
      expect(bodyOf(post)).toMatchObject({ owner: 'user', fields: { apiKey: SECRET } })
      expect(out.content()).not.toContain(SECRET)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('R1: an integration that is off says so and sends nothing without --enable', async () => {
    const store = await loggedIn()
    const api = server({ enabled: false })
    const { ctx } = await testContext({ store, fetch: api.fetch })
    const error = await captureError(runIntegrationsConnect(ctx, 'crm', keyOn()))
    expect(exitCodeFor(error)).toBe(1)
    expect(error.message).toContain('off for your organisation')
    expect(JSON.stringify(error)).not.toContain(SECRET)
    expect(api.calls.map(c => c.url.pathname)).toEqual(['/api/integrations'])
  })

  it('R1: --enable turns an integration on (also with no installation yet) before it connects', async () => {
    const store = await loggedIn()
    for (const enabled of [false, null]) {
      const api = server({ enabled })
      const { ctx } = await testContext({ store, fetch: api.fetch })
      await runIntegrationsConnect(ctx, 'crm', { ...keyOn(), enable: true })
      expect(api.calls.map(c => `${c.init.method} ${c.url.pathname}`)).toEqual([
        'GET /api/integrations',
        'PUT /api/integrations/crm/installation',
        'POST /api/integrations/crm/connections',
      ])
      expect(bodyOf(api.calls[1])).toEqual({ enabled: true })
    }
  })

  it('R1: refuses a terminal, an empty key, a bad owner and an integration it cannot fill, before sending a key', async () => {
    const store = await loggedIn()
    const run = async (
      options: Parameters<typeof runIntegrationsConnect>[2],
      over?: Record<string, unknown>
    ) => {
      const api = server({ enabled: true, descriptor: over })
      const { ctx } = await testContext({ store, fetch: api.fetch })
      const error = await captureError(runIntegrationsConnect(ctx, 'crm', options))
      expect(api.calls.some(c => c.url.pathname.endsWith('/connections'))).toBe(false)
      return error.message
    }
    expect(await run({ stdinIsTerminal: true })).toContain('--key-file')
    expect(await run(keyOn('  \n'))).toContain('empty')
    expect(await run({ ...keyOn(), owner: 'everyone' as never })).toContain('--owner')
    expect(await run(keyOn(), { auth: ['oauth2'], credentialFields: [] })).toContain('API key')
    expect(
      await run(keyOn(), {
        credentialFields: [
          { name: 'a', label: 'A', secret: true },
          { name: 'b', label: 'B', secret: false },
        ],
      })
    ).toContain('2 fields')
  })

  it('endpoints lists each address to give the vendor, per connection and per shared app', async () => {
    const store = await loggedIn()
    const descriptor = (id: string, webhooks: unknown) => ({
      id,
      unit: 'fixture',
      title: id,
      description: 'x',
      iconUrl: null,
      auth: ['oauth2'],
      oauthFlows: ['auth_code'],
      ownership: 'both',
      many: false,
      credentialFields: [],
      permissions: [],
      available: true,
      baseUrl: null,
      webhooks,
    })
    const item = (id: string, webhooks: unknown) => ({
      integration: descriptor(id, webhooks),
      installation: null,
      organisationConnections: id === 'zed' ? [connection('healthy')] : [],
      myConnections: [],
    })
    const address = `http://server.test/api/hooks/integrations/e/${INSTALL}`
    const api = mockFetch({
      '/api/integrations': () =>
        jsonResponse({
          items: [
            item('zed', { mode: 'endpoint', subscribes: true }),
            item('zoom', { mode: 'app', subscribes: false }),
            item('plain', null),
          ],
        }),
      '/api/integrations/webhooks/endpoints': () =>
        jsonResponse({
          items: [
            {
              id: INSTALL,
              integrationId: 'zed',
              connectionId: CONN,
              url: address,
              subscriptionId: null,
              subscriptionExpiresAt: null,
              previousSecretValidUntil: null,
              createdAt: '2026-12-01T10:00:00.000Z',
              rotatedAt: null,
            },
          ],
        }),
    })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    await runIntegrationsEndpoints(ctx)
    const text = out.content()
    expect(text).toContain(address)
    expect(text).toContain('Zed workspace')
    expect(text).toContain('Not yet')
    expect(text).toContain('http://server.test/api/hooks/integrations/a/zoom')
    expect(text).not.toContain('plain')
    const missing = await captureError(runIntegrationsEndpoints(ctx, 'plain'))
    expect(missing.message).toContain('plain does not receive updates')
  })
})

describe('integrations settings', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    integration: {
      id: 'finder',
      unit: 'finder',
      title: 'Finder',
      description: 'Search.',
      iconUrl: null,
      auth: ['api_key'],
      oauthFlows: [],
      ownership: 'org',
      many: false,
      credentialFields: [{ name: 'apiKey', label: 'Key', secret: true }],
      permissions: [],
      available: true,
      baseUrl: null,
    },
    installation: null,
    organisationConnections: [],
    myConnections: [],
    settingsForm: {
      fields: [
        {
          kind: 'choice',
          name: 'provider',
          label: 'Provider',
          options: [
            { value: 'tav', label: 'Tav' },
            { value: 'bra', label: 'Bra' },
          ],
        },
        { kind: 'text', name: 'region', label: 'Region', optional: true },
      ],
      values: { provider: 'tav' },
      keyFollows: 'provider',
    },
    ...over,
  })
  async function run(changes: string[], over: Record<string, unknown> = {}) {
    const store = await loggedIn()
    const api = mockFetch({
      '/api/integrations': () => jsonResponse({ items: [item(over)] }),
      '/api/integrations/finder/installation': () =>
        jsonResponse({
          id: INSTALL,
          integrationId: 'finder',
          enabled: true,
          appMode: 'operator',
          hasOwnAppSecret: false,
          ownAppClientId: null,
          ownAppSecretExpiresAt: null,
          externalTenantId: null,
          baseUrl: null,
          policy: { allowUserConnections: true, extraScopes: [] },
          settings: {},
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
          updatedByUserId: null,
        }),
    })
    const { ctx, out } = await testContext({ store, fetch: api.fetch })
    return { ctx, out, api, go: () => runIntegrationsSettings(ctx, 'finder', changes) }
  }

  it('shows each setting, its value and its choices', async () => {
    const { out, go, api } = await run([])
    await go()
    expect(out.content()).toMatch(/provider\s+Provider\s+tav\s+tav, bra/)
    expect(out.content()).toMatch(/region\s+Region\s+Not set/)
    expect(api.calls).toHaveLength(1)
  })

  it('changes those named, and says when the keys were removed', async () => {
    const { out, go, api } = await run(['provider=bra', 'region=eu'])
    await go()
    expect(JSON.parse(String(api.calls[1]?.init?.body))).toEqual({
      settings: { provider: 'bra', region: 'eu' },
    })
    expect(out.content()).toMatch(/removed/)
  })

  it('refuses an unknown setting or choice before writing anything', async () => {
    for (const change of ['colour=red', 'provider=nobody', 'provider']) {
      const { go, api } = await run([change])
      expect(exitCodeFor(await captureError(go()))).not.toBe(0)
      expect(api.calls).toHaveLength(1)
    }
  })

  it('connect stops while a setting is still to be chosen', async () => {
    const { ctx, api } = await run([], { needsSetting: 'Provider' })
    const error = await captureError(
      runIntegrationsConnect(ctx, 'finder', { enable: true, readStdin: async () => 'k' })
    )
    expect(String(error)).toContain('Provider')
    expect(api.calls).toHaveLength(1)
  })
})
