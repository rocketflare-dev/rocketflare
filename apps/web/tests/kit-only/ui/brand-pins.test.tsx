/**
 * What the brand renders, end to end through the kit's chrome: the name, the sign-in panel's
 * tagline and art and the mark, on the sign-in card (`AuthCard` through `Login`) and in the side
 * nav, for a deployment that says nothing, one that sets each `[vars]` branding value, and while
 * `GET /api/health` is slow or failing (the bundled fallback). The tab title is not runtime: the
 * build writes it from `APP_NAME` (`packages/kit-tools/tests/config/page-identity.test.ts`). The dev quick-login
 * buttons are the seeded accounts, shown only when the server offers dev login (development).
 * The bundled brand is this app's own (`src/brand.ts`, `src/ui/brand/`), so the test reads it
 * from there: the panel a deployment that says nothing gets is the app's choice, not the kit's.
 */

import { roleLabelIn } from '@rocketflare/kit-contracts/registry/roles'
import { devAccountLabel } from '@rocketflare/kit-ui/components/identity/dev-account-label'
import SideNav from '@rocketflare/kit-ui/components/shell/SideNav'
import { screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BRAND } from '@/brand'
import { brand } from '@/ui/brand'
import { kitUi } from '@/ui/kit'
import Login from '@/ui/pages/Login'
import {
  type FetchLike,
  makeSession,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const HEALTH = { status: 'ok', version: '1.2.3', env: 'production' }
/** What a deployment that sets no branding var answers: the server's `APP_NAME` default only. */
const DEFAULTS = { name: BRAND.name }
const NO_DEV = { magicLink: true, providers: [], devLogin: false }

type Health = Record<string, unknown> | Response | (() => Promise<Response>)

function stubHealth(health: Health, methods: unknown = NO_DEV) {
  const routes = stubFetch({ '/auth/methods': methods })
  const fn = vi.fn<FetchLike>(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost')
    if (url.pathname === '/api/health') {
      if (typeof health === 'function') return health()
      if (health instanceof Response) return health
      return new Response(JSON.stringify({ ...HEALTH, ...health }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return routes(input, init)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

function renderSignIn(health: Health, methods?: unknown) {
  stubHealth(health, methods)
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<Login />} />
    </Routes>,
    { route: '/login', session: null }
  )
}

function renderNav(health: Health) {
  stubHealth(health)
  return renderWithProviders(<SideNav />, { session: makeSession() })
}

/** The brand row of the sign-in card: the name and the mark beside it. */
const cardBrand = (name: string = BRAND.name) => {
  const row = screen.getAllByText(name)[0]?.parentElement
  if (!row) throw new Error(`no brand row naming ${name}`)
  return row
}

/**
 * A mark: the configured `<img data-brand-logo>`, else the app's bundled mark (`brand.Mark`, an
 * `<svg>` or an `<img>`, whichever the app draws), never both.
 */
function markOf(scope: Element) {
  const img = scope.querySelector('img[data-brand-logo]')
  const bundled = scope.querySelector('svg, img')
  return img ? `img ${img.getAttribute('src')}` : bundled ? 'mark' : 'none'
}

/** What `LogoMark` draws with no logo configured: the app's mark, or an empty box without one. */
const BUNDLED_MARK = brand.Mark ? 'mark' : 'none'

/** What the sign-in panel shows: `none` with no panel, else its art and the type text. */
function panelOf() {
  const panel = screen.queryByTestId('login-panel')
  if (!panel) return 'none'
  const art = panel.getAttribute('data-art')
  // The app's drawing (`brand.LoginArt`), whatever it draws: a copy replaces the kit's.
  if (art === 'rocket') return panel.querySelector('svg, img') ? 'rocket drawing' : 'rocket'
  return `${art}: ${panel.textContent}`
}

/** The drawing panel as this app renders it: empty when its brand has no drawing. */
const ROCKET = brand.LoginArt ? 'rocket drawing' : 'rocket'
/** The panel a deployment that says nothing gets: the app's own `loginPanelArt`. */
const BUNDLED_PANEL = {
  none: 'none',
  type: `type: ${BRAND.name}${BRAND.tagline ?? ''}`,
  rocket: ROCKET,
}[brand.loginPanelArt ?? 'none']

afterEach(() => vi.unstubAllGlobals())

describe('the sign-in card', () => {
  it("a deployment that sets nothing: the name, the bundled mark, the app's own panel", async () => {
    renderSignIn(DEFAULTS)
    // The name is in the card's brand row, and on the panel too when the app's is the type one.
    await screen.findAllByText(BRAND.name)
    expect(markOf(cardBrand())).toBe(BUNDLED_MARK)
    expect(panelOf()).toBe(BUNDLED_PANEL)
  })

  it('APP_NAME: the configured name', async () => {
    renderSignIn({ name: 'Front Desk' })
    await waitFor(() => expect(markOf(cardBrand('Front Desk'))).toBe(BUNDLED_MARK))
    expect(screen.queryByText(BRAND.name)).toBeNull()
  })

  it('APP_TAGLINE on the type panel: the configured line; without one, the bundled line', async () => {
    const first = renderSignIn({ name: 'Front Desk', tagline: 'Rooms.', loginPanelArt: 'type' })
    await waitFor(() => expect(panelOf()).toBe('type: Front DeskRooms.'))
    first.unmount()
    renderSignIn({ name: 'Front Desk', loginPanelArt: 'type' })
    await waitFor(() => expect(panelOf()).toBe(`type: Front Desk${BRAND.tagline ?? ''}`))
  })

  it('APP_LOGO_URL: the configured logo in place of the bundled mark', async () => {
    renderSignIn({ ...DEFAULTS, logoUrl: 'https://cdn.example.com/mark.svg' })
    await waitFor(() => expect(markOf(cardBrand())).toBe('img https://cdn.example.com/mark.svg'))
    expect(cardBrand().querySelector('svg')).toBeNull()
  })

  it('LOGIN_PANEL_ART: none drops the panel, type sets the name, rocket draws', async () => {
    const none = renderSignIn({ ...DEFAULTS, loginPanelArt: 'none' })
    await screen.findAllByText(BRAND.name)
    await waitFor(() => expect(panelOf()).toBe('none'))
    none.unmount()
    const type = renderSignIn({ ...DEFAULTS, loginPanelArt: 'type' })
    await waitFor(() => expect(panelOf()).toBe(`type: ${BRAND.name}${BRAND.tagline ?? ''}`))
    type.unmount()
    renderSignIn({ ...DEFAULTS, loginPanelArt: 'rocket' })
    await screen.findAllByText(BRAND.name)
    await waitFor(() => expect(panelOf()).toBe(ROCKET))
  })

  it("health failing: the bundled name, mark and the app's own panel", async () => {
    const fetch = stubHealth(new Response('{}', { status: 500 }))
    renderWithProviders(
      <Routes>
        <Route path="/login" element={<Login />} />
      </Routes>,
      { route: '/login', session: null }
    )
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes('/api/health'))).toBe(true)
    )
    await screen.findAllByText(BRAND.name)
    expect(markOf(cardBrand())).toBe(BUNDLED_MARK)
    expect(panelOf()).toBe(BUNDLED_PANEL)
  })

  it('health slow: the bundled brand until it answers, then the configured one', async () => {
    let answer: (r: Response) => void = () => {}
    const pending = new Promise<Response>(resolve => {
      answer = resolve
    })
    renderSignIn(() => pending)
    await screen.findAllByText(BRAND.name)
    expect(markOf(cardBrand())).toBe(BUNDLED_MARK)
    expect(panelOf()).toBe(BUNDLED_PANEL)
    answer(
      new Response(
        JSON.stringify({ ...HEALTH, name: 'Front Desk', loginPanelArt: 'none', logoUrl: '/m.svg' }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    )
    await screen.findByText('Front Desk')
    expect(markOf(cardBrand('Front Desk'))).toBe('img /m.svg')
    expect(panelOf()).toBe('none')
  })
})

describe('the side nav', () => {
  it('a deployment that sets nothing: the name and the bundled mark', async () => {
    renderNav(DEFAULTS)
    const link = await screen.findByRole('link', { name: BRAND.name })
    expect(markOf(link)).toBe(BUNDLED_MARK)
  })

  it('APP_NAME and APP_LOGO_URL: the configured name and logo', async () => {
    renderNav({ name: 'Front Desk', logoUrl: '/brand/mark.png' })
    const link = await screen.findByRole('link', { name: 'Front Desk' })
    await waitFor(() => expect(markOf(link)).toBe('img /brand/mark.png'))
  })

  it('health failing: the bundled name and mark', async () => {
    renderNav(new Response('{}', { status: 503 }))
    const link = await screen.findByRole('link', { name: BRAND.name })
    expect(markOf(link)).toBe(BUNDLED_MARK)
  })
})

describe('the dev quick-login buttons', () => {
  const DEV = { magicLink: true, providers: [], devLogin: true }

  it('are the seeded accounts, by role label, when the server offers dev login', async () => {
    renderSignIn(DEFAULTS, DEV)
    await screen.findByText('Dev quick login')
    const section = screen.getByRole('region', { name: 'Dev quick login' })
    const buttons = within(section).getAllByRole('button')
    // The app's seeded accounts, each named by the app's own label for its role.
    const label = (role: string) => roleLabelIn(kitUi.contracts.roles, role)
    expect(buttons.map(b => [b.textContent, b.getAttribute('title')])).toEqual(
      kitUi.devAccounts.map(a => [devAccountLabel(a, label), a.email])
    )
    expect(buttons.at(-1)?.getAttribute('title')).toBe(`admin@${BRAND.devAccountDomain}`)
  })

  it('are absent when it does not (staging, production)', async () => {
    renderSignIn(DEFAULTS, NO_DEV)
    await screen.findByLabelText('Email address')
    expect(screen.queryByText('Dev quick login')).toBeNull()
  })
})
