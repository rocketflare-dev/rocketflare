/**
 * `/consent?request=<id>`: an AI client's consent. A malformed or unknown request is "not valid"
 * and asks nothing more; Approve posts the request with the organisation chosen (the first, or
 * the one picked), Deny posts a refusal with no organisation, and either navigates to the answer;
 * a failed decision says so and leaves both buttons. With no organisation there is nothing to
 * approve.
 */

import * as navigation from '@rocketflare/kit-ui/navigation/navigation'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import OAuthConsent from '@/ui/pages/OAuthConsent'
import {
  errorResponse,
  makeSession,
  type RouteTable,
  renderWithProviders,
  requestBody,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const REQUEST = '11111111-1111-4111-8111-111111111111'
const ACME = '22222222-2222-4222-8222-222222222222'
const GLOBEX = '33333333-3333-4333-8333-333333333333'

const org = (id: string, name: string, tools: { name: string; title: string | null }[] = []) => ({
  id,
  name,
  slug: name.toLowerCase(),
  tools,
  connected: false,
})

const details = (overrides: Record<string, unknown> = {}) => ({
  requestId: REQUEST,
  appName: 'Front Desk',
  client: {
    claimedName: 'Desk Assistant',
    claimedLogoUri: null,
    verifiedHost: 'desk.example',
    clientId: 'https://desk.example/client.json',
  },
  redirectHost: 'localhost',
  loopbackOnly: true,
  scopes: ['mcp:read'],
  organisations: [
    org(ACME, 'Acme', [{ name: 'search_knowledge', title: 'Search knowledge' }]),
    org(GLOBEX, 'Globex'),
  ],
  organisationFixed: false,
  singleTenant: false,
  ...overrides,
})

function mount(routes: RouteTable, request = REQUEST) {
  const fetchMock = stubFetch(routes)
  renderWithProviders(
    <Routes>
      <Route path="/consent" element={<OAuthConsent />} />
    </Routes>,
    { session: makeSession(), route: `/consent?request=${request}` }
  )
  return fetchMock
}

const ANSWER = { redirectTo: 'http://localhost:9999/cb?code=c' }

describe('OAuthConsent', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('a malformed request id is not valid and asks the server nothing', () => {
    const fetchMock = mount({}, 'not-a-uuid')
    expect(screen.getByText('This link is not valid')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/oauth/consent'))).toBe(false)
  })

  it('an unknown request is not valid', async () => {
    mount({ [`/oauth/consent/${REQUEST}`]: () => errorResponse(404, 'Not found') })
    expect(await screen.findByText('This link is not valid')).toBeInTheDocument()
  })

  it('shows the claim, the verified host and the loopback warning, and the tools', async () => {
    mount({ [`/oauth/consent/${REQUEST}`]: details() })
    expect(
      await screen.findByText('Desk Assistant wants to use Front Desk as you')
    ).toBeInTheDocument()
    expect(screen.getByText('desk.example')).toBeInTheDocument()
    expect(screen.getByText(/runs on your computer/)).toBeInTheDocument()
    expect(screen.getByText('1 tool available')).toBeInTheDocument()
    expect(screen.queryByText('make changes as you')).toBeNull()
  })

  it('Approve posts the first organisation, then navigates to the answer', async () => {
    const hardNavigate = vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
    const fetchMock = mount({
      [`/oauth/consent/${REQUEST}`]: details(),
      'POST /oauth/consent': ANSWER,
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(ANSWER.redirectTo))
    expect(requestBody(fetchMock, 'POST /oauth/consent')).toEqual({
      requestId: REQUEST,
      approve: true,
      tenantId: ACME,
    })
  })

  it('Approve posts the organisation picked', async () => {
    vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
    const fetchMock = mount({
      [`/oauth/consent/${REQUEST}`]: details({ scopes: ['mcp:read', 'mcp:write'] }),
      'POST /oauth/consent': ANSWER,
    })
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: GLOBEX } })
    expect(screen.getByText('read what you can read in Globex')).toBeInTheDocument()
    expect(screen.getByText('make changes as you')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(requestBody(fetchMock, 'POST /oauth/consent')).toEqual({
        requestId: REQUEST,
        approve: true,
        tenantId: GLOBEX,
      })
    )
  })

  it('Deny posts a refusal with no organisation', async () => {
    const hardNavigate = vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
    const fetchMock = mount({
      [`/oauth/consent/${REQUEST}`]: details(),
      'POST /oauth/consent': ANSWER,
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(ANSWER.redirectTo))
    expect(requestBody(fetchMock, 'POST /oauth/consent')).toEqual({
      requestId: REQUEST,
      approve: false,
    })
  })

  it('a failed decision says so and leaves both buttons', async () => {
    const hardNavigate = vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
    mount({
      [`/oauth/consent/${REQUEST}`]: details(),
      'POST /oauth/consent': () => errorResponse(500, 'Boom'),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText('Could not complete that. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled()
    expect(hardNavigate).not.toHaveBeenCalled()
  })

  it('a fixed organisation is named, not picked; none leaves nothing to approve', async () => {
    mount({
      [`/oauth/consent/${REQUEST}`]: details({
        organisations: [org(ACME, 'Acme')],
        organisationFixed: true,
      }),
    })
    expect(await screen.findByText('Acme')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('with no organisation Approve is disabled and the page says why', async () => {
    mount({ [`/oauth/consent/${REQUEST}`]: details({ organisations: [] }) })
    expect(await screen.findByText(/None of your organisations/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  })
})
