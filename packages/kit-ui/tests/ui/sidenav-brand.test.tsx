/**
 * The side nav's brand row (`KitBrand.NavBrand`): unset, the kit's row (the mark and the
 * app's name); set, the app's component in its place, told whether the rail is collapsed and
 * handed the name. Either way the row's link is named by the app's name, so a brand row that
 * renders no text still has an accessible name.
 */
import { HomeIcon } from '@heroicons/react/24/outline'
import {
  makeSession,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SideNav from '../../src/components/shell/SideNav'
import type { KitBrand } from '../../src/kit-ui'
import type { NavConfig } from '../../src/navigation/nav-config'

const FixtureMark = ({ className }: { className?: string }) => (
  <svg data-testid="fixture-mark" viewBox="0 0 10 10" className={className} aria-hidden="true" />
)
const FixtureNavBrand = ({ collapsed, name }: { collapsed: boolean; name: string }) => (
  <span data-testid="fixture-nav-brand" data-collapsed={String(collapsed)} data-name={name} />
)

const NAV: NavConfig = [{ items: [{ to: '/', label: 'Home', icon: HomeIcon }] }]

function renderNav(brand: KitBrand) {
  vi.stubGlobal('fetch', stubFetch({ '/api/health': { status: 'ok', name: 'Fixture App' } }))
  return renderWithProviders(<SideNav items={NAV} />, {
    route: '/',
    session: makeSession(),
    kitUi: testKitUi({ brand }),
  })
}

/** The brand row's link: the one whose name is the app's. */
const brandLink = () => screen.getByRole('link', { name: 'Fixture App' })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('sideNavCollapsed')
})

describe('the side nav brand row', () => {
  it('without NavBrand: the mark and the name, as the kit draws them', async () => {
    renderNav({ name: 'Fixture App', Mark: FixtureMark })
    await waitFor(() => expect(brandLink()).toHaveTextContent('Fixture App'))
    expect(brandLink()).toContainElement(screen.getByTestId('fixture-mark'))
    expect(screen.queryByTestId('fixture-nav-brand')).not.toBeInTheDocument()
  })

  it('with NavBrand, expanded: the app’s row in place of the mark and the name', async () => {
    renderNav({ name: 'Fixture App', Mark: FixtureMark, NavBrand: FixtureNavBrand })
    await waitFor(() =>
      expect(screen.getByTestId('fixture-nav-brand')).toHaveAttribute('data-name', 'Fixture App')
    )
    const row = screen.getByTestId('fixture-nav-brand')
    expect(row).toHaveAttribute('data-collapsed', 'false')
    expect(brandLink()).toContainElement(row)
    expect(screen.queryByTestId('fixture-mark')).not.toBeInTheDocument()
    // The row renders no text; the link keeps the app's name as its label.
    expect(brandLink()).toHaveTextContent('')
  })

  it('with NavBrand, collapsed: told so', async () => {
    localStorage.setItem('sideNavCollapsed', 'true')
    renderNav({ name: 'Fixture App', Mark: FixtureMark, NavBrand: FixtureNavBrand })
    await waitFor(() =>
      expect(screen.getByTestId('fixture-nav-brand')).toHaveAttribute('data-collapsed', 'true')
    )
    expect(brandLink()).toContainElement(screen.getByTestId('fixture-nav-brand'))
  })
})
