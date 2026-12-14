// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/nav.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's side nav: the kit's items by id (`KIT_NAV`), grouped and ordered here, with the app's
 * own items beside them. Every unit's nav groups are spliced in by the assembly (`ui/kit.ts`): an
 * unlabelled group joins the unlabelled group above its anchor, a labelled one lands before the
 * group it names ("Organisation" by default), and a group naming a kit item (`after: 'home'`)
 * lands right after that item, wherever this file puts it.
 *
 * The app's to edit: reorder, regroup, drop an item, or relabel one by spreading it
 * (`{ ...KIT_NAV.chat, label: 'Ask' }`). An item keeps its page's guard (`KIT_NAV` carries it, and
 * `App.tsx` guards the page with the same const), so a moved item still opens exactly where its
 * page does. Profile and Notifications live in the header's `UserMenu`.
 */
import type { NavConfig } from '@rocketflare/kit-ui/components/shell/SideNav'
import { KIT_NAV } from '@rocketflare/kit-ui/navigation/kit-nav'

export const NAV: NavConfig = [
  {
    items: [KIT_NAV.home, KIT_NAV.chat, KIT_NAV.agents, KIT_NAV.knowledge, KIT_NAV.search],
  },
  { label: 'Organisation', items: [KIT_NAV.settings, KIT_NAV.activity] },
  { label: 'Platform', items: [KIT_NAV.admin] },
]
