/**
 * An integration's own settings on its admin card: drawn from the fields it declares, saved together,
 * and a warning before a change that removes the keys already given.
 */
import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const ID = '00000000-0000-4000-8000-000000000901'
const SAVE = 'PUT /api/integrations/finder/installation'
const installation = (settings: Record<string, unknown>) => ({
  id: ID,
  integrationId: 'finder',
  enabled: true,
  appMode: 'operator',
  hasOwnAppSecret: false,
  ownAppClientId: null,
  ownAppSecretExpiresAt: null,
  externalTenantId: null,
  baseUrl: null,
  policy: { allowUserConnections: true, extraScopes: [] },
  settings,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  updatedByUserId: null,
})
const overview = (settings: Record<string, string>, over: Record<string, unknown> = {}) => ({
  items: [
    {
      integration: {
        id: 'finder',
        unit: 'finder',
        title: 'Finder',
        description: 'Search the web.',
        iconUrl: null,
        auth: ['api_key'],
        oauthFlows: [],
        ownership: 'both',
        many: false,
        credentialFields: [{ name: 'apiKey', label: 'Your key', secret: true }],
        permissions: [],
        available: true,
        baseUrl: null,
      },
      installation: installation({ ...settings, hidden: 'kept' }),
      organisationConnections: [],
      myConnections: [],
      settingsForm: {
        fields: [
          {
            kind: 'choice',
            name: 'provider',
            label: 'Provider',
            help: 'Who answers a search.',
            options: [
              { value: 'tav', label: 'Tav' },
              { value: 'bra', label: 'Bra' },
            ],
          },
          { kind: 'text', name: 'region', label: 'Region', optional: true },
        ],
        values: settings,
        keyFollows: 'provider',
      },
      ...(settings.provider ? {} : { needsSetting: 'Provider' }),
      ...over,
    },
  ],
})
const CONNECT = 'POST /api/integrations/finder/connections'
const connection = (state: string) => ({
  id: '00000000-0000-4000-8000-000000000902',
  integrationId: 'finder',
  ownerType: 'org',
  ownerUserId: null,
  label: 'Tav',
  externalAccountId: null,
  environment: null,
  state,
  scopes: [],
  credentialExpiresAt: null,
  healthCheckedAt: null,
  lastUsedAt: null,
  lastProblem: null,
  createdAt: '2026-12-01T00:00:00Z',
  installationId: ID,
  createdByUserId: null,
})
function show(data: unknown, scope: 'org' | 'mine' = 'org') {
  const role = roleThatCan('manage', 'Integration')
  if (!role) throw new Error('no role of the kit manages integrations')
  const fetch = stubFetch({
    '/api/integrations': data,
    [SAVE]: installation({}),
    [CONNECT]: { kind: 'connected', connection: connection('healthy') },
  })
  renderWithProviders(<IntegrationCards scope={scope} returnTo="/here" />, {
    session: makeSession({
      tenant: makeTenant({ role }),
      features: ['integrations'],
      permissions: rulesFor(role, false, ['integrations']),
    }),
  })
  return fetch
}
afterEach(() => vi.unstubAllGlobals())

it('asks for the choice first, and offers no Connect until it is saved', async () => {
  show(overview({}))
  expect(await screen.findByLabelText('Provider')).toHaveValue('')
  expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
  fireEvent.change(screen.getByLabelText(/Region/), { target: { value: 'eu' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.getByLabelText('Provider')).toHaveAttribute('aria-invalid', 'true')
})

it('saves what was typed, and keeps a setting the form does not show', async () => {
  const fetch = show(overview({ provider: 'tav' }))
  fireEvent.change(await screen.findByLabelText(/Region/), { target: { value: ' eu ' } })
  expect(screen.queryByText(/removes every key/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(requestBody(fetch, SAVE)).toEqual({
      settings: { provider: 'tav', region: 'eu', hidden: 'kept' },
    })
  )
})

it('says before saving that another provider removes the keys', async () => {
  show(overview({ provider: 'tav' }))
  fireEvent.change(await screen.findByLabelText('Provider'), { target: { value: 'bra' } })
  expect(screen.getByText(/removes every key/)).toBeVisible()
})

it('asks for the key as soon as a provider is picked, and one Save sends the choice, then the key', async () => {
  const fetch = show(overview({}))
  const provider = await screen.findByLabelText('Provider')
  expect(screen.queryByLabelText('Your key')).toBeNull()
  fireEvent.change(provider, { target: { value: 'tav' } })
  fireEvent.change(screen.getByLabelText('Your key'), { target: { value: 'k-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(requestBody(fetch, CONNECT)).toEqual({
      method: 'api_key',
      owner: 'org',
      fields: { apiKey: 'k-1' },
    })
  )
  expect(requestBody(fetch, SAVE)).toEqual({
    settings: { provider: 'tav', hidden: 'kept' },
    enabled: true,
  })
  const sent = fetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')
  expect(sent.map(([, init]) => init?.method)).toEqual(['PUT', 'POST'])
})

it('takes a key alone for a provider already saved, and has no second place for it', async () => {
  const fetch = show(overview({ provider: 'tav' }))
  fireEvent.change(await screen.findByLabelText('Your key'), { target: { value: 'k-2' } })
  expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(requestBody(fetch, CONNECT)).toMatchObject({ fields: { apiKey: 'k-2' } })
  )
})

it('with a key that works, asks for one only when another provider is picked', async () => {
  const fetch = show(
    overview({ provider: 'tav' }, { organisationConnections: [connection('healthy')] })
  )
  expect(await screen.findByRole('button', { name: 'Test connection' })).toBeVisible()
  expect(screen.queryByLabelText('Your key')).toBeNull()
  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'bra' } })
  fireEvent.change(screen.getByLabelText('Your key'), { target: { value: 'k-3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(requestBody(fetch, CONNECT)).toMatchObject({
      fields: { apiKey: 'k-3' },
      connectionId: '00000000-0000-4000-8000-000000000902',
    })
  )
})

it('keeps its settings under Configuration, and opens there while a key is owed', async () => {
  const declaredTools = {
    policy: 'any',
    fetchedAt: null,
    missing: [],
    tools: [],
  }
  show(overview({ provider: 'tav' }, { declaredTools }))
  expect(await screen.findByRole('tab', { name: 'Configuration', selected: true })).toBeVisible()
  expect(screen.getByLabelText('Your key')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
  expect(screen.getByLabelText('Provider')).not.toBeVisible()
})

it('opens on its tools once it works', async () => {
  const declaredTools = { policy: 'any', fetchedAt: null, missing: [], tools: [] }
  const organisationConnections = [connection('healthy')]
  show(overview({ provider: 'tav' }, { declaredTools, organisationConnections }))
  expect(await screen.findByRole('tab', { name: 'Tools', selected: true })).toBeVisible()
})

it('asks again for a key the provider refused', async () => {
  show(overview({ provider: 'tav' }, { organisationConnections: [connection('needs_reconnect')] }))
  expect(await screen.findByLabelText('Your key')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull()
})

it('is not on a person’s own page, which says who has to finish', async () => {
  show(overview({}), 'mine')
  expect(await screen.findByText(/Your administrator has not finished/)).toBeVisible()
  expect(screen.queryByLabelText('Provider')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
})
