/** `integrations tools | products | share`: the bodies each sends, and what a person reads back. */
import { afterEach, describe, expect, it } from 'vitest'
import {
  runIntegrationsProducts,
  runIntegrationsShare,
  runIntegrationsTools,
} from '../../src/commands/integration-choices'
import { exitCodeFor } from '../../src/errors'
import {
  captureError,
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  tempStore,
  testContext,
} from './helpers'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

const SERVER = '33333333-2222-4111-8000-000000000003'
const CONN = '33333333-2222-4111-8000-000000000001'
const AT = '2026-12-20T10:00:00.000Z'

const tool = (name: string, approval: string, more: object = {}) => ({
  name,
  title: null,
  description: null,
  readOnlyHint: true,
  approval,
  sideEffects: null,
  effectiveSideEffects: 'read',
  agentName: `zed_${name}`,
  problem: null,
  ...more,
})
const installation = {
  id: CONN,
  integrationId: 'zed',
  enabled: true,
  appMode: 'operator',
  hasOwnAppSecret: false,
  ownAppClientId: null,
  ownAppSecretExpiresAt: null,
  externalTenantId: null,
  baseUrl: null,
  policy: { allowUserConnections: true, extraScopes: [] },
  settings: {},
  createdAt: AT,
  updatedAt: AT,
  updatedByUserId: null,
}
const zed = {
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
  organisationConnections: [],
  myConnections: [],
  declaredTools: {
    policy: 'any',
    appTools: true,
    fetchedAt: null,
    tools: [
      tool('list', 'allow', { mine: 'ask' }),
      tool('send', 'ask', { asksSometimes: true, mine: null }),
    ],
    missing: [],
  },
  products: [
    { key: 'mail', title: 'Mail', permissions: ['Read mail'], on: false, fetchedAt: null },
  ],
}
const server = {
  id: SERVER,
  slug: 'acme',
  title: 'Acme',
  url: 'https://mcp.acme.example.com',
  auth: { kind: 'none' },
  ownership: 'both',
  shareOrganisationAccount: false,
  logo: null,
  toolCount: 1,
  exposedToolCount: 1,
  toolsFetchedAt: AT,
  createdAt: AT,
  createdByUserId: null,
  updatedAt: AT,
  updatedByUserId: null,
}

type Handlers = Parameters<typeof mockFetch>[0]
async function run(more: Handlers = {}) {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({
    serverUrl: 'http://server.test',
    apiKey: TEST_KEY,
    tenantId: TENANT_ID,
    tenantName: 'Acme',
  })
  const api = mockFetch({
    '/api/integrations': () => jsonResponse({ items: [zed] }),
    '/api/integrations/mcp/servers': () => jsonResponse({ items: [server] }),
    '/api/integrations/zed/installation': () => jsonResponse(installation),
    '/api/integrations/zed/my-tools': () => new Response(null, { status: 204 }),
    [`/api/integrations/mcp/servers/${SERVER}`]: () => jsonResponse(server),
    ...more,
  })
  const { ctx, out } = await testContext({ store: t.store, fetch: api.fetch })
  const sent = () =>
    api.calls
      .filter(c => (c.init.method ?? 'GET') !== 'GET')
      .map(c => [c.init.method, c.url.pathname, JSON.parse(String(c.init.body))])
  return { ctx, out, sent }
}

describe('integrations tools', () => {
  it('says a tool’s warning when it was just set to Always allow, and not otherwise', async () => {
    const warning = 'It may send mail.'
    const items = [
      {
        ...zed,
        declaredTools: { ...zed.declaredTools, tools: [tool('send', 'ask', { warning })] },
      },
    ]
    const { ctx, out } = await run({ '/api/integrations': () => jsonResponse({ items }) })
    await runIntegrationsTools(ctx, 'zed')
    expect(out.content()).not.toContain(warning)
    await runIntegrationsTools(ctx, 'zed', { allow: ['send'] })
    expect(out.content()).toContain(`send: ${warning}`)
  })

  it('lists each tool with the organisation’s choice and the person’s own, in the screens’ words', async () => {
    const { ctx, out, sent } = await run()
    await runIntegrationsTools(ctx, 'zed')
    expect(out.content()).toMatch(/list\s+Always allow\s+Needs approval/)
    expect(out.content()).toMatch(/send\s+Needs approval, for some uses/)
    expect(sent()).toEqual([])
  })

  it('sets the organisation’s choices on the installation, and one’s own on one’s account', async () => {
    const { ctx, sent } = await run()
    await runIntegrationsTools(ctx, 'zed', { allow: ['send'], off: ['list'] })
    await runIntegrationsTools(ctx, 'zed', { mine: true, ask: ['list'], default: ['send'] })
    expect(sent()).toEqual([
      [
        'PUT',
        '/api/integrations/zed/installation',
        { policy: { tools: { send: { approval: 'allow' }, list: { approval: 'off' } } } },
      ],
      [
        'PUT',
        '/api/integrations/zed/my-tools',
        {
          tools: [
            { name: 'list', approval: 'ask' },
            { name: 'send', approval: null },
          ],
        },
      ],
    ])
  })

  it('refuses what could not mean one thing before it calls the server', async () => {
    const { ctx, sent } = await run()
    for (const options of [{ allow: ['list'], off: ['list'] }, { default: ['list'] }]) {
      expect(exitCodeFor(await captureError(runIntegrationsTools(ctx, 'zed', options)))).toBe(1)
    }
    expect((await captureError(runIntegrationsTools(ctx, 'nope'))).message).toContain('nope')
    expect(sent()).toEqual([])
  })

  it('exits 3 when the server refuses a person who is not an admin', async () => {
    const { ctx } = await run({
      '/api/integrations/zed/installation': () =>
        jsonResponse({ error: 'Forbidden', statusCode: 403 }, 403),
    })
    const error = await captureError(runIntegrationsTools(ctx, 'zed', { off: ['list'] }))
    expect(exitCodeFor(error)).toBe(3)
  })
})

describe('integrations products', () => {
  it('turns the ones named on or off and lists them', async () => {
    const { ctx, out, sent } = await run()
    await runIntegrationsProducts(ctx, 'zed', { on: ['mail'] })
    expect(sent()).toEqual([
      ['PUT', '/api/integrations/zed/installation', { policy: { servers: { mail: true } } }],
    ])
    expect(out.content()).toMatch(/mail\s+Mail\s+No\s+Read mail/)
    const none = await captureError(runIntegrationsProducts(ctx, 'acme'))
    expect(none.message).toContain('no products')
  })
})

describe('integrations share', () => {
  it('shares an integration’s or an AI tool connection’s account, saying what that opens', async () => {
    const { ctx, out, sent } = await run()
    await runIntegrationsShare(ctx, 'zed', 'on')
    expect(out.content()).toContain('read and change whatever that account can')
    await runIntegrationsShare(ctx, 'acme', 'off')
    expect(sent()).toEqual([
      ['PUT', '/api/integrations/zed/installation', { policy: { shareOrganisationAccount: true } }],
      ['PATCH', `/api/integrations/mcp/servers/${SERVER}`, { shareOrganisationAccount: false }],
    ])
    expect(exitCodeFor(await captureError(runIntegrationsShare(ctx, 'zed', 'maybe')))).toBe(1)
  })
})
