/**
 * `testKitUi(overrides)`: a UI assembly with no app — no units, the kit's nav items in a fixture
 * nav, no quick links or core settings tabs, the neutral brand, and the kit's own contracts (no
 * unit's agent, flag or realtime root: pass `contracts` for a block that parses one). The UI twin
 * of building a context with no app's units: a kit block (`SideNav`, a palette over the navigation list) is tested on its
 * own, and a plugin tests its own block against a plain kit, with
 * `renderWithProviders(ui, { kitUi: testKitUi({ units: [myUnit] }) })`. Its `queryKeys` are the
 * kit's merged with each unit's (and any `queryKeys` override), typed as `createKitUi` types them.
 */

import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import {
  type AppQueryKeys,
  createKitUi,
  type KitUi,
  type KitUiInput,
  type KitUiUnit,
  type MergedQueryKeys,
  type UiContracts,
} from '@rocketflare/kit-ui/kit-ui'
import { KIT_NAV, SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'

/** The kit's items, grouped as a new app starts with them. */
const FIXTURE_NAV = [
  {
    items: [KIT_NAV.home, KIT_NAV.chat, KIT_NAV.agents, KIT_NAV.knowledge, KIT_NAV.search],
  },
  { label: 'Organisation', items: [KIT_NAV.settings, KIT_NAV.activity] },
  { label: 'Platform', items: [KIT_NAV.admin] },
]

/**
 * The kit's contracts over no unit. Typed as the app's slice, which it is not: the compiler refuses
 * contracts built from fewer units than are registered, and a kit with no app is exactly that.
 */
const KIT_ONLY_CONTRACTS = buildKitContracts([]) as unknown as UiContracts

export function testKitUi<
  const U extends readonly KitUiUnit[] = readonly [],
  const A extends AppQueryKeys = Record<never, never>,
>(overrides: Partial<KitUiInput<U, A>> = {}): KitUi<U, MergedQueryKeys<A, U>> {
  return createKitUi<U, A>({
    units: [] as unknown as U,
    nav: FIXTURE_NAV,
    quickLinks: [],
    settings: { guard: SETTINGS_GUARD, tabs: [] },
    contracts: KIT_ONLY_CONTRACTS,
    ...overrides,
  })
}
