/**
 * `/native/confirm`: names the app, the account and the organisation, sends nothing until Continue,
 * and "Use a different account" signs this browser out and comes back to the same request.
 */

import { queryClient } from '@rocketflare/kit-ui/api/queryClient'
import * as navigation from '@rocketflare/kit-ui/navigation/navigation'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '@/ui/App'
import NativeConfirm from '@/ui/pages/NativeConfirm'
import {
  errorResponse,
  IDS,
  makeSession,
  renderWithProviders,
  stubFetch,
  stubSessionFetch,
} from '../../ui/helpers/renderWithProviders'

const REQUEST = {
  redirect_uri: 'https://app.acme.test/auth',
  challenge: 'c'.repeat(43),
  state: 's'.repeat(32),
}
const DETAILS = {
  app: { name: 'Acme Mobile' },
  user: { id: IDS.user, name: 'Olive', email: 'olive@acme.test' },
  tenant: { id: IDS.tenant, name: 'Acme Ltd' },
}
const TARGET = 'https://app.acme.test/auth?code=k&state=s'
const Path = () => <span data-testid="path">{useLocation().pathname + useLocation().search}</span>

function renderPage(routes: Record<string, unknown> = {}) {
  const hardNavigate = vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
  const fetchMock = stubFetch({
    'GET /auth/native/request': DETAILS,
    'POST /auth/native/confirm': { redirectTo: TARGET },
    'POST /auth/logout': () => new Response(null, { status: 204 }),
    ...routes,
  } as never)
  renderWithProviders(
    <>
      <Path />
      <Routes>
        <Route path="/native/confirm" element={<NativeConfirm />} />
        <Route path="*" element={null} />
      </Routes>
    </>,
    { session: makeSession(), route: `/native/confirm?${new URLSearchParams(REQUEST)}` }
  )
  const sent = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/native/confirm'))
  return { hardNavigate, sent }
}
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

describe('NativeConfirm', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('names the app, the account and the organisation, and sends nothing by itself', async () => {
    const { sent } = renderPage()
    expect(await screen.findByRole('heading')).toHaveTextContent('Acme Mobile')
    expect(screen.getByText('olive@acme.test')).toBeInTheDocument()
    expect(screen.getByText('Acme Ltd')).toBeInTheDocument()
    expect(sent()).toHaveLength(0)
  })

  it('Continue posts the request and who was shown, then goes to the answer', async () => {
    const { hardNavigate, sent } = renderPage()
    await click('Continue')
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(TARGET))
    expect(JSON.parse(String(sent()[0]?.[1]?.body))).toEqual({
      redirectUri: REQUEST.redirect_uri,
      challenge: REQUEST.challenge,
      state: REQUEST.state,
      userId: IDS.user,
      tenantId: IDS.tenant,
    })
  })

  it('"Use a different account" signs out and returns to the whole request', async () => {
    renderPage()
    await click('Use a different account')
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/login?'))
    const to = new URL(screen.getByTestId('path').textContent ?? '', 'https://x.test')
    const back = new URL(to.searchParams.get('returnUrl') ?? '', 'https://x.test')
    expect(back.pathname).toBe('/auth/native')
    expect(Object.fromEntries(back.searchParams)).toEqual(REQUEST)
  })

  it.each(['sso_required', 'sign_in_again', 'role_confined', 'acting_session'])(
    'a refusal (%s) offers signing in again and no Continue',
    async code => {
      renderPage({ 'GET /auth/native/request': () => errorResponse(403, 'No', code) })
      expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    }
  )

  it('an undeclared redirect offers nothing to press', async () => {
    renderPage({
      'GET /auth/native/request': () => errorResponse(400, 'No', 'invalid_redirect_uri'),
    })
    expect(await screen.findByRole('heading')).toHaveTextContent('not valid')
    expect(screen.queryByRole('button', { name: /continue|sign in|account/i })).toBeNull()
  })

  it('an account changed in another tab is shown again before it can be confirmed', async () => {
    let user = DETAILS.user
    const { hardNavigate } = renderPage({
      'GET /auth/native/request': () => Response.json({ ...DETAILS, user }),
      'POST /auth/native/confirm': () => errorResponse(409, 'Changed', 'session_changed'),
    })
    await screen.findByText('olive@acme.test')
    user = { ...DETAILS.user, email: 'sam@acme.test' }
    await click('Continue')
    expect(await screen.findByText('sam@acme.test')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(hardNavigate).not.toHaveBeenCalled()
  })

  it('a return to /auth/native inside the app, with no page load, lands on the page', async () => {
    const query = new URLSearchParams(REQUEST).toString()
    window.history.pushState(
      {},
      '',
      `/login?${new URLSearchParams({ returnUrl: `/auth/native?${query}` })}`
    )
    stubFetch({ 'GET /auth/native/request': DETAILS })
    stubSessionFetch(makeSession())
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeEnabled()
    expect(window.location.pathname + window.location.search).toBe(`/native/confirm?${query}`)
    queryClient.clear()
    window.history.pushState({}, '', '/')
  })
})
