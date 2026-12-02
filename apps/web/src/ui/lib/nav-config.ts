/**
 * The side nav as data: the item and group shapes, how a unit's groups are spliced into the app's
 * nav (`composeNav`), how a reader's guard filters it (`filterNavConfig`) and which item is active
 * (`activeNavTarget`). Pure, so each is unit-tested rather than reasoned about; `SideNav` renders
 * the result and re-exports the three shapes an app's pages name; the SDK's plugin entries
 * re-export the rest. The app's own nav is `ui/nav.ts`, built from the
 * kit's items (`KIT_NAV`, `./kit-nav`); the assembly (`./kit-ui`) composes it on every read.
 */
import type { ComponentType } from 'react'
import type { NavBadgeKey } from '@/ui/hooks/useNavBadges'
import type { NavGuard } from '@/ui/hooks/useNavGuard'

/** A nav group, placed relative to a named core group ("Organisation" by default). */
export interface PluginNavGroup {
  label?: string
  /** Insert before the core group with this label; appended when the label is not found. */
  before?: string
  items: NavItem[]
}

export interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  /** Hidden unless `useNavGuard()` allows it. Same mechanism as `RequireGuard` on the route. */
  guard?: NavGuard
  /** Optional count after the label */
  badge?: number
  /**
   * A live count resolved by `useNavBadges()`. Declared here rather than fetched here
   * so the nav stays plain data and `filterNavConfig` stays a pure function.
   */
  badgeKey?: NavBadgeKey
  /** `warning` for "something is waiting on you"; omitted for a quiet count. */
  badgeTone?: 'warning'
}

export interface NavGroup {
  label?: string
  items: NavItem[]
}

export type NavConfig = (NavItem | NavGroup)[]

export function isNavGroup(item: NavItem | NavGroup): item is NavGroup {
  return 'items' in item
}

/** Where a plugin group lands when it names no anchor: above the core "Organisation" group. */
export const DEFAULT_NAV_ANCHOR = 'Organisation'

/**
 * Splice plugin nav groups into the core config. Pure, so it is unit-tested rather than
 * reasoned about: a group is placed BEFORE the core group whose label it names, and appended when
 * that label is not there — which is what an app that deleted the anchor group gets, rather than a
 * plugin whose pages have no way in. Several groups naming the same anchor keep their declared
 * order. An UNLABELLED group landing straight after another unlabelled group joins it rather than
 * opening a new block: a label is what earns a group its own heading and gap, so four plugins with
 * one page each read as one list, not four spaced-out islands. The core config is never mutated.
 */
export function composeNav(core: NavConfig, plugins: readonly PluginNavGroup[] = []): NavConfig {
  const out: NavConfig = [...core]
  for (const group of plugins) {
    const anchor = group.before ?? DEFAULT_NAV_ANCHOR
    const entry: NavGroup = { label: group.label, items: group.items }
    const found = out.findIndex(item => isNavGroup(item) && item.label === anchor)
    const at = found === -1 ? out.length : found
    const previous = out[at - 1]
    if (!entry.label && previous && isNavGroup(previous) && !previous.label) {
      out[at - 1] = { ...previous, items: [...previous.items, ...entry.items] }
    } else {
      out.splice(at, 0, entry)
    }
  }
  return out
}

/** Apply `canAccess` to every item and drop groups that end up empty. Pure — unit-testable. */
export function filterNavConfig(
  config: NavConfig,
  canAccess: (guard: NavGuard | undefined) => boolean
): NavConfig {
  return config
    .map(item =>
      isNavGroup(item) ? { ...item, items: item.items.filter(i => canAccess(i.guard)) } : item
    )
    .filter(item => (isNavGroup(item) ? item.items.length > 0 : canAccess(item.guard)))
}

/**
 * Whether `to` covers `pathname`: `/` matches only itself; every other path matches itself and its
 * descendants, on a segment boundary (`/acme` covers `/acme/stock`, never `/acmeX`). A query in
 * `to` is ignored here; `activeNavTarget` weighs it.
 */
export function isPathActive(pathname: string, to: string): boolean {
  const path = navPath(to)
  if (path === '/') return pathname === '/'
  return pathname === path || pathname.startsWith(`${path}/`)
}

/** The path part of a nav target, without its query and any trailing slash. */
function navPath(to: string): string {
  const path = to.split('?')[0] || '/'
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

/**
 * The ONE target the side nav marks active for a location: of the targets that cover it, the one
 * with the most path segments, then the most query parameters, first in the list on a tie. So with
 * `/acme` and `/acme/stock` both listed only Stock lights on `/acme/stock/42`, while a lone
 * `/agents` still lights on `/agents/123`. A target with a query (`/settings?tab=ai`) covers a
 * location only when every one of its parameters is present with the same value.
 */
export function activeNavTarget(
  location: { pathname: string; search?: string },
  targets: readonly string[]
): string | undefined {
  const current = new URLSearchParams(location.search ?? '')
  let best: { to: string; segments: number; params: number } | undefined
  for (const to of targets) {
    if (!isPathActive(location.pathname, to)) continue
    const query = new URLSearchParams(to.split('?')[1] ?? '')
    const wanted = [...query]
    if (!wanted.every(([key, value]) => current.getAll(key).includes(value))) continue
    const segments = navPath(to).split('/').filter(Boolean).length
    const params = wanted.length
    if (!best || segments > best.segments || (segments === best.segments && params > best.params)) {
      best = { to, segments, params }
    }
  }
  return best?.to
}

/** Every item the config renders, groups flattened, in order. */
export function navItems(config: NavConfig): NavItem[] {
  return config.flatMap(item => (isNavGroup(item) ? item.items : [item]))
}
