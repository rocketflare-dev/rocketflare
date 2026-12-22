/** `integrations list | status | test`: plain status words, the contract's routes, exit codes. */
import { afterEach, describe, expect, it } from 'vitest'
import {
  runIntegrationsList,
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
