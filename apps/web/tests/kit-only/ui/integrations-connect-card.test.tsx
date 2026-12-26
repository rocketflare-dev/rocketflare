/**
 * The chat Connect card: an integration tool's `not_connected` answer becomes a card with the
 * service's mark and name, one plain sentence and one Connect button. Connect starts the person's
 * OWN connection and the sign-in returns to the same conversation; an API-key service opens its
 * key form in place; where people may not connect their own account the card says to ask an
 * administrator and has no button. Plain words, no jargon.
 */

import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { UnitChatCards } from '@rocketflare/kit-ui/components/chat/UnitChatCards'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const CONV = '12121212-1212-4121-8121-121212121212'
const ID = '00000000-0000-4000-8000-000000000900'

const descriptor = (over: Record<string, unknown>) => ({
  id: 'notes',
  unit: 'notes-domain',
  title: 'Notes',
  description: 'Keeps your notes.',
  iconUrl: null,
  auth: ['oauth2'],
  oauthFlows: ['auth_code'],
  ownership: 'user',
  many: false,
  credentialFields: [],
  permissions: [],
  available: true,
  baseUrl: null,
  ...over,
})

const installation = (policy = true) => ({
  id: ID,
  integrationId: 'notes',
  enabled: true,
  appMode: 'operator',
  hasOwnAppSecret: false,
  ownAppClientId: null,
  ownAppSecretExpiresAt: null,
  externalTenantId: null,
  baseUrl: null,
  policy: { allowUserConnections: policy, extraScopes: [] },
  settings: {},
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  updatedByUserId: null,
})

const overviewOf = (integration: Record<string, unknown>, policy = true) => ({
  items: [
    {
      integration: descriptor(integration),
      installation: installation(policy),
      organisationConnections: [],
      myConnections: [],
    },
  ],
})

const CARD = [{ name: 'notes-domain.connect-integration', value: { integrationId: 'notes' } }]
const CONNECT = 'POST /api/integrations/notes/connections'

function session() {
  const role = roleThatCan('manage', 'IntegrationConnection')
  if (!role) return null
  return makeSession({
    tenant: makeTenant({ role }),
    features: ['integrations'],
    permissions: rulesFor(role, false, ['integrations']),
  })
}

function show(overview: unknown, extra: Record<string, unknown> = {}) {
  const fetchMock = stubFetch({ '/api/integrations': overview, ...extra })
  return fetchMock
}

const render = (s: NonNullable<ReturnType<typeof session>>) =>
  renderWithProviders(<UnitChatCards cards={CARD} context={{ conversationId: CONV }} />, {
    session: s,
  })

/** Words that mean nothing to someone who has never heard of how a sign-in works. */
const JARGON = /oauth|token|scope|webhook|endpoint|tenant|payload|api key|notes_|_list|\bid\b/i

describe('the chat Connect card', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R6: a not-connected answer shows the service, one plain sentence and one Connect button, with no jargon', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    show(overviewOf({}))
    render(s)
    const card = await screen.findByTestId('connect-integration-card')
    expect(within(card).getByText('Notes')).toBeInTheDocument()
    expect(within(card).getByText('You have not connected Notes yet.')).toBeInTheDocument()
    expect(within(card).getAllByRole('button')).toHaveLength(1)
    expect(within(card).getByRole('button', { name: 'Connect' })).toBeInTheDocument()
    expect(card.textContent).not.toMatch(JARGON)
  })

  it('R2: Connect starts the person’s own sign-in and returns to the same conversation', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const fetchMock = show(overviewOf({}), {
      [CONNECT]: { kind: 'redirect', url: 'https://login.example.test/go' },
    })
    render(s)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.example.test/go'))
    expect(requestBody(fetchMock, CONNECT)).toMatchObject({
      method: 'oauth2',
      owner: 'user',
      returnTo: `/chat/${CONV}`,
    })
  })

  it('a connected account that lacks a permission is offered Reconnect, for that connection', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() })
    const answer = overviewOf({})
    const [item] = answer.items
    const mine = {
      id: ID,
      integrationId: 'notes',
      installationId: ID,
      ownerType: 'user',
      ownerUserId: ID,
      label: 'Mine',
      externalAccountId: null,
      state: 'healthy',
      scopes: [],
      lastProblem: null,
      healthCheckedAt: null,
      lastUsedAt: null,
      credentialExpiresAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      createdByUserId: null,
      needsPermission: ['Files', 'Mail'],
    }
    const fetchMock = show(
      { items: [{ ...item, myConnections: [mine] }] },
      { [CONNECT]: { kind: 'redirect', url: 'https://login.example.test/go' } }
    )
    render(s)
    const card = await screen.findByTestId('connect-integration-card')
    expect(within(card).getByText(/^Files and Mail need your permission/)).toBeVisible()
    fireEvent.click(within(card).getByRole('button', { name: 'Reconnect' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, CONNECT)).toMatchObject({ owner: 'user', connectionId: ID })
    )
  })

  it('R2: a service that takes a key opens its form in place and connects as the person', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    const fetchMock = show(
      overviewOf({
        auth: ['api_key'],
        oauthFlows: [],
        credentialFields: [{ name: 'apiKey', label: 'Key', secret: true }],
      }),
      { [CONNECT]: { kind: 'connected', connection: {} } }
    )
    render(s)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    const field = await screen.findByLabelText('Key')
    fireEvent.change(field, { target: { value: 'sk-test' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Connect' }).at(-1) as HTMLElement)
    await waitFor(() =>
      expect(requestBody(fetchMock, CONNECT)).toMatchObject({
        method: 'api_key',
        owner: 'user',
        fields: { apiKey: 'sk-test' },
      })
    )
  })

  it('R6: where people may not connect their own account the card says to ask an administrator, with no button', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    for (const overview of [overviewOf({}, false), overviewOf({ ownership: 'org' })]) {
      show(overview)
      const view = render(s)
      const card = await screen.findByTestId('connect-integration-card')
      expect(within(card).getByText(/Ask an administrator/)).toBeInTheDocument()
      expect(within(card).queryByRole('button')).toBeNull()
      expect(card.textContent).not.toMatch(JARGON)
      view.unmount()
    }
  })

  it('R1: a remote MCP server’s tool makes the same card in kit:integrations’ namespace, and Connect connects the person to that server, under its logo', async ({
    skip,
  }) => {
    const s = session()
    if (!s) return skip('no role of this app manages its own connections')
    const SERVER = '00000000-0000-4000-8000-000000000901'
    const connect = `POST /api/integrations/mcp/servers/${SERVER}/connections`
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const fetchMock = stubFetch({
      '/api/integrations/mcp/servers': {
        items: [
          {
            id: SERVER,
            slug: 'acme',
            title: 'Acme tracker',
            url: 'https://mcp.acme.example.com/mcp',
            auth: { kind: 'oauth2' },
            ownership: 'both',
            logo: 'data:image/png;base64,iVBORw0KGgo=',
            toolsFetchedAt: '2026-12-01T00:00:00Z',
            toolCount: 2,
            exposedToolCount: 1,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            createdByUserId: null,
            updatedByUserId: null,
          },
        ],
      },
      [connect]: { kind: 'redirect', url: 'https://login.acme.example.com/go' },
    })
    renderWithProviders(
      <UnitChatCards
        cards={[
          {
            name: 'kit:integrations.connect-integration',
            value: { integrationId: 'mcp', mcpServerId: SERVER },
          },
        ]}
        context={{ conversationId: CONV }}
      />,
      { session: s }
    )
    const card = await screen.findByTestId('connect-integration-card')
    expect(within(card).getByText('You have not connected Acme tracker yet.')).toBeInTheDocument()
    // The service's logo as the app keeps it: nothing loads from the service.
    expect(card.querySelector('img')?.getAttribute('src')).toBe(
      'data:image/png;base64,iVBORw0KGgo='
    )
    expect(card.textContent).not.toMatch(JARGON)
    fireEvent.click(within(card).getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.acme.example.com/go'))
    expect(requestBody(fetchMock, connect)).toMatchObject({
      owner: 'user',
      returnTo: `/chat/${CONV}`,
    })
  })
})
