/**
 * Settings → API keys, under the app's matrix: whoever may manage API keys lists, creates and
 * revokes them; whoever may not sees the list only. Each acts as the role the app's cells give
 * that power to (or lack it), so the file holds whatever cells the app chose.
 */
import { roleThatCan, roleThatCannot } from '@rocketflare/kit-testkit/fixtures/roles'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ApiKeys from '@/ui/pages/settings/ApiKeys'
import {
  IDS,
  makeSession,
  makeTenant,
  paged,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const now = '2025-06-01T00:00:00Z'
const key = (id: string, name: string, revokedAt: string | null) => ({
  id,
  name,
  keyPrefix: `rocketflare_${name.toLowerCase()}`,
  scopes: ['read', 'write'],
  createdByUserId: IDS.user,
  lastUsedAt: null,
  expiresAt: null,
  revokedAt,
  createdAt: now,
})

/** A session of someone who may (or may not) manage API keys; null when no role of the app is one. */
const keeper = () => {
  const role = roleThatCan('manage', 'ApiKey')
  return role && makeSession({ tenant: makeTenant({ role }) })
}
const NO_KEEPER = 'no role of this app may manage API keys'

describe('Settings → API keys', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lists keys by prefix with active/revoked status', async ({ skip }) => {
    const session = keeper()
    if (!session) return skip(NO_KEEPER)
    const fetchMock = stubFetch({
      '/api/keys': paged([
        key('77777777-7777-4777-8777-777777777777', 'Deploy', null),
        key('88888888-8888-4888-8888-888888888888', 'Old', now),
      ]),
    })
    renderWithProviders(<ApiKeys />, { session })
    expect(await screen.findByText('rocketflare_deploy…')).toBeInTheDocument()
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/api/keys?page=1')
    expect(screen.getByText('active')).toBeInTheDocument()
    expect(screen.getByText('revoked')).toBeInTheDocument()
    // Only the active key can be revoked
    expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1)
  })

  it('creates a key with the shared schema and shows the plaintext exactly once', async ({
    skip,
  }) => {
    const session = keeper()
    if (!session) return skip(NO_KEEPER)
    const fetchMock = stubFetch({
      '/api/keys': paged([]),
      'POST /api/keys': {
        ...key('99999999-9999-4999-8999-999999999999', 'CI', null),
        key: 'rocketflare_live_SECRET_ONCE',
      },
    })
    renderWithProviders(<ApiKeys />, { session })
    fireEvent.click(await screen.findByRole('button', { name: /Create key/ }))
    const form = document.getElementById('create-key-form') as HTMLFormElement

    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(requestBody(fetchMock, 'POST /api/keys')).toBeUndefined()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CI' } })
    fireEvent.click(screen.getByLabelText('write'))
    fireEvent.submit(form)

    const shown = await screen.findByLabelText('API key')
    expect(shown).toHaveValue('rocketflare_live_SECRET_ONCE')
    expect(requestBody(fetchMock, 'POST /api/keys')).toEqual({
      name: 'CI',
      scopes: ['read'],
      expiresAt: null,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByLabelText('API key')).not.toBeInTheDocument())
    // Reopening starts a fresh form — the secret is gone for good
    fireEvent.click(screen.getByRole('button', { name: /Create key/ }))
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('')
  })

  it('hides create/revoke from someone who may not manage keys', async ({ skip }) => {
    const role = roleThatCannot('manage', 'ApiKey')
    if (!role) return skip('every role of this app may manage API keys')
    stubFetch({ '/api/keys': paged([key('77777777-7777-4777-8777-777777777777', 'Deploy', null)]) })
    renderWithProviders(<ApiKeys />, {
      session: makeSession({ tenant: makeTenant({ role }) }),
    })
    expect(await screen.findByText('rocketflare_deploy…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Create key/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument()
  })
})
