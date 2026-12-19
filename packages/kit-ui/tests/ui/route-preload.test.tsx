/**
 * Loading a page's code early (`navigation/route-preload.tsx`): the table comes from the same
 * `<Route>` elements a `<Routes>` renders (a page found inside its guard, a unit's `load` route
 * included); the address's page starts with the session request, a side nav link's on hover or
 * focus, once; a path nothing matches starts nothing; and a preload that fails leaves the page's
 * own load to report it, as before.
 */
import { CubeIcon, HomeIcon } from '@heroicons/react/24/outline'
import {
  createTestQueryClient,
  jsonResponse,
  makeSession,
  notFoundResponse,
  renderWithProviders,
  stubHealthFetch,
} from '@rocketflare/kit-testkit/integration'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentType, lazy, type ReactNode, Suspense } from 'react'
import { MemoryRouter, Navigate, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProtectedRoute } from '../../src/components/guards/ProtectedRoute'
import { ErrorBoundary } from '../../src/components/shell/ErrorBoundary'
import SideNav from '../../src/components/shell/SideNav'
import { AuthProvider } from '../../src/hooks/useAuth'
import type { NavConfig } from '../../src/navigation/nav-config'
import {
  lazyPage,
  type PreloadRoute,
  preloadRoute,
  preloadRoutesOf,
  RoutePreloadProvider,
  routePageOf,
} from '../../src/navigation/route-preload'

function pageModule(text: string): { default: ComponentType } {
  return { default: () => <p>{text}</p> }
}

/** A loader that counts its calls, answering the page at once. */
function loaderFor(text: string) {
  return vi.fn(() => Promise.resolve(pageModule(text)))
}

/** A guard as the app's are: a component that renders its children. */
function Guard({ children }: { children: ReactNode }) {
  return <section>{children}</section>
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('preloadRoute', () => {
  it('starts the matched page, a nested route its parent and child, and nothing elsewhere', () => {
    const agents = vi.fn()
    const agent = vi.fn()
    const admin = vi.fn()
    const users = vi.fn()
    const routes: PreloadRoute[] = [
      { path: '/agents', preload: agents },
      { path: '/agents/:agentKey', preload: agent },
      {
        path: '/admin',
        preload: admin,
        children: [{ path: 'users/:id', preload: users }],
      },
      { path: '/plugin-page' },
    ]

    expect(preloadRoute(routes, '/agents/summarise')).toBe(true)
    expect(agent).toHaveBeenCalledOnce()
    expect(agents).not.toHaveBeenCalled()

    expect(preloadRoute(routes, '/admin/users/42')).toBe(true)
    expect(admin).toHaveBeenCalledOnce()
    expect(users).toHaveBeenCalledOnce()

    // A route with nothing to load, and a path nothing matches, start nothing.
    expect(preloadRoute(routes, '/plugin-page')).toBe(false)
    expect(preloadRoute(routes, '/nowhere')).toBe(false)
    expect(agents).not.toHaveBeenCalled()
  })

  it('never throws for a preload that throws or rejects', () => {
    const routes: PreloadRoute[] = [
      {
        path: '/a',
        preload: () => {
          throw new Error('boom')
        },
      },
      { path: '/b', preload: () => Promise.reject(new Error('boom')) },
    ]
    expect(() => preloadRoute(routes, '/a')).not.toThrow()
    expect(() => preloadRoute(routes, '/b')).not.toThrow()
  })
})

describe('preloadRoutesOf', () => {
  it("finds each route's lazy page in its element, inside a guard, and keeps the router's ranking", () => {
    const agents = loaderFor('Agents')
    const runs = loaderFor('All runs')
    const agent = loaderFor('Agent')
    const admin = loaderFor('Admin')
    const users = loaderFor('Users')
    const Agents = lazyPage(agents)
    const Runs = lazyPage(runs)
    const Agent = lazyPage(agent)
    const Admin = lazyPage(admin)
    const Users = lazyPage(users)
    const table = preloadRoutesOf(
      <>
        <Route path="/" element={<p>Home</p>} />
        <Route
          path="/agents"
          element={
            <Guard>
              <Agents />
            </Guard>
          }
        />
        <Route
          path="/agents/:agentKey"
          element={
            <Guard>
              <Suspense fallback={null}>
                <Agent />
              </Suspense>
            </Guard>
          }
        />
        <Route path="/agents/runs" element={<Runs />} />
        <Route
          path="/admin"
          element={
            <Guard>
              <Admin />
            </Guard>
          }
        >
          <Route index element={<Navigate to="/admin/users" replace />} />
          <Route path="users" element={<Users />} />
        </Route>
        <Route path="*" element={<p>Not found</p>} />
      </>
    )

    // The static segment outranks the param route, whatever the declaration order.
    expect(preloadRoute(table, '/agents/runs')).toBe(true)
    expect(runs).toHaveBeenCalledOnce()
    expect(agent).not.toHaveBeenCalled()
    expect(preloadRoute(table, '/agents/summarise')).toBe(true)
    expect(agent).toHaveBeenCalledOnce()
    expect(agents).not.toHaveBeenCalled()

    // A nested route starts its parent's page and its own.
    expect(preloadRoute(table, '/admin/users')).toBe(true)
    expect(admin).toHaveBeenCalledOnce()
    expect(users).toHaveBeenCalledOnce()

    // An eager page and the catch-all have nothing to load.
    expect(preloadRoute(table, '/')).toBe(false)
    expect(preloadRoute(table, '/nowhere')).toBe(false)
  })
})

describe('a unit route (routePageOf)', () => {
  it('a load route is one preloadable page per loader, found by the table', () => {
    const load = loaderFor('Unit page')
    const Page = routePageOf({ load })
    expect(routePageOf({ load })).toBe(Page)
    const table = preloadRoutesOf(
      <Route
        path="/unit"
        element={
          <Guard>
            <Page />
          </Guard>
        }
      />
    )
    expect(preloadRoute(table, '/unit')).toBe(true)
    expect(load).toHaveBeenCalledOnce()
  })

  it('a Component route renders its lazy() as before, and gives the table nothing to load', async () => {
    const load = loaderFor('Lazy unit page')
    const Page = routePageOf({ Component: lazy(load) })
    const table = preloadRoutesOf(<Route path="/unit" element={<Page />} />)
    expect(preloadRoute(table, '/unit')).toBe(false)
    expect(load).not.toHaveBeenCalled()
    render(
      <MemoryRouter initialEntries={['/unit']}>
        <Suspense fallback={<p>Loading page</p>}>
          <Routes>
            <Route path="/unit" element={<Page />} />
          </Routes>
        </Suspense>
      </MemoryRouter>
    )
    expect(await screen.findByText('Lazy unit page')).toBeInTheDocument()
  })
})

describe('RoutePreloadProvider at start-up', () => {
  it("starts the address's page before the session answers, and renders it without a fallback", async () => {
    window.history.replaceState(null, '', '/agents')
    let answerSession: (response: Response) => void = () => {}
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://x')
      if (url.pathname === '/auth/session')
        return new Promise<Response>(resolve => {
          answerSession = resolve
        })
      return Promise.resolve(notFoundResponse())
    })
    vi.stubGlobal('fetch', fetchMock)
    const load = loaderFor('Agents page')
    const Agents = lazyPage(load)
    const other = loaderFor('Other page')
    const Other = lazyPage(other)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RoutePreloadProvider
          routes={
            <>
              <Route
                path="/agents"
                element={
                  <Guard>
                    <Agents />
                  </Guard>
                }
              />
              <Route path="/other" element={<Other />} />
            </>
          }
        >
          <AuthProvider>
            <MemoryRouter initialEntries={['/agents']}>
              <ProtectedRoute>
                <Suspense fallback={<p>Loading page</p>}>
                  <Agents />
                </Suspense>
              </ProtectedRoute>
            </MemoryRouter>
          </AuthProvider>
        </RoutePreloadProvider>
      </QueryClientProvider>
    )

    // The session request is out and unanswered; the page's import has already started.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(load).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
    expect(screen.queryByText('Agents page')).not.toBeInTheDocument()

    answerSession(jsonResponse(makeSession()))
    expect(await screen.findByText('Agents page')).toBeInTheDocument()
    // The module was in when the page first rendered: no suspension, no second import.
    expect(screen.queryByText('Loading page')).not.toBeInTheDocument()
    expect(load).toHaveBeenCalledOnce()
  })

  it("starts a unit's load route at start-up, beside the kit's pages", () => {
    window.history.replaceState(null, '', '/unit/42')
    const unit = loaderFor('Unit page')
    const UnitPage = routePageOf({ load: unit })
    const kit = loaderFor('Kit page')
    const KitPage = lazyPage(kit)
    render(
      <RoutePreloadProvider
        routes={
          <>
            <Route path="/unit/new" element={<KitPage />} />
            <Route
              path="/unit/:id"
              element={
                <Guard>
                  <UnitPage />
                </Guard>
              }
            />
          </>
        }
      >
        <p>shell</p>
      </RoutePreloadProvider>
    )
    expect(unit).toHaveBeenCalledOnce()
    expect(kit).not.toHaveBeenCalled()
  })

  it('starts nothing for an address no route matches', () => {
    window.history.replaceState(null, '', '/nowhere')
    const load = loaderFor('Agents page')
    const Agents = lazyPage(load)
    render(
      <RoutePreloadProvider routes={<Route path="/agents" element={<Agents />} />}>
        <p>shell</p>
      </RoutePreloadProvider>
    )
    expect(load).not.toHaveBeenCalled()
  })
})

describe('SideNav preloading', () => {
  const nav: NavConfig = [
    {
      items: [
        { to: '/', label: 'Home', icon: HomeIcon },
        { to: '/reports', label: 'Reports', icon: CubeIcon },
      ],
    },
  ]

  it("starts a link's page once on pointer enter or focus, and nothing for an unmatched link", async () => {
    stubHealthFetch()
    const load = loaderFor('Reports page')
    // A unit's `load` route, as the app's route table renders it.
    const Reports = routePageOf({ load })
    renderWithProviders(
      <RoutePreloadProvider routes={<Route path="/reports" element={<Reports />} />}>
        <SideNav items={nav} />
      </RoutePreloadProvider>,
      { session: makeSession() }
    )
    const reports = await screen.findByRole('link', { name: 'Reports' })
    expect(load).not.toHaveBeenCalled()

    fireEvent.pointerEnter(reports)
    fireEvent.focus(reports)
    fireEvent.pointerEnter(reports)
    expect(load).toHaveBeenCalledOnce()

    // Home is in no preload entry: hovering it starts nothing.
    fireEvent.pointerEnter(screen.getByRole('link', { name: 'Home' }))
    expect(load).toHaveBeenCalledOnce()
  })
})

describe('lazyPage', () => {
  it('runs one import however often it is preloaded, and the page reuses it', async () => {
    const load = loaderFor('Page')
    const Page = lazyPage(load)
    await Promise.all([Page.preload(), Page.preload()])
    render(<Page />)
    expect(screen.getByText('Page')).toBeInTheDocument()
    expect(load).toHaveBeenCalledOnce()
  })

  it('a page not yet loaded suspends as a lazy() does', async () => {
    const Page = lazyPage(loaderFor('Late page'))
    render(
      <Suspense fallback={<p>Loading page</p>}>
        <Page />
      </Suspense>
    )
    expect(screen.getByText('Loading page')).toBeInTheDocument()
    expect(await screen.findByText('Late page')).toBeInTheDocument()
  })

  it("a failed preload leaves the page's own load to surface the error", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn(() => Promise.reject(new Error('chunk gone')))
    const Page = lazyPage(load)
    await expect(Page.preload()).resolves.toBeUndefined()

    render(
      <ErrorBoundary fallback={error => <p>Page failed: {error.message}</p>}>
        <Suspense fallback={<p>Loading page</p>}>
          <Page />
        </Suspense>
      </ErrorBoundary>
    )
    expect(await screen.findByText('Page failed: chunk gone')).toBeInTheDocument()
    // The page tried again rather than reusing the failed preload.
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('a preload that failed once does not stop the page loading later', async () => {
    const load = vi
      .fn<() => Promise<{ default: ComponentType }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(pageModule('Recovered page'))
    const Page = lazyPage(load)
    await Page.preload()
    render(
      <Suspense fallback={<p>Loading page</p>}>
        <Page />
      </Suspense>
    )
    expect(await screen.findByText('Recovered page')).toBeInTheDocument()
  })
})
