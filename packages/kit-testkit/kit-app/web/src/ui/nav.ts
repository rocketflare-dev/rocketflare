// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/nav.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's side nav: the kit's items by id (`KIT_NAV`), grouped and ordered here, with the app's
 * own items beside them. Every unit's nav groups are spliced in by the assembly (`ui/kit.ts`): an
 * unlabelled group joins the unlabelled group above its anchor, a labelled one lands before the
 * group it names (the app's word for an organisation by default), and a group naming a kit item (`after: 'home'`)
 * lands right after that item, wherever this file puts it.
 *
 * The app's to edit: reorder, regroup, drop an item, or relabel one by spreading it
 * (`{ ...KIT_NAV.chat, label: 'Ask' }`). An item keeps its page's guard (`KIT_NAV` carries it, and
 * `App.tsx` guards the page with the same const), so a moved item still opens exactly where its
 * page does. Profile and Notifications live in the header's `UserMenu`.
 */
import type { NavConfig } from '@rocketflare/kit-ui/components/shell/SideNav'
import { orgWords } from '@rocketflare/kit-ui/display/words'
import { KIT_NAV } from '@rocketflare/kit-ui/navigation/kit-nav'
import { BRAND } from '../brand'

export const NAV: NavConfig = [
  {
    // Search is the box in the top bar (`App.tsx`). Agents is a section of Settings (`pages/settings/tabs.ts`).
    items: [KIT_NAV.home, KIT_NAV.chat, KIT_NAV.knowledge],
  },
  // The app's word for an organisation (`words` in `src/brand.ts`): a unit's group lands above it.
  {
    label: orgWords(BRAND.words).Organisation,
    items: [
      // Agents is inside: its pages light this item, which counts the questions waiting on this person.
      {
        ...KIT_NAV.settings,
        activeOn: ['/agents'],
        badgeKey: 'agentsAwaiting',
        badgeTone: 'warning',
      },
      KIT_NAV.activity,
    ],
  },
  { label: 'Platform', items: [KIT_NAV.admin] },
]
