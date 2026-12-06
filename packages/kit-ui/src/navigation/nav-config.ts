/**
 * The side nav as data: the item and group shapes, how a unit's groups are spliced into the app's
 * nav (`composeNav`), how a reader's guard filters it (`filterNavConfig`) and which item is active
 * (`activeNavTarget`). Pure, so each is unit-tested rather than reasoned about; `SideNav` renders
 * the result and re-exports the three shapes an app's pages name; the SDK's plugin entries
 * re-export the rest. The app's own nav is `ui/nav.ts`, built from the
 * kit's items (`KIT_NAV`, `./kit-nav`); the assembly (`./kit-ui`) composes it on every read.
 */
import type { ComponentType } from 'react'
import type { NavGuard } from '../hooks/useNavGuard'

/** A nav group, placed relative to a named core group ("Organisation" by default). */
export interface PluginNavGroup extends NavGroup {
  /** Insert before the core group with this label; appended when the label is not found. */
  before?: string
}

/**
 * How a count stands out: `warning` for "something is waiting on you" (a parked agent, a review),
 * `accent` for "this count is the point of the page" (open items in the app's own queue). Omitted:
 * a quiet count. Drawn with the theme's state and primary colours only.
 */
export type NavBadgeTone = 'warning' | 'accent'

export interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  /** Hidden unless `useNavGuard()` allows it. Same mechanism as `RequireGuard` on the route. */
  guard?: NavGuard
  /** Optional count after the label */
  badge?: number
  /**
   * A live count resolved by `useNavBadges()`: one of the kit's keys (`agentsAwaiting`,
   * `knowledgeReview`), or a key a unit or the app declares a source for (`navBadges`, keyed
   * `<unit id>:<name>` for a unit). Declared here rather than fetched here so the nav stays plain
   * data and `filterNavConfig` stays a pure function. A key with no source renders nothing.
   */
  badgeKey?: string
  badgeTone?: NavBadgeTone
  /**
   * More paths this item stands for (`['/shipments', '/returns']` on an "Orders" item): it is
   * active on each, and their descendants, as on its own `to`.
   */
  activeOn?: readonly string[]
  /**
   * Paths under `to` (or under an `activeOn` path) where this item is NOT active, because a
   * sibling item owns them. A sibling listed with a deeper path already wins on its own; this is
   * for the page that sits under this item's path but is reached from somewhere else.
   */
  notActiveOn?: readonly string[]
}

/** A group's primary action: a button above its items. A link, or a named event for the app. */
export type NavGroupAction = {
  label: string
  icon: ComponentType<{ className?: string }>
  /** Hidden unless it passes, like an item. The group's own items still decide if it shows. */
  guard?: NavGuard
} & (
  | { to: string; event?: never }
  | {
      /**
       * Dispatched as `new CustomEvent(event)` on `window` when pressed, after the mobile drawer
       * closes: the app or the unit listens for it (opens a launcher, a dialog). A unit's event
       * carries its id, `<unit id>:<name>`.
       */
      event: string
      to?: never
    }
)

/**
 * A live count a unit or the app puts on a nav item of its own (`UiPlugin.navBadges`,
 * `createKitUi({ navBadges })`), keyed by the `badgeKey` the item names. The kit fetches `path`
 * with its API client under `queryKey`; the unit's `entity.changed` nudge for the key's root
 * refreshes it. Zero shows nothing.
 */
export interface NavBadgeSource {
  /** The cache key; a unit's root is its own (`<unit id>:…`), the entity its server nudges. */
  queryKey: readonly [string, ...unknown[]]
  /** The GET the kit's API client makes — ask for one row (`?status=open&pageSize=1`). */
  path: string
  /**
   * The count in the answer. Default: `pagination.total`, the kit's paginated envelope; an
   * answer without it is reported on the console (the badge shows nothing). A route answering
   * `{ count }` names its reader here, parsing the route's own contract.
   */
  count?: (body: unknown) => number | undefined
  /** Not fetched unless it passes; the item's own guard should be the same const. */
  guard?: NavGuard
}

/** One row a group's `rows` source produced. */
export interface NavRow {
  to: string
  label: string
}

/**
 * Rows that come from data: one nav item per record, read from a unit's (or the app's) list
 * endpoint, rendered above the group's static items with the source's icon. The kit fetches
 * `path` with its API client under `queryKey`, never on a timer: a unit's `entity.changed` nudge
 * for the key's root refreshes it.
 */
export interface NavRowsSource {
  /** The cache key; a unit's root is its own (`<unit id>:…`), so its nudge refreshes the rows. */
  queryKey: readonly [string, ...unknown[]]
  /** The GET the kit's API client makes (`/api/<id>/projects?pageSize=6`). */
  path: string
  /** The records in the answer, as rows, in the order to show them. */
  select: (body: unknown) => readonly NavRow[]
  icon: ComponentType<{ className?: string }>
  /** Hidden (and not fetched) unless it passes; the group shows while it passes, even with no items. */
  guard?: NavGuard
  /** At most this many rows (default 5); past it the `more` link shows. */
  max?: number
  /** A muted line when there are no rows ("No projects yet"). */
  empty?: string
  /** Where "all of them" lives, shown when the rows were cut at `max`. */
  more?: { to: string; label: string }
}

export interface NavGroup {
  label?: string
  /**
   * A section heading over this group and the unlabelled groups after it, until the next group
   * that names a section or carries a `label` (which is its own heading).
   */
  section?: string
  /** A primary action button above the group's items (`New project`). */
  action?: NavGroupAction
  /** Items from data, above `items`. */
  rows?: NavRowsSource
  items: NavItem[]
}

export type NavConfig = (NavItem | NavGroup)[]

export function isNavGroup(item: NavItem | NavGroup): item is NavGroup {
  return 'items' in item
}

/** A group with nothing but items: the only kind an unlabelled neighbour may join. */
function isPlainGroup(group: NavGroup): boolean {
  return !group.label && !group.section && !group.action && !group.rows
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
    const { before, ...entry } = group
    const anchor = before ?? DEFAULT_NAV_ANCHOR
    const found = out.findIndex(item => isNavGroup(item) && item.label === anchor)
    const at = found === -1 ? out.length : found
    const previous = out[at - 1]
    if (isPlainGroup(entry) && previous && isNavGroup(previous) && isPlainGroup(previous)) {
      out[at - 1] = { ...previous, items: [...previous.items, ...entry.items] }
    } else {
      out.splice(at, 0, entry)
    }
  }
  return out
}

/**
 * Apply `canAccess` to every item, a group's action and its rows source, and drop groups that end
 * up with neither items nor rows. A group's action never keeps a group on its own: with every
 * item hidden, the action goes with it. A section heading whose group is hidden moves to the next
 * unlabelled group of its run still standing, so hiding a group never hides the heading over the
 * rest; it never lands on a labelled group, which has its own heading. Pure — unit-testable.
 */
export function filterNavConfig(
  config: NavConfig,
  canAccess: (guard: NavGuard | undefined) => boolean
): NavConfig {
  const out: NavConfig = []
  let pendingSection: string | undefined
  for (const node of config) {
    if (!isNavGroup(node)) {
      pendingSection = undefined
      if (canAccess(node.guard)) out.push(node)
      continue
    }
    if (node.section !== undefined) pendingSection = node.section
    else if (node.label !== undefined) pendingSection = undefined
    const items = node.items.filter(i => canAccess(i.guard))
    const rows = node.rows && canAccess(node.rows.guard) ? node.rows : undefined
    if (items.length === 0 && !rows) continue
    const { section: _section, action, rows: _rows, ...rest } = node
    out.push({
      ...rest,
      ...(pendingSection !== undefined && { section: pendingSection }),
      ...(action && canAccess(action.guard) && { action }),
      ...(rows && { rows }),
      items,
    })
    pendingSection = undefined
  }
  return out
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

/** A nav target with the extra paths it is active on, or not (`NavItem`'s three fields). */
export type NavTarget = string | Pick<NavItem, 'to' | 'activeOn' | 'notActiveOn'>

/**
 * The ONE target the side nav marks active for a location: of the targets that cover it, the one
 * with the most path segments, then the most query parameters, first in the list on a tie. So with
 * `/acme` and `/acme/stock` both listed only Stock lights on `/acme/stock/42`, while a lone
 * `/agents` still lights on `/agents/123`. A target with a query (`/settings?tab=ai`) covers a
 * location only when every one of its parameters is present with the same value. A target's
 * `activeOn` paths cover as its `to` does (the matching path's depth counts), and a path in its
 * `notActiveOn` uncovers it. Answers the target's `to`.
 */
export function activeNavTarget(
  location: { pathname: string; search?: string },
  targets: readonly NavTarget[]
): string | undefined {
  const current = new URLSearchParams(location.search ?? '')
  let best: { to: string; segments: number; params: number } | undefined
  for (const target of targets) {
    const {
      to,
      activeOn = [],
      notActiveOn = [],
    } = typeof target === 'string' ? { to: target } : target
    if (notActiveOn.some(path => isPathActive(location.pathname, path))) continue
    const covering = [to, ...activeOn].filter(path => isPathActive(location.pathname, path))
    if (covering.length === 0) continue
    const query = new URLSearchParams(to.split('?')[1] ?? '')
    const wanted = covering.includes(to) ? [...query] : []
    if (!wanted.every(([key, value]) => current.getAll(key).includes(value))) continue
    const segments = Math.max(
      ...covering.map(path => navPath(path).split('/').filter(Boolean).length)
    )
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
