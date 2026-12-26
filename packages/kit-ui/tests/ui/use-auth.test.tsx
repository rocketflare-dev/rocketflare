import {
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
  unauthorizedResponse,
} from '@rocketflare/kit-testkit/integration'
import { focusManager } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { lazy, Suspense } from 'react'
import { useLocation } from 'react-router'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { api } from '../../src/api/api-client'
import { queryKeys } from '../../src/api/query-keys'
import { ProtectedRoute } from '../../src/components/guards/ProtectedRoute'
import { noTenantRoute, useAuth } from '../../src/hooks/useAuth'
import { overrideHardNavigateForTests } from '../../src/navigation/navigation'

// Full-page navigations are recorded here, not made (jsdom cannot navigate).
const hardNavigate = vi.fn()
beforeAll(() => overrideHardNavigateForTests(hardNavigate))
afterAll(() => overrideHardNavigateForTests(null))

function LogoutProbe({ returnUrl }: { returnUrl?: string }) {
  const { logout } = useAuth()
  const location = useLocation()
  return (
    <div>
      <button type="button" onClick={() => void logout(returnUrl)}>
        Sign out
      </button>
      <span data-testid="path">{location.pathname + location.search}</span>
    </div>
  )
}

/** As in the app, the login page's code loads when it is first shown: until then the guard still is. */
function guardedApp() {
  const Login = lazy(async () => {
    await new Promise(done => setTimeout(done, 30))
    return { default: At }
  })
  return function GuardedApp({ returnUrl }: { returnUrl?: string }) {
    return (
      <Suspense>
        {useLocation().pathname === '/login' ? (
          <Login />
        ) : (
          <ProtectedRoute>
            <LogoutProbe returnUrl={returnUrl} />
          </ProtectedRoute>
        )}
      </Suspense>
    )
  }
}

function At() {
  const location = useLocation()
  return <span data-testid="at">{location.pathname + location.search}</span>
}

function Probe() {
  const { status, user, tenant, tenancyMode, isGlobalAdmin } = useAuth()
  const location = useLocation()
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="user">{user?.email ?? '-'}</span>
      <span data-testid="tenant">{tenant?.slug ?? '-'}</span>
      <span data-testid="mode">{tenancyMode}</span>
      <span data-testid="ga">{String(isGlobalAdmin)}</span>
      <span data-testid="path">{location.pathname + location.search}</span>
    </div>
  )
}

describe('useAuth', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(hardNavigate).mockReset()
  })

  it('logout (204) lands on /login?signedOut=1 — an OIDC-only login page must not bounce back', async () => {
    stubFetch({ 'POST /auth/logout': () => new Response(null, { status: 204 }) })
    renderWithProviders(<LogoutProbe />, { session: makeSession(), route: '/settings' })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/login?signedOut=1'))
    expect(hardNavigate).not.toHaveBeenCalled()
  })

  // The guard's own redirect, made for a session that ran out, must not replace where sign-out goes.
  it.each([
    ['no issuer', undefined, '/login?signedOut=1'],
    ['a return address', '/invite/abc', '/login?returnUrl=%2Finvite%2Fabc&signedOut=1'],
  ])('logout from a guarded page lands the same way: %s', async (_case, returnUrl, landing) => {
    stubFetch({ 'POST /auth/logout': () => new Response(null, { status: 204 }) })
    const GuardedApp = guardedApp()
    renderWithProviders(<GuardedApp returnUrl={returnUrl} />, {
      session: makeSession(),
      route: '/settings?tab=a',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(screen.getByTestId('at').textContent).toBe(landing))
  })

  it('logout by way of the issuer leaves a guarded page on a login that does not bounce', async () => {
    stubFetch({ 'POST /auth/logout': { endSessionUrl: 'https://idp.test/logout' } })
    const GuardedApp = guardedApp()
    renderWithProviders(<GuardedApp />, { session: makeSession(), route: '/settings?tab=a' })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith('https://idp.test/logout'))
    await waitFor(() => expect(screen.getByTestId('at').textContent).toBe('/login?signedOut=1'))
  })

  it('a session that ran out still comes back to the guarded page', async () => {
    stubFetch({
      'POST /auth/logout': () => new Response(null, { status: 204 }),
      'GET /api/probe': () => unauthorizedResponse(),
    })
    const GuardedApp = guardedApp()
    renderWithProviders(<GuardedApp />, { session: makeSession(), route: '/settings?tab=a' })
    await api.get('/api/probe').catch(() => undefined)
    await waitFor(() =>
      expect(screen.getByTestId('at').textContent).toBe('/login?returnUrl=%2Fsettings%3Ftab%3Da')
    )
  })

  it('logout keeps a returnUrl beside signedOut', async () => {
    stubFetch({ 'POST /auth/logout': () => new Response(null, { status: 204 }) })
    renderWithProviders(<LogoutProbe returnUrl="/invite/abc" />, { session: makeSession() })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() =>
      expect(screen.getByTestId('path')).toHaveTextContent(
        '/login?returnUrl=%2Finvite%2Fabc&signedOut=1'
      )
    )
  })

  it('logout (200 { endSessionUrl }) hands the browser to the OIDC issuer to end its session too', async () => {
    const endSessionUrl =
      'https://idp.test/logout?client_id=app&post_logout_redirect_uri=http%3A%2F%2Flocalhost%2Flogin%3FsignedOut%3D1'
    stubFetch({ 'POST /auth/logout': { endSessionUrl } })
    renderWithProviders(<LogoutProbe />, { session: makeSession(), route: '/settings' })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(endSessionUrl))
    expect(screen.getByTestId('path')).toHaveTextContent('/settings')
  })

  it('comes back from the issuer to the page logout was asked to return to, once', async () => {
    stubFetch({ 'POST /auth/logout': { endSessionUrl: 'https://idp.test/logout' } })
    const first = renderWithProviders(<LogoutProbe returnUrl="/invite/abc" />, {
      session: makeSession(),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith('https://idp.test/logout'))
    first.unmount()

    const back = renderWithProviders(<Probe />, { session: null, route: '/login?signedOut=1' })
    await waitFor(() =>
      expect(screen.getByTestId('path')).toHaveTextContent(
        '/login?returnUrl=%2Finvite%2Fabc&signedOut=1'
      )
    )
    back.unmount()
    renderWithProviders(<Probe />, { session: null, route: '/login?signedOut=1' })
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated'))
    expect(screen.getByTestId('path')).toHaveTextContent(/signedOut=1$/)
    expect(screen.getByTestId('path')).not.toHaveTextContent('returnUrl')
  })

  it('is loading, then unauthenticated on 401', async () => {
    renderWithProviders(<Probe />, { session: null })
    expect(screen.getByTestId('status')).toHaveTextContent('loading')
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated'))
    expect(screen.getByTestId('mode')).toHaveTextContent('multi')
  })

  it('exposes the parsed session when signed in', async () => {
    renderWithProviders(<Probe />, {
      session: makeSession({
        tenancyMode: 'single',
        user: { ...makeSession().user, isGlobalAdmin: true },
      }),
    })
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'))
    expect(screen.getByTestId('user')).toHaveTextContent('owner@example.test')
    expect(screen.getByTestId('tenant')).toHaveTextContent('acme')
    expect(screen.getByTestId('mode')).toHaveTextContent('single')
    expect(screen.getByTestId('ga')).toHaveTextContent('true')
  })

  it('fetches /auth/session with credentials when nothing is seeded', async () => {
    const fetchMock = stubFetch({ '/auth/session': makeSession() })
    renderWithProviders(<Probe />)
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'))
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/session')
    expect(init.credentials).toBe('include')
  })

  it('a 401 from any request while signed in clears the cache and redirects to /login?returnUrl=', async () => {
    stubFetch({ '/api/things': () => unauthorizedResponse() })
    const { queryClient } = renderWithProviders(<Probe />, {
      session: makeSession(),
      route: '/settings/people?tab=invites',
    })
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'))
    queryClient.setQueryData(['things'], { stale: true })

    await api.get('/api/things', { showErrorToast: false }).catch(() => {})

    await waitFor(() =>
      expect(screen.getByTestId('path')).toHaveTextContent(
        '/login?returnUrl=%2Fsettings%2Fpeople%3Ftab%3Dinvites'
      )
    )
    expect(queryClient.getQueryData(['things'])).toBeUndefined()
  })

  it('ignores a 401 when not signed in (no redirect loop on /login)', async () => {
    renderWithProviders(<Probe />, { session: null, route: '/login' })
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated'))
    await api.get('/auth/session', { showErrorToast: false }).catch(() => {})
    await new Promise(r => setTimeout(r, 10))
    expect(screen.getByTestId('path')).toHaveTextContent('/login')
  })

  it('selectTenant swaps the session and empties the rest of the cache', async () => {
    const other = makeTenant({
      id: '33333333-3333-4333-8333-333333333333',
      slug: 'beta',
      role: 'member',
    })
    const next = makeSession({ tenant: other, tenants: [makeTenant(), other] })
    stubFetch({ 'POST /auth/select-tenant': next })
    const ref: { select: ((id: string) => Promise<unknown>) | null } = { select: null }
    function Selector() {
      ref.select = useAuth().selectTenant
      return <Probe />
    }
    const { queryClient } = renderWithProviders(<Selector />, { session: makeSession() })
    await waitFor(() => expect(screen.getByTestId('tenant')).toHaveTextContent('acme'))
    queryClient.setQueryData(queryKeys.members.all, [])

    await ref.select?.(other.id)

    await waitFor(() => expect(screen.getByTestId('tenant')).toHaveTextContent('beta'))
    expect(queryClient.getQueryData(queryKeys.members.all)).toBeUndefined()
  })
})

describe('noTenantRoute', () => {
  const base = { tenants: [], signupMode: 'invite_only' as const, accessRequest: null }
  it('routes by access request, then tenants, then signup mode', () => {
    expect(noTenantRoute({ ...base, accessRequest: { status: 'pending' } })).toBe('/pending')
    expect(noTenantRoute({ ...base, accessRequest: { status: 'rejected' } })).toBe('/pending')
    expect(noTenantRoute({ ...base, tenants: [makeTenant()] })).toBe('/select-tenant')
    expect(noTenantRoute({ ...base, signupMode: 'approval' })).toBe('/pending')
    expect(noTenantRoute(base)).toBe('/no-access')
    expect(noTenantRoute({ ...base, signupMode: 'open' })).toBe('/no-access')
  })
})

describe('while an access request waits for an administrator', () => {
  let current: ReturnType<typeof makeSession>
  let fetch: ReturnType<typeof stubFetch>
  const asked = () => fetch.mock.calls.filter(([url]) => String(url).includes('/session')).length
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const outside = (status: 'pending' | 'rejected' | null) =>
    makeSession({ tenant: null, tenants: [], accessRequest: status && { status } })

  async function show(first: typeof current) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    current = first
    fetch = stubFetch({ '/auth/session': () => current })
    renderWithProviders(<Probe />)
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'))
  }

  afterEach(() => {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('asks for the session every 30 seconds, and an approval lets them in', async () => {
    await show(outside('pending'))
    const before = asked()
    await wait(30_000)
    expect(asked()).toBe(before + 1)
    current = makeSession({ tenant: makeTenant({ slug: 'acme' }) })
    await wait(30_000)
    expect(screen.getByTestId('tenant')).toHaveTextContent('acme')
    const inside = asked()
    await wait(120_000)
    expect(asked()).toBe(inside)
  })

  it('stops while the tab is hidden and asks at once on return', async () => {
    await show(outside('pending'))
    act(() => focusManager.setFocused(false))
    const before = asked()
    await wait(120_000)
    expect(asked()).toBe(before)
    current = makeSession({ tenant: makeTenant({ slug: 'acme' }) })
    act(() => focusManager.setFocused(true))
    await waitFor(() => expect(screen.getByTestId('tenant')).toHaveTextContent('acme'))
  })

  it.each([
    ['refused', () => outside('rejected')],
    ['never made', () => outside(null)],
    ['settled long ago', () => makeSession()],
  ])('asks nothing on a timer when the request was %s', async (_, session) => {
    await show(session())
    const before = asked()
    await wait(120_000)
    expect(asked()).toBe(before)
  })
})
