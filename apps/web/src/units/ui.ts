/**
 * Every unit's UI half — the installed plugins, then the app's own domains — as ONE list, read by
 * `App.tsx` (routes), `SideNav` (nav groups), Home (links and cards), the header slots, settings
 * tabs, `queryKeys` and the agent forms. The UI twin of `units/server.ts`; it imports UI halves
 * only, so it is safe in the main bundle exactly as the plugin UI barrel is.
 */
import { APP_DOMAIN_UIS } from '../app-ui'
import type { AnyUiPlugin, UiUnit } from '../plugins/types'
import { uiPlugins } from '../plugins/ui'
import type { NavGuard } from '../ui/hooks/useNavGuard'
import { liveList } from './live-list'

export type { UiUnit } from '../plugins/types'

const wrapped = new WeakMap<AnyUiPlugin, UiUnit>()

export function pluginUiUnit(plugin: AnyUiPlugin): UiUnit {
  let unit = wrapped.get(plugin)
  if (!unit) {
    unit = gateUnit({ ...plugin, id: plugin.shared.id, kind: 'plugin' })
    wrapped.set(plugin, unit)
  }
  return unit
}

/**
 * Every door a unit's UI offers — routes, nav items, Home links and cards, header items, settings
 * tabs — ANDs `{ domain: <id> }` into its own guard, so a unit the reader may not open here
 * (restricted to groups they are not in, or turned off: `session.domains`) shows nothing and its
 * pages do not open. One guard object per (unit, guard), so a route and the link that carries
 * the same guard still share one. `noTenant` and `public` routes are left as they are: there is
 * no organisation to ask. Cosmetic like every guard — the server refuses the same doors.
 */
function gateUnit(unit: UiUnit): UiUnit {
  const own: NavGuard = { domain: unit.id }
  const cache = new Map<NavGuard, NavGuard>()
  const gate = (guard: NavGuard | undefined): NavGuard => {
    if (!guard) return own
    let gated = cache.get(guard)
    if (!gated) {
      gated = [own, guard]
      cache.set(guard, gated)
    }
    return gated
  }
  const settingsTabs = unit.settingsTabs
  return {
    ...unit,
    ...(unit.routes && {
      routes: unit.routes.map(route =>
        route.tier === 'noTenant' || route.tier === 'public'
          ? route
          : { ...route, guard: gate(route.guard) }
      ),
    }),
    ...(unit.nav && {
      nav: unit.nav.map(group => ({
        ...group,
        items: group.items.map(item => ({ ...item, guard: gate(item.guard) })),
      })),
    }),
    ...(unit.homeLinks && {
      homeLinks: unit.homeLinks.map(link => ({ ...link, guard: gate(link.guard) })),
    }),
    ...(unit.homeCards && {
      homeCards: unit.homeCards.map(card => ({ ...card, guard: gate(card.guard) })),
    }),
    ...(unit.header && {
      header: unit.header.map(item => ({ ...item, guard: gate(item.guard) })),
    }),
    ...(settingsTabs && {
      settingsTabs: ctx => settingsTabs(ctx).map(tab => ({ ...tab, guard: gate(tab.guard) })),
    }),
  }
}

const gatedDomains = new WeakMap<UiUnit, UiUnit>()

function domainUiUnit(domain: UiUnit): UiUnit {
  let unit = gatedDomains.get(domain)
  if (!unit) {
    unit = gateUnit(domain)
    gatedDomains.set(domain, unit)
  }
  return unit
}

/** Joined on every read, like `serverUnits` (`live-list.ts` says why). */
export const uiUnits: readonly UiUnit[] = liveList(() => {
  const appDomainUis: readonly UiUnit[] = APP_DOMAIN_UIS
  return [...uiPlugins.map(pluginUiUnit), ...appDomainUis.map(domainUiUnit)]
})
