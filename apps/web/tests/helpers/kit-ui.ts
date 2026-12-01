/**
 * `testKitUi(overrides)`: a UI assembly with no app — no units, the kit's nav items in a fixture
 * nav, no quick links or core settings tabs, the neutral brand. The UI twin of building a context
 * with no app's units: a kit block (`SideNav`, a palette over the navigation list) is tested on its
 * own, and a plugin tests its own block against a plain kit, with
 * `renderWithProviders(ui, { kitUi: testKitUi({ units: [myUnit] }) })`.
 */

import { KIT_NAV, SETTINGS_GUARD } from '@/ui/lib/kit-nav'
import { createKitUi, type KitUi, type KitUiInput, type KitUiUnit } from '@/ui/lib/kit-ui'

/** The kit's items, grouped as a new app starts with them. */
const FIXTURE_NAV = [
  {
    items: [KIT_NAV.home, KIT_NAV.chat, KIT_NAV.agents, KIT_NAV.knowledge, KIT_NAV.search],
  },
  { label: 'Organisation', items: [KIT_NAV.settings, KIT_NAV.activity] },
  { label: 'Platform', items: [KIT_NAV.admin] },
]

export function testKitUi<const U extends readonly KitUiUnit[] = readonly []>(
  overrides: Partial<KitUiInput<U>> = {}
): KitUi<U> {
  return createKitUi({
    units: [] as unknown as U,
    nav: FIXTURE_NAV,
    quickLinks: [],
    settings: { guard: SETTINGS_GUARD, tabs: [] },
    ...overrides,
  })
}
