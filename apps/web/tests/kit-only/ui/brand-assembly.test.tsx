/**
 * The brand is the app's: the kit's chrome draws what the assembly hands it (`createKitUi({
 * brand })`), never a brand of its own. A fixture brand on a plain kit (`testKitUi`) shows its
 * name, tagline, mark, drawing and dev accounts until the deployment answers, the deployment's
 * values win once it does, and with no assembly at all (a leaf rendered alone, as a plugin's tests
 * render one) the neutral brand shows and nothing throws.
 */

import { AuthCard } from '@rocketflare/kit-ui/components/identity/AuthCard'
import { LogoMark } from '@rocketflare/kit-ui/components/shared'
import SideNav from '@rocketflare/kit-ui/components/shell/SideNav'
import type { KitBrand } from '@rocketflare/kit-ui/kit-ui'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { testKitUi } from '@testkit/integration'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BRAND } from '@/brand'
import Login from '@/ui/pages/Login'
import {
  createTestQueryClient,
  makeSession,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const FixtureMark = ({ className }: { className?: string }) => (
  <i data-testid="fixture-mark" className={className} />
)
const FixtureArt = () => <i data-testid="fixture-art" />
const FIXTURE: KitBrand = {
  name: 'Harbour Ops',
  tagline: 'Every berth, every boat.',
  loginPanelArt: 'rocket',
  Mark: FixtureMark,
  LoginArt: FixtureArt,
  devAccountDomain: 'harbour.example.com',
}
const HEALTH = { status: 'ok', version: '1.2.3', env: 'production' }
const DEV = { magicLink: true, providers: [], devLogin: true }

afterEach(() => vi.unstubAllGlobals())

function signIn(health: unknown, brand: KitBrand = FIXTURE) {
  stubFetch({ '/auth/methods': DEV, '/api/health': health })
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<Login />} />
    </Routes>,
    { route: '/login', session: null, kitUi: testKitUi({ brand }) }
  )
}

describe("the app's brand on the sign-in card", () => {
  it('shows the brand while the deployment has not answered (health failing)', async () => {
    signIn(new Response('{}', { status: 500 }))
    await screen.findByText('Dev quick login')
    expect(screen.getByText('Harbour Ops')).toBeInTheDocument()
    expect(screen.getByTestId('fixture-mark')).toBeInTheDocument()
    expect(screen.getByTestId('fixture-art')).toBeInTheDocument()
    expect(screen.queryByText(BRAND.name)).toBeNull()
  })

  it("sets the brand's tagline on the type panel when the deployment gives none", async () => {
    signIn({ ...HEALTH, name: 'Harbour Ops', loginPanelArt: 'type' })
    await waitFor(() =>
      expect(screen.getByTestId('login-panel')).toHaveTextContent(
        'Harbour OpsEvery berth, every boat.'
      )
    )
  })

  it("the deployment's values win over the brand", async () => {
    signIn({
      ...HEALTH,
      name: 'Front Desk',
      tagline: 'Rooms.',
      loginPanelArt: 'type',
      logoUrl: '/l.svg',
    })
    await waitFor(() =>
      expect(screen.getByTestId('login-panel')).toHaveTextContent('Front DeskRooms.')
    )
    expect(screen.queryByTestId('fixture-mark')).toBeNull()
    expect(document.querySelector('img[data-brand-logo][src="/l.svg"]')).not.toBeNull()
  })

  it("offers the brand domain's accounts as the quick logins", async () => {
    signIn(new Response('{}', { status: 500 }))
    const section = await screen.findByRole('region', { name: 'Dev quick login' })
    expect(
      within(section)
        .getAllByRole('button')
        .map(b => b.getAttribute('title'))
    ).toEqual([
      'owner@example.test',
      'admin@example.test',
      'member@example.test',
      'admin@harbour.example.com',
    ])
  })

  it('draws an empty panel for rocket when the brand has no drawing', async () => {
    signIn(new Response('{}', { status: 500 }), { name: 'Plain', loginPanelArt: 'rocket' })
    const panel = await screen.findByTestId('login-panel')
    expect(panel).toHaveAttribute('data-art', 'rocket')
    expect(panel).toBeEmptyDOMElement()
  })
})

describe("the app's brand in the side nav", () => {
  it('names the link and draws the mark from the brand', async () => {
    stubFetch({ '/api/health': new Response('{}', { status: 503 }) })
    renderWithProviders(<SideNav />, {
      session: makeSession(),
      kitUi: testKitUi({ brand: FIXTURE }),
    })
    const link = await screen.findByRole('link', { name: 'Harbour Ops' })
    expect(within(link).getByTestId('fixture-mark')).toBeInTheDocument()
  })
})

describe('with no assembly mounted', () => {
  function bare(ui: React.ReactNode) {
    stubFetch()
    return render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>
    )
  }

  it('LogoMark draws an empty box of its size, and nothing throws', () => {
    const { container } = bare(<LogoMark className="w-9 h-9" />)
    const box = container.firstElementChild
    expect(box?.tagName).toBe('SPAN')
    expect(box).toHaveClass('w-9', 'h-9')
    expect(box).toHaveAttribute('aria-hidden', 'true')
  })

  it('AuthCard shows the neutral name and no panel', () => {
    bare(
      <AuthCard split>
        <p>form</p>
      </AuthCard>
    )
    expect(screen.getByText('App')).toBeInTheDocument()
    expect(screen.getByText('form')).toBeInTheDocument()
    expect(screen.queryByTestId('login-panel')).toBeNull()
  })
})
