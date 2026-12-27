/**
 * An integration that takes a sign-in or a key: the person chooses, for the organisation's account,
 * their own and a reconnect, on the cards and on the chat card. Where only one can be used now,
 * nothing is asked.
 */
import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { UnitChatCards } from '@rocketflare/kit-ui/components/chat/UnitChatCards'
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { connectMethods } from '@rocketflare/kit-ui/display/integrations'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const ID = '00000000-0000-4000-8000-000000000900'
const CONNECT = 'POST /api/integrations/hub/connections'

const connection = (owner: 'org' | 'user', over: Record<string, unknown> = {}) => ({
  id: ID,
  integrationId: 'hub',
  installationId: ID,
  ownerType: owner,
  ownerUserId: owner === 'user' ? ID : null,
  label: 'Acme',
  externalAccountId: null,
  state: 'needs_reconnect',
  scopes: [],
  lastProblem: null,
  healthCheckedAt: null,
  lastUsedAt: null,
  credentialExpiresAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  createdByUserId: null,
  ...over,
})

const overview = (
  over: {
    integration?: Record<string, unknown>
    policy?: Record<string, unknown>
    org?: unknown[]
    mine?: unknown[]
  } = {}
) => ({
  items: [
    {
      integration: {
        id: 'hub',
        unit: 'hub',
        title: 'Hub',
        description: 'Issues in Hub.',
        iconUrl: null,
        auth: ['oauth2', 'api_key'],
        oauthFlows: ['auth_code'],
        ownership: 'both',
        many: false,
        credentialFields: [{ name: 'token', label: 'Your key', secret: true }],
        permissions: [],
        available: true,
        baseUrl: null,
        ...over.integration,
      },
      installation: {
        id: ID,
        integrationId: 'hub',
        enabled: true,
        appMode: 'operator',
        hasOwnAppSecret: false,
        ownAppClientId: null,
        ownAppSecretExpiresAt: null,
        externalTenantId: null,
        baseUrl: null,
        policy: { allowUserConnections: true, extraScopes: [], ...over.policy },
        settings: {},
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        updatedByUserId: null,
      },
      organisationConnections: over.org ?? [],
      myConnections: over.mine ?? [],
    },
  ],
})

function session() {
  const role = roleThatCan('manage', 'Integration')
  if (!role) throw new Error('no role of the kit manages integrations')
  return makeSession({
    tenant: makeTenant({ role }),
    features: ['integrations'],
    permissions: rulesFor(role, false, ['integrations']),
  })
}
const show = (data: unknown) =>
  stubFetch({
    '/api/integrations': data,
    [CONNECT]: { kind: 'redirect', url: 'https://login.example.test/go' },
  })
const cards = (scope: 'org' | 'mine') =>
  renderWithProviders(<IntegrationCards scope={scope} returnTo="/here" />, { session: session() })
/** The first button of that name on the card: its main one. */
const press = async (name: string) =>
  fireEvent.click((await screen.findAllByRole('button', { name }))[0] as HTMLElement)
async function giveKey() {
  fireEvent.change(await screen.findByLabelText('Your key'), { target: { value: 'k-1' } })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Connect' }))
}

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, assign: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

describe.each([
  ['org', 'org'],
  ['mine', 'user'],
] as const)('a card in %s', (scope, owner) => {
  it('asks how to connect, and signs in', async () => {
    const fetchMock = show(overview())
    cards(scope)
    await press('Connect')
    fireEvent.click(await screen.findByRole('button', { name: /Sign in to Hub/ }))
    await waitFor(() =>
      expect(requestBody(fetchMock, CONNECT)).toMatchObject({ method: 'oauth2', owner })
    )
  })

  it('reconnects the same connection with a key', async () => {
    const fetchMock = show(overview({ org: [connection('org')], mine: [connection('user')] }))
    cards(scope)
    await press('Reconnect')
    fireEvent.click(await screen.findByRole('button', { name: /Use a key/ }))
    await giveKey()
    await waitFor(() =>
      expect(requestBody(fetchMock, CONNECT)).toMatchObject({
        method: 'api_key',
        owner,
        fields: { token: 'k-1' },
        connectionId: ID,
      })
    )
  })

  it('goes straight to the key where nobody set the sign-in up', async () => {
    show(overview({ integration: { needsOwnApp: true, signInUnavailable: true } }))
    cards(scope)
    await press('Connect')
    expect(await screen.findByLabelText('Your key')).toBeInTheDocument()
    expect(screen.getByText('Choose how to connect.')).not.toBeVisible()
  })
})

describe('the chat card', () => {
  const chat = () =>
    renderWithProviders(
      <UnitChatCards
        cards={[{ name: 'hub.connect-integration', value: { integrationId: 'hub' } }]}
        context={{ conversationId: ID }}
      />,
      { session: session() }
    )

  it('asks too, and a key reconnects the person’s own connection', async () => {
    const fetchMock = show(overview({ mine: [connection('user')] }))
    chat()
    await press('Reconnect')
    fireEvent.click(await screen.findByRole('button', { name: /Use a key/ }))
    await giveKey()
    await waitFor(() =>
      expect(requestBody(fetchMock, CONNECT)).toMatchObject({
        method: 'api_key',
        owner: 'user',
        connectionId: ID,
      })
    )
  })
})

describe('connectMethods', () => {
  const both = { auth: ['oauth2', 'api_key'] as ('oauth2' | 'api_key' | 'none')[] }
  it('leaves out what cannot be used now', () => {
    expect(connectMethods(both)).toEqual(['oauth2', 'api_key'])
    expect(connectMethods({ ...both, signInUnavailable: true })).toEqual(['api_key'])
    // A key does not say whose it is.
    expect(connectMethods(both, ['acme.com'])).toEqual(['oauth2'])
    expect(connectMethods({ auth: ['none'] })).toEqual(['none'])
  })
})
