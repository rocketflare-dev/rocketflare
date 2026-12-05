/**
 * The UI assembly on its own, with no app: `createKitUi` (the domain gate, nav splicing, units read
 * on every access), `useKitUi` / `useBrand` with and without a provider, and the kit's chrome
 * (`SideNav`, the extension hook) over a fixture assembly from `testKitUi()`.
 */
import { CubeIcon } from '@heroicons/react/24/outline'
import { CORE_FEATURES } from '@rocketflare/kit-contracts/registry/features'
import {
  makeSession,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  useUiExtensionSources,
  useUiExtensions,
} from '../../src/components/plugins/plugin-extensions'
import SideNav from '../../src/components/shell/SideNav'
import type { NavGuard } from '../../src/hooks/useNavGuard'
import {
  createKitUi,
  KitUiMissingError,
  type KitUiUnit,
  NEUTRAL_BRAND,
  useBrand,
  useContracts,
  useKitUi,
} from '../../src/kit-ui'
import { KIT_NAV } from '../../src/navigation/kit-nav'

const OWN: NavGuard = { action: 'read', subject: 'Thing' }
const Page = () => null

function unit(id: string, extra: Partial<KitUiUnit> = {}): KitUiUnit {
  return {
    id,
    shared: { id },
    routes: [
      { path: `/${id}` },
      { path: `/${id}/own`, guard: OWN },
      { path: `/${id}/open`, tier: 'public' },
      { path: `/${id}/holding`, tier: 'noTenant', guard: OWN },
      { path: `/${id}/wide`, tier: 'workspace' },
    ],
    nav: [{ items: [{ to: `/${id}`, label: id, icon: CubeIcon, guard: OWN }] }],
    homeLinks: [{ to: `/${id}`, label: id, description: id, icon: CubeIcon, guard: OWN }],
    homeCards: [{ id: 'c', Component: Page as never }],
    header: [{ id: 'h', Component: Page as never, guard: 'admin' }],
    settingsTabs: () => [{ id: `${id}-tab`, label: id, content: null }],
    ...extra,
  }
}

const base = {
  nav: [{ items: [KIT_NAV.home] }],
  quickLinks: [],
  settings: { guard: 'admin' as const, tabs: [] },
  contracts: testKitUi().contracts,
}

describe('createKitUi', () => {
  it('ANDs the unit’s domain into every door, and leaves public and noTenant routes alone', () => {
    const [u] = createKitUi({ ...base, units: [unit('lab')] }).units
    const domain = { domain: 'lab' }
    expect(u?.routes.map(r => r.guard)).toEqual([domain, [domain, OWN], undefined, OWN, domain])
    expect(u?.nav?.[0]?.items[0]?.guard).toEqual([domain, OWN])
    expect(u?.homeLinks?.[0]?.guard).toEqual([domain, OWN])
    expect(u?.homeCards?.[0]?.guard).toEqual(domain)
    expect(u?.header?.[0]?.guard).toEqual([domain, 'admin'])
    expect(u?.settingsTabs?.({ can: () => true })[0]?.guard).toEqual(domain)
  })

  it('gives every door carrying the same guard one guard object, read after read', () => {
    const kitUi = createKitUi({ ...base, units: [unit('lab')] })
    const u = kitUi.units[0]
    expect(u?.routes[1]?.guard).toBe(u?.nav?.[0]?.items[0]?.guard)
    expect(u?.routes[1]?.guard).toBe(u?.homeLinks?.[0]?.guard)
    expect(kitUi.units[0]).toBe(u)
  })

  it('leaves the unit’s extensions and everything else as they were', () => {
    const lab = unit('lab', { extensions: { k: [1] } })
    const [u] = createKitUi({ ...base, units: [lab] }).units
    expect(u?.extensions).toBe(lab.extensions)
    expect(u?.shared).toBe(lab.shared)
  })

  it('splices each unit’s nav groups into the app’s nav, and keeps the app’s nav as handed in', () => {
    const kitUi = createKitUi({
      units: [unit('lab'), unit('ops', { nav: [{ label: 'Ops', items: [] }] })],
      nav: [{ items: [KIT_NAV.home] }, { label: 'Organisation', items: [KIT_NAV.settings] }],
      quickLinks: [],
      settings: { guard: 'admin', tabs: [] },
      contracts: base.contracts,
    })
    expect(
      kitUi.nav.map(g => ('items' in g ? `${g.label ?? '—'}:${g.items.map(i => i.label)}` : ''))
    ).toEqual(['—:Home,lab', 'Ops:', 'Organisation:Settings'])
    expect(kitUi.appNav).toHaveLength(2)
  })

  it('reads its units on every access, so a list that changes is seen', () => {
    const list: KitUiUnit[] = []
    const kitUi = createKitUi({ ...base, units: list })
    expect(kitUi.units).toEqual([])
    list.push(unit('late'))
    expect(kitUi.units.map(u => u.id)).toEqual(['late'])
    expect(
      kitUi.nav[0] && 'items' in kitUi.nav[0] ? kitUi.nav[0].items.map(i => i.label) : []
    ).toEqual(['Home', 'late'])
  })

  it('falls back to the neutral brand', () => {
    expect(createKitUi({ ...base, units: [] }).brand).toBe(NEUTRAL_BRAND)
  })

  it('carries the contracts it is handed, unchanged', () => {
    expect(createKitUi({ ...base, units: [] }).contracts).toBe(base.contracts)
  })
})

function AssemblyProbe() {
  return <output>{useKitUi().units.length}</output>
}
function ContractsProbe() {
  return <output data-testid="agents">{useContracts().agents.AGENT_KEYS.length}</output>
}
function BrandProbe() {
  return <output data-testid="brand">{useBrand().name}</output>
}

describe('the provider', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('useKitUi without one throws the named error, saying how to mount one', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<AssemblyProbe />)).toThrow(KitUiMissingError)
    expect(() => render(<AssemblyProbe />)).toThrow(/KitUiProvider.*renderWithProviders/)
    quiet.mockRestore()
  })

  it('useContracts without one throws the same named error', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<ContractsProbe />)).toThrow(KitUiMissingError)
    quiet.mockRestore()
  })

  it('useContracts reads the mounted assembly’s contracts; testKitUi’s are the kit’s own', () => {
    stubFetch()
    const kitUi = testKitUi()
    renderWithProviders(<ContractsProbe />, { kitUi })
    expect(screen.getByTestId('agents')).toHaveTextContent('0')
    expect(kitUi.contracts.units).toEqual([])
    expect([...kitUi.contracts.features.FEATURE_KEYS].sort()).toEqual([...CORE_FEATURES].sort())
  })

  it('useBrand without one answers the neutral brand', () => {
    render(<BrandProbe />)
    expect(screen.getByTestId('brand')).toHaveTextContent('App')
  })

  it('useBrand reads the mounted assembly’s brand', () => {
    stubFetch()
    renderWithProviders(<BrandProbe />, { kitUi: testKitUi({ brand: { name: 'Acme Ops' } }) })
    expect(screen.getByTestId('brand')).toHaveTextContent('Acme Ops')
  })
})

function ExtensionsProbe() {
  return (
    <>
      <output data-testid="ext">{useUiExtensions('k').join(',')}</output>
      <output data-testid="ext-sources">{useUiExtensionSources('k').join(',')}</output>
    </>
  )
}

describe('the kit chrome over a fixture assembly', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('SideNav renders the assembly’s nav, a unit’s item behind its domain', async () => {
    stubFetch()
    renderWithProviders(<SideNav />, {
      session: { ...makeSession(), domains: ['lab'] },
      kitUi: testKitUi({ units: [unit('lab'), unit('ops')] }),
    })
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    const labels = within(nav)
      .getAllByRole('link')
      .map(a => a.textContent)
    expect(labels).toEqual([
      'Home',
      'Chat',
      'Agents',
      'Knowledge',
      'Search',
      'Settings',
      'Activity',
    ])
  })

  it('SideNav shows a unit item the session lists and whose own guard passes', async () => {
    stubFetch()
    renderWithProviders(<SideNav />, {
      session: { ...makeSession(), domains: ['lab'] },
      kitUi: testKitUi({
        units: [unit('lab', { nav: [{ items: [{ to: '/lab', label: 'lab', icon: CubeIcon }] }] })],
      }),
    })
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'lab' })).toBeInTheDocument()
  })

  it('useUiExtensions lists the assembly’s units’ entries in order', () => {
    stubFetch()
    renderWithProviders(<ExtensionsProbe />, {
      kitUi: testKitUi({
        units: [
          unit('a', { extensions: { k: ['a1'] } }),
          unit('quiet'),
          unit('b', { extensions: { k: ['b1', 'b2'] } }),
        ],
      }),
    })
    expect(screen.getByTestId('ext')).toHaveTextContent('a1,b1,b2')
    expect(screen.getByTestId('ext-sources')).toHaveTextContent('a,b')
  })
})
