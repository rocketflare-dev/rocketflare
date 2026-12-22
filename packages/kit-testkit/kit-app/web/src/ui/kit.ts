// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/kit.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's UI assembly, handed to the kit's UI — the UI twin of `src/kit.ts`. `App.tsx` mounts it
 * (`<KitUiProvider value={kitUi}>`) and reads its units for the route table and the header slots;
 * the side nav, the navigation list and the extension hooks read it through `useKitUi()`, and a
 * page outside React (the agent forms) imports it.
 *
 * App-owned: it names the app's units (`units/ui.ts`: the installed plugins, then the app's
 * domains), its nav (`./nav`), its core quick links and settings tabs, its brand (`./brand`: the
 * name, the mark, the sign-in panel's drawing, the dev accounts' domain), its themes (`./themes`)
 * and its contracts (the
 * closed agent, flag and realtime sets, read through `useContracts()`). Eager, in the main bundle:
 * it must import no page — the two `pages/` modules here are data.
 */

import { LinkIcon } from '@heroicons/react/24/outline'
import { OutstandingConnectionsBadge } from '@rocketflare/kit-ui/components/integrations/OutstandingConnectionsBadge'
import { createKitUi } from '@rocketflare/kit-ui/kit-ui'
import { contracts } from '../../../shared/contracts'
import { uiUnits } from '../units/ui'
import { brand } from './brand'
import { NAV } from './nav'
import { CORE_QUICK_LINKS } from './pages/home-links'
import { MY_CONNECTIONS_GUARD, MY_CONNECTIONS_PATH } from './pages/integrations-guards'
import { CORE_SETTINGS_TABS, SETTINGS_PAGE_GUARD } from './pages/settings/tabs'
import { themes } from './themes'

export const kitUi = createKitUi({
  units: uiUnits,
  nav: NAV,
  quickLinks: CORE_QUICK_LINKS,
  userMenu: [
    {
      to: MY_CONNECTIONS_PATH,
      label: 'My connections',
      icon: LinkIcon,
      guard: MY_CONNECTIONS_GUARD,
      badge: OutstandingConnectionsBadge,
    },
  ],
  settings: { guard: SETTINGS_PAGE_GUARD, tabs: CORE_SETTINGS_TABS },
  brand,
  contracts,
  themes,
})
