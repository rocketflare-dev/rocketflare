// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/pages/home-links.ts`. Do not edit: it is written from the kit's own file.
/**
 * The core quick links as data, handed to the assembly (`ui/kit.ts`, `quickLinks`):
 * `useNavigationEntries` lists them as destinations; Home no longer renders them (its body is work
 * areas, `home-sections.ts`), only a unit's `homeLinks`. A leaf module, like `settings/tabs.ts`:
 * the assembly is eager and reaches the plugin UI API (`@/plugins/api/ui`), and importing the PAGE
 * from there pulled Home's whole import graph into anything that compiles the plugin UI kit —
 * `apps/evals` included, which has no Vite client types for a component reading `import.meta.env`.
 */
import {
  BellIcon,
  ClockIcon,
  Cog6ToothIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline'
import type { QuickLink } from '@rocketflare/kit-ui/components/plugins/plugin-slots'
import { orgWords } from '@rocketflare/kit-ui/display/words'
import { ACTIVITY_GUARD, ADMIN_GUARD, SETTINGS_GUARD } from '@rocketflare/kit-ui/navigation/kit-nav'
import { BRAND } from '../../brand'

/** The app's word for an organisation (`words` in `src/brand.ts`). */
const WORDS = orgWords(BRAND.words)

export type { QuickLink } from '@rocketflare/kit-ui/components/plugins/plugin-slots'

export const CORE_QUICK_LINKS: QuickLink[] = [
  {
    to: '/profile',
    label: 'Your account',
    description: 'Name, avatar, sign-in methods',
    icon: UserCircleIcon,
  },
  {
    to: '/notifications',
    label: 'Notifications',
    description: 'Everything addressed to you',
    icon: BellIcon,
  },
  {
    to: '/settings',
    label: 'Settings',
    description: `People, API keys, ${WORDS.organisation}`,
    icon: Cog6ToothIcon,
    guard: SETTINGS_GUARD,
  },
  {
    to: '/activity',
    label: 'Activity',
    description: 'The audit log',
    icon: ClockIcon,
    guard: ACTIVITY_GUARD,
  },
  {
    to: '/admin',
    label: 'Admin',
    description: `Every ${WORDS.organisation} and user`,
    icon: ShieldCheckIcon,
    guard: ADMIN_GUARD,
  },
]
