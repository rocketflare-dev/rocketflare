/**
 * The sign-in frame is the app's to replace: `brand.AuthFrame` draws every page outside the shell
 * (the nine public pages, each through `AuthCard`), handed the page's content and its `width`,
 * `footer` and `split`. With no `AuthFrame` the kit's frame draws them as before, and
 * `brand.authHeaderTagline` puts the tagline beside the name in its header (off by default).
 */

import type { AuthCardProps } from '@rocketflare/kit-ui/components/identity/AuthCard'
import { KitAuthFrame } from '@rocketflare/kit-ui/components/identity/AuthCard'
import ThemeToggle from '@rocketflare/kit-ui/components/shell/ThemeToggle'
import { useAppInfo } from '@rocketflare/kit-ui/hooks/useAppInfo'
import type { KitBrand } from '@rocketflare/kit-ui/kit-ui'
import { screen, waitFor, within } from '@testing-library/react'
import { testKitUi } from '@testkit/integration'
import type { ReactElement } from 'react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CliConfirm from '@/ui/pages/CliConfirm'
import InviteAccept from '@/ui/pages/InviteAccept'
import Login from '@/ui/pages/Login'
import MagicLinkConfirm from '@/ui/pages/MagicLinkConfirm'
import MagicLinkSent from '@/ui/pages/MagicLinkSent'
import NoAccess from '@/ui/pages/NoAccess'
import OAuthConsent from '@/ui/pages/OAuthConsent'
import Pending from '@/ui/pages/Pending'
import SelectTenant from '@/ui/pages/SelectTenant'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

afterEach(() => vi.unstubAllGlobals())

/** The kit frame's header control, which only the kit frame draws. */
const THEME_TOGGLE = /Switch to (dark|light) mode/
const BASE: KitBrand = { name: 'Harbour Ops', tagline: 'Every berth, every boat.' }

/** The app's frame: marks itself, says what it was handed, and draws the page's content. */
function AppFrame({ children, width, split, footer }: AuthCardProps) {
  return (
    <section data-testid="app-frame" data-width={width ?? ''} data-split={String(!!split)}>
      {children}
      {footer}
    </section>
  )
}

const signedOut = null
const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const noOrg = () => makeSession({ tenant: null, tenants: [] })

/** Each public page, at its route, with the session it is reached with. */
const PAGES: Array<{
  name: string
  route: string
  path: string
  element: ReactElement
  session: ReturnType<typeof makeSession> | null
}> = [
  { name: 'Login', route: '/login', path: '/login', element: <Login />, session: signedOut },
  {
    name: 'MagicLinkSent',
    route: '/magic-link/sent?email=a%40example.test',
    path: '/magic-link/sent',
    element: <MagicLinkSent />,
    session: signedOut,
  },
  {
    name: 'MagicLinkConfirm',
    route: '/magic-link/confirm?token=abc',
    path: '/magic-link/confirm',
    element: <MagicLinkConfirm />,
    session: signedOut,
  },
  {
    name: 'InviteAccept',
    route: '/invite/tok',
    path: '/invite/:token',
    element: <InviteAccept />,
    session: makeSession(),
  },
  {
    name: 'CliConfirm',
    route: '/cli/confirm?redirect_uri=http%3A%2F%2F127.0.0.1%3A5555%2Fcallback',
    path: '/cli/confirm',
    element: <CliConfirm />,
    session: makeSession(),
  },
  {
    name: 'OAuthConsent',
    route: '/consent?request=not-a-uuid',
    path: '/consent',
    element: <OAuthConsent />,
    session: makeSession(),
  },
  {
    name: 'SelectTenant',
    route: '/select-tenant',
    path: '/select-tenant',
    element: <SelectTenant />,
    session: makeSession({
      tenant: null,
      tenants: [makeTenant(), makeTenant({ id: OTHER_TENANT })],
    }),
  },
  { name: 'Pending', route: '/pending', path: '/pending', element: <Pending />, session: noOrg() },
  {
    name: 'NoAccess',
    route: '/no-access',
    path: '/no-access',
    element: <NoAccess />,
    session: noOrg(),
  },
]

function renderPage(page: (typeof PAGES)[number], brand: KitBrand) {
  stubFetch({
    '/auth/methods': { magicLink: true, providers: [], devLogin: false },
    '/api/invitations/pending': { items: [] },
  })
  return renderWithProviders(
    <Routes>
      <Route path={page.path} element={page.element} />
    </Routes>,
    { route: page.route, session: page.session, kitUi: testKitUi({ brand }) }
  )
}

describe('brand.AuthFrame', () => {
  it.each(PAGES)('$name renders in the app’s frame', async page => {
    renderPage(page, { ...BASE, AuthFrame: AppFrame })
    const frame = await screen.findByTestId('app-frame')
    expect(frame).not.toBeEmptyDOMElement()
    // The kit's own frame (its header carries the theme toggle) is not drawn at all.
    expect(screen.queryByRole('button', { name: THEME_TOGGLE })).toBeNull()
  })

  it('is handed what the page hands AuthCard: the sign-in page is split', async () => {
    renderPage(PAGES[0] as (typeof PAGES)[number], { ...BASE, AuthFrame: AppFrame })
    expect(await screen.findByTestId('app-frame')).toHaveAttribute('data-split', 'true')
  })

  it('may draw the kit frame inside its own', async () => {
    const Wrapped = (props: AuthCardProps) => (
      <div data-testid="wrapper">
        <KitAuthFrame {...props} />
      </div>
    )
    renderPage(PAGES[0] as (typeof PAGES)[number], { ...BASE, AuthFrame: Wrapped })
    const wrapper = await screen.findByTestId('wrapper')
    await waitFor(() => expect(within(wrapper).getByText('Harbour Ops')).toBeInTheDocument())
  })

  it('may rebuild the kit header from public entries: the name and the theme switch', async () => {
    const OwnHeader = ({ children }: AuthCardProps) => {
      const { name } = useAppInfo()
      return (
        <section data-testid="own-header">
          <header>
            <span>{name}</span>
            <ThemeToggle />
          </header>
          {children}
        </section>
      )
    }
    renderPage(PAGES[7] as (typeof PAGES)[number], { ...BASE, AuthFrame: OwnHeader })
    const frame = await screen.findByTestId('own-header')
    await waitFor(() => expect(within(frame).getByText('Harbour Ops')).toBeInTheDocument())
    expect(within(frame).getByRole('button', { name: THEME_TOGGLE })).toBeInTheDocument()
  })
})

describe('the kit frame, unchanged without one', () => {
  // The frame has two layouts, split for sign-in and a card for the rest: one page for each. That
  // every page is drawn by the frame is held above.
  it.each(PAGES.filter(page => ['Login', 'Pending'].includes(page.name)))(
    '$name renders in the kit frame with the name alone in its header',
    async page => {
      renderPage(page, BASE)
      await waitFor(() => expect(screen.getAllByText('Harbour Ops').length).toBeGreaterThan(0))
      expect(screen.queryByTestId('app-frame')).toBeNull()
      expect(screen.getByRole('button', { name: THEME_TOGGLE })).toBeInTheDocument()
      expect(screen.queryByTestId('auth-header-tagline')).toBeNull()
    }
  )

  it('authHeaderTagline puts the tagline beside the name', async () => {
    renderPage(PAGES[7] as (typeof PAGES)[number], { ...BASE, authHeaderTagline: true })
    expect(await screen.findByTestId('auth-header-tagline')).toHaveTextContent(
      'Every berth, every boat.'
    )
  })
})
