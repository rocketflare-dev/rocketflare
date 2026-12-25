/**
 * Profile → Sign out everywhere: asks first, says what stays, and never looks signed out when the
 * server did not end the sessions.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Profile from '@/ui/pages/Profile'
import {
  errorResponse,
  makeSession,
  makeUser,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const base = {
  '/api/me': { ...makeUser(), preferences: {} },
  '/auth/methods': { magicLink: true, providers: [], devLogin: false, oidc: null, oidcOnly: false },
  '/auth/providers': { providers: [] },
}

const Path = () => <span data-testid="path">{useLocation().pathname}</span>

async function ask(answer: () => Response) {
  const fetchMock = stubFetch({ ...base, 'POST /auth/logout/everywhere': answer })
  renderWithProviders(
    <>
      <Profile />
      <Path />
    </>,
    { session: makeSession(), route: '/profile' }
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }))
  const dialog = await screen.findByRole('dialog')
  const sent = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/logout/everywhere')).length
  return { dialog, sent }
}

describe('Profile → Sign out everywhere', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks first, saying what keeps working, then lands on the login page', async () => {
    const { dialog, sent } = await ask(() => new Response(null, { status: 204 }))
    expect(
      within(dialog).getByText(/API keys, the command line and connected AI apps keep working/)
    ).toBeVisible()
    expect(sent()).toBe(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/login'))
    expect(sent()).toBe(1)
  })

  it('a failure stays on the page, still signed in, and can be tried again', async () => {
    const { dialog, sent } = await ask(() => errorResponse(500, 'Boom'))
    const button = within(dialog).getByRole('button', { name: 'Sign out everywhere' })
    fireEvent.click(button)
    await waitFor(() => expect(sent()).toBe(1))
    await waitFor(() => expect(button).toBeEnabled())
    expect(screen.getByTestId('path')).toHaveTextContent('/profile')
    expect(screen.getByRole('dialog')).toBeVisible()
  })
})
