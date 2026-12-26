/**
 * The shell on a narrow screen: the menu button toggles the drawer and says which way, a change
 * of route closes it, the `#drawer-toggle` checkbox stays the state an app or plugin may drive,
 * and the top bar carries the brand, yielding to `headerStart` as `brandBesideHeaderStart` says.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  makeSession,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen, within } from '@testing-library/react'
import { Link, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Layout, { type LayoutProps } from '../../src/components/shell/Layout'
import type { KitBrand, KitShell } from '../../src/kit-ui'

const FixtureMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 10 10" className={className} aria-hidden="true" data-testid="mark" />
)
const BRAND: KitBrand = { name: 'Fixture Brand', Mark: FixtureMark }

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

function renderShell(props: Partial<Omit<LayoutProps, 'children'>> = {}, shell?: KitShell) {
  stubFetch({ '/api/health': { status: 'ok', version: 'dev', env: 'production' } })
  renderWithProviders(
    <Layout {...props}>
      <Link to="/elsewhere">Go elsewhere</Link>
      <Where />
    </Layout>,
    { route: '/', session: makeSession(), kitUi: testKitUi({ brand: BRAND, shell }) }
  )
  return document.getElementById('drawer-toggle') as HTMLInputElement
}

const menuButton = () => screen.getByRole('button', { name: /^(Open|Close) navigation$/ })
const topBar = () => within(screen.getByRole('banner'))

const width = window.innerWidth
beforeEach(() => {
  window.innerWidth = 360
})
afterEach(() => {
  window.innerWidth = width
  vi.unstubAllGlobals()
})

describe('the drawer', () => {
  it('opens and closes from the menu button, whose label and aria-expanded follow it', () => {
    const toggle = renderShell()
    expect(menuButton()).toHaveAccessibleName('Open navigation')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).toHaveAttribute('aria-controls', 'app-drawer-side')
    expect(document.getElementById('app-drawer-side')).toHaveClass('drawer-side')

    fireEvent.click(menuButton())
    expect(toggle.checked).toBe(true)
    expect(menuButton()).toHaveAccessibleName('Close navigation')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(menuButton())
    expect(toggle.checked).toBe(false)
    expect(menuButton()).toHaveAccessibleName('Open navigation')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('follows the checkbox when something else changes it', () => {
    const toggle = renderShell()
    // The overlay is a label for the checkbox, as an app's own control may be.
    fireEvent.click(toggle)
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    toggle.checked = false
    fireEvent(toggle, new Event('change', { bubbles: true }))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes when the route changes, whatever navigated', () => {
    const toggle = renderShell()
    fireEvent.click(menuButton())
    expect(toggle.checked).toBe(true)
    fireEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/elsewhere')
    expect(toggle.checked).toBe(false)
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps the menu button at the touch-size minimum', () => {
    renderShell()
    expect(menuButton()).toHaveClass('pointer-coarse:min-h-11', 'pointer-coarse:min-w-11')
  })
})

describe('navPanel', () => {
  it('is drawn in the drawer in place of the side nav, told whether it shows and able to close it', () => {
    const toggle = renderShell({
      sidebarFooter: <span>Acme · Owner</span>,
      navPanel: ({ open, close }) => (
        <button type="button" onClick={close}>
          {open ? 'Shown' : 'Hidden'}
        </button>
      ),
    })
    const side = document.getElementById('app-drawer-side') as HTMLElement
    expect(within(side).queryByRole('navigation')).toBeNull()
    expect(screen.queryByText('Acme · Owner')).toBeNull()
    expect(within(side).getByRole('button')).toHaveTextContent('Hidden')
    fireEvent.click(menuButton())
    fireEvent.click(within(side).getByRole('button', { name: 'Shown' }))
    expect(toggle.checked).toBe(false)
    expect(within(side).getByRole('button')).toHaveTextContent('Hidden')
  })

  it('without one, the side nav is drawn', () => {
    renderShell()
    const side = document.getElementById('app-drawer-side') as HTMLElement
    expect(within(side).getByRole('navigation')).toBeInTheDocument()
  })

  it('is not drawn where the app has no side nav', () => {
    renderShell({ navPanel: () => <span>The panel</span> }, { sideNav: false })
    expect(screen.queryByText('The panel')).toBeNull()
  })
})

describe('the brand in the top bar', () => {
  it('draws the mark and the name as a link home below lg, and the side nav drops its own there', () => {
    renderShell()
    const brand = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(brand).toHaveAttribute('href', '/')
    expect(brand).toHaveClass('lg:hidden', 'pointer-coarse:min-h-11')
    expect(within(brand).getByTestId('mark')).toBeInTheDocument()
    expect(within(brand).getByText('Fixture Brand')).toHaveClass('truncate')

    const navBrand = within(screen.getByRole('complementary')).getByRole('link', {
      name: 'Fixture Brand',
    })
    expect(navBrand.parentElement).toHaveClass('hidden', 'lg:flex')
  })

  it('yields to headerStart below sm by default', () => {
    renderShell({ headerStart: <span>Switcher</span> })
    const brand = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(brand).toHaveAttribute('data-top-bar-brand', 'from-sm')
    expect(brand).toHaveClass('max-sm:group-has-[>.app-header-start:not(:empty)]/header:hidden')
    expect(topBar().getByText('Switcher').parentElement).toHaveClass('app-header-start')
  })

  it('stays beside headerStart at every width with "always"', () => {
    renderShell({ headerStart: <span>Switcher</span>, brandBesideHeaderStart: 'always' })
    const always = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(always.className).not.toMatch(/group-has/)
  })

  it('gives way at every width with "never"', () => {
    renderShell({ headerStart: <span>Switcher</span>, brandBesideHeaderStart: 'never' })
    const never = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(never).toHaveClass('group-has-[>.app-header-start:not(:empty)]/header:hidden')
    expect(never.className).not.toMatch(/max-sm:/)
  })

  it('keeps a 44px touch target when it shrinks to the mark', () => {
    renderShell({ headerStart: <span>Switcher</span> })
    const brand = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(brand).toHaveClass('pointer-coarse:min-h-11', 'pointer-coarse:min-w-11')
  })

  it('leaves the headerStart wrapper empty when its content renders nothing, so the brand stays', () => {
    const Nothing = () => null
    renderShell({ headerStart: <Nothing /> })
    const wrapper = screen.getByRole('banner').querySelector('.app-header-start')
    expect(wrapper).toBeEmptyDOMElement()
    expect(wrapper).toHaveClass('empty:hidden')
  })
})

const KIT_CSS = readFileSync(path.resolve(__dirname, '../../src/styles/kit.css'), 'utf8')

/** Each rule `kit.css` gives the drawer's brand row back with: its media query and selector. */
function drawerBrandRules() {
  const rules: { media: string; selector: string }[] = []
  for (const block of KIT_CSS.matchAll(/@media \(([^)]+)\) \{([^}]*\.app-nav-brand[^}]*)\}/g)) {
    const [, media = '', body = ''] = block
    rules.push({ media, selector: body.slice(0, body.indexOf('{')).trim() })
  }
  return rules
}

/** The media queries under which the rendered drawer shows its brand row. */
function drawerBrandShowsBelow() {
  const row = screen.getByRole('complementary').querySelector('.app-nav-brand')
  return drawerBrandRules()
    .filter(rule => row?.matches(rule.selector))
    .map(rule => rule.media)
}

describe('the brand in the drawer', () => {
  it('is the side nav brand row, hidden below lg unless kit.css gives it back', () => {
    renderShell()
    const row = screen.getByRole('complementary').querySelector('.app-nav-brand')
    expect(row).toHaveClass('hidden', 'lg:flex')
    expect(drawerBrandRules()).toHaveLength(2)
  })

  it('shows below sm where the top bar brand yields to headerStart by default', () => {
    renderShell({ headerStart: <span>Switcher</span> })
    expect(drawerBrandShowsBelow()).toEqual(['width < 40rem'])
  })

  it('shows below lg where the top bar brand never shows beside headerStart', () => {
    renderShell({ headerStart: <span>Switcher</span>, brandBesideHeaderStart: 'never' })
    expect(drawerBrandShowsBelow()).toEqual(['width < 64rem'])
  })

  it('stays hidden while the top bar shows the brand beside headerStart', () => {
    renderShell({ headerStart: <span>Switcher</span>, brandBesideHeaderStart: 'always' })
    expect(drawerBrandShowsBelow()).toEqual([])
  })

  it('stays hidden when headerStart renders nothing, whatever the mode', () => {
    const Nothing = () => null
    renderShell({ headerStart: <Nothing />, brandBesideHeaderStart: 'never' })
    expect(drawerBrandShowsBelow()).toEqual([])
  })
})

describe('with no side nav (`createKitUi({ shell: { sideNav: false } })`)', () => {
  it('renders no drawer, no side nav and no menu button', () => {
    const toggle = renderShell({}, { sideNav: false })
    expect(toggle).toBeNull()
    expect(document.getElementById('app-drawer-side')).toBeNull()
    expect(document.querySelector('.drawer')).toBeNull()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /navigation$/ })).not.toBeInTheDocument()
  })

  it('shows sidebarFooter in the top bar, before headerEnd, from md up', () => {
    renderShell(
      { sidebarFooter: <span>Acme · Owner</span>, headerEnd: <span>End</span> },
      { sideNav: false }
    )
    const footer = topBar().getByText('Acme · Owner')
    const slot = footer.closest('.app-header-footer')
    expect(slot).not.toBeNull()
    expect(slot).toHaveClass('hidden', 'md:flex')
    // Before the account controls, so the bar reads: brand · nav · where you are · you.
    const end = topBar().getByText('End')
    expect(slot?.compareDocumentPosition(end)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('re-points the rail’s text tokens there, so a footer drawn for the rail reads on the bar', () => {
    const rule = /\.app-header-footer\s*\{([^}]*)\}/.exec(KIT_CSS)?.[1] ?? ''
    expect(rule).toMatch(/--rail-text:\s*var\(--text-primary\)/)
    expect(rule).toMatch(/--rail-text-muted:\s*var\(--text-muted\)/)
  })

  it('keeps sidebarFooter in the side nav, never the top bar, with the side nav on', () => {
    renderShell({ sidebarFooter: <span>Acme · Owner</span> })
    expect(topBar().queryByText('Acme · Owner')).not.toBeInTheDocument()
    expect(within(screen.getByRole('complementary')).getByText('Acme · Owner')).toBeInTheDocument()
  })

  it('renders no footer slot when there is no sidebarFooter', () => {
    renderShell({}, { sideNav: false })
    expect(document.querySelector('.app-header-footer')).toBeNull()
  })

  it('draws the brand in the top bar at every width', () => {
    renderShell({}, { sideNav: false })
    const brand = topBar().getByRole('link', { name: 'Fixture Brand' })
    expect(brand).toHaveAttribute('href', '/')
    expect(brand.className).not.toMatch(/lg:hidden/)
  })

  it('keeps the top bar slots and the page', () => {
    renderShell(
      {
        headerStart: <span>Start</span>,
        headerCenter: <nav>Top nav</nav>,
        headerEnd: <span>End</span>,
      },
      { sideNav: false }
    )
    expect(topBar().getByText('Start')).toBeInTheDocument()
    expect(topBar().getByText('Top nav')).toBeInTheDocument()
    expect(topBar().getByText('End')).toBeInTheDocument()
    expect(screen.getByRole('main')).toContainElement(screen.getByTestId('where'))
  })

  it('sizes a workspace page to the viewport, as with the drawer', () => {
    renderShell({ workspace: true }, { sideNav: false })
    expect(screen.getByRole('main')).toHaveClass('overflow-clip')
    expect(screen.getByRole('main').parentElement).toHaveClass('h-dvh')
  })

  it('still closes nothing and throws nothing on a change of route', () => {
    renderShell({}, { sideNav: false })
    fireEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/elsewhere')
  })

  it('is the side nav and its drawer by default', () => {
    expect(testKitUi().shell).toEqual({ sideNav: true })
  })
})
