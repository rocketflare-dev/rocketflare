/**
 * An integration's own settings on its admin card: drawn from the fields it declares, saved together,
 * and a warning before a change that removes the keys already given.
 */
import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { IntegrationCards } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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
function show(data: unknown, scope: 'org' | 'mine' = 'org') {
  const role = roleThatCan('manage', 'Integration')
  if (!role) throw new Error('no role of the kit manages integrations')
  const fetch = stubFetch({ '/api/integrations': data, [SAVE]: installation({}) })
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
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
  expect(screen.getByLabelText('Provider')).toHaveAttribute('aria-invalid', 'true')
})

it('saves what was typed, and keeps a setting the form does not show', async () => {
  const fetch = show(overview({ provider: 'tav' }))
  fireEvent.change(await screen.findByLabelText(/Region/), { target: { value: ' eu ' } })
  expect(screen.queryByText(/removes every key/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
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

it('a saved provider with no key offers to add one, beside the choice', async () => {
  show(overview({ provider: 'tav' }))
  const add = await screen.findByRole('button', { name: 'Add your Tav key' })
  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'bra' } })
  expect(screen.queryByRole('button', { name: /Add your/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'tav' } })
  expect(add).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Add your Tav key' }))
  expect(within(await screen.findByRole('dialog')).getByLabelText('Your key')).toBeVisible()
})

it('offers no key before a provider is saved', async () => {
  show(overview({}))
  expect(await screen.findByLabelText('Provider')).toBeVisible()
  expect(screen.queryByRole('button', { name: /Add your/ })).toBeNull()
})

it('is not on a person’s own page, which says who has to finish', async () => {
  show(overview({}), 'mine')
  expect(await screen.findByText(/Your administrator has not finished/)).toBeVisible()
  expect(screen.queryByLabelText('Provider')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
})
