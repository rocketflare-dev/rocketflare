/**
 * The side nav as data: the item and group shapes, how a unit's groups are spliced into the app's
 * nav (`composeNav`), how a reader's guard filters it (`filterNavConfig`), which item is active
 * (`activeNavTarget`); the drilled level a location opens and the walks over children are
 * kit-ui's own (`./nav-tree`, private). Pure, so each is unit-tested rather than reasoned about; `SideNav` renders the result and re-exports the
 * three shapes an app's pages name; the SDK's plugin entries re-export the rest. The app's own
 * nav is `ui/nav.ts`, built from the kit's items (`KIT_NAV`, `./kit-nav`); the assembly
 * (`./kit-ui`) composes it on every read.
 */
import type { ComponentType } from 'react'
import type { NavGuard } from '../hooks/useNavGuard'
import type { KitNavId } from './kit-nav'
import { KIT_NAV } from './kit-nav'
import { bestCandidate, type Candidate, isDrillItem, pathCovers } from './nav-tree'

/**
 * A nav group, placed after a core item (`after`) or before a named core group (`before`,
 * "Organisation" by default).
 */
export interface PluginNavGroup extends NavGroup {
  /** Insert before the core group with this label; appended when the label is not found. */
  before?: string
  /**
   * Insert right after this kit item (`'home'` puts a domain between Home and Chat, inside the
   * unlabelled top group that has no label for `before` to name). The item is found by its path,
   * so an app's relabelled item anchors too. An unlabelled group's items join the item's group
   * there; any other group splits it, the items after the anchor continuing below. Takes
   * precedence over `before`, which applies when the app's nav does not hold the item.
   */
  after?: KitNavId
}

/**
 * How a count stands out: `warning` for "something is waiting on you" (a parked agent, a review),
 * `accent` for "this count is the point of the page" (open items in the app's own queue). Omitted:
 * a quiet count. Drawn with the theme's state and primary colours only.
 */
export type NavBadgeTone = 'warning' | 'accent'

/** What every nav item carries, whatever its children. */
interface NavItemFields {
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
   * data and `filterNavConfig` stays a pure function. A key with no source renders nothing. It
   * stays on the item that declares it: a parent never sums its children's.
   */
  badgeKey?: string
  badgeTone?: NavBadgeTone
  /**
   * A word after a quiet count (`2 running`, `3 open`), shown with it and spoken by a screen
   * reader in place of `items`. A `warning` count keeps its own words.
   */
  badgeLabel?: string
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

/** An item without children: a link. */
export interface NavLinkItem extends NavItemFields {
  to: string
  display?: never
  children?: never
}

/**
 * An item with a few sibling pages under it, rendered indented below it and expanded or
 * collapsed in place by its chevron: open while the active page is among them, otherwise as the
 * reader last left it this session. Without `to` the item only toggles; with one it is a page of
 * its own, inside its subtree. Collapsed, it shows as active while a child is.
 */
export interface NavNestedItem extends NavItemFields {
  to?: string
  display?: 'nested'
  children: NavLinkItem[]
}

/**
 * An area with a nav of its own: choosing it swaps the whole panel for `children`, under a back
 * control and the item's label as the title. The location decides the level shown
 * (`./nav-tree`), so each of its pages must sit inside its subtree. Without `to` it opens its
 * first child's page; a level with no static page is shown, not opened.
 */
export interface NavDrillItem extends NavItemFields {
  to?: string
  display: 'drill'
  children: NavConfig
}

export type NavItem = NavLinkItem | NavNestedItem | NavDrillItem

/**
 * A group's action (`New project`): drawn first in the group as a quiet row like its items, with
 * its icon, never a filled button. A link, or a named event for the app.
 */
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
  /** The record's id: required when the source drills, and what `:id` in its template becomes. */
  id?: string
}

/**
 * The panel each row of a source drills into (`NavRowsSource.drill`), as a template: `:id` in its
 * items' `to`, `activeOn` and `notActiveOn`, an action's `to`, and a rows source's `path`,
 * `queryKey` and `more.to` becomes the row's id, except inside a deeper
 * `rows.drill`, which its own rows fill. The location decides the level, matching `:id` against
 * one path segment, so the template's targets must cover the row's pages, its `to` included
 * (`/projects/:id`). Titled with the row's label once the rows have loaded, else with the
 * source's `more.label`; nothing is fetched for the title.
 */
export interface NavRowsDrill {
  children: NavConfig
}

interface NavRowsFields {
  /** The cache key; a unit's root is its own (`<unit id>:…`), so its nudge refreshes the rows. */
  queryKey: readonly [string, ...unknown[]]
  /** The GET the kit's API client makes (`/api/<id>/projects?pageSize=6`). */
  path: string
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

/**
 * Rows that come from data: one nav item per record, read from a unit's (or the app's) list
 * endpoint, rendered above the group's static items with the source's icon. The kit fetches
 * `path` with its API client under `queryKey`, never on a timer: a unit's `entity.changed` nudge
 * for the key's root refreshes it. With `drill`, each row opens a panel of its own.
 */
export type NavRowsSource = NavRowsFields &
  (
    | {
        /** The records in the answer, as rows, in the order to show them. */
        select: (body: unknown) => readonly NavRow[]
        drill?: never
      }
    | {
        /** The records in the answer, as rows carrying their ids, in the order to show them. */
        select: (body: unknown) => readonly (NavRow & { id: string })[]
        drill: NavRowsDrill
      }
  )

export interface NavGroup {
  label?: string
  /**
   * A section heading over this group and the unlabelled groups after it, until the next group
   * that names a section or carries a `label` (which is its own heading).
   */
  section?: string
  /** An action drawn first in the group, as a row like its items (`New project`). */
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

/**
 * Where a plugin group lands when it names no anchor: above the core "Organisation" group (the
 * app's word for it, `composeNav`'s `defaultAnchor`, when the brand declares one).
 */
export const DEFAULT_NAV_ANCHOR = 'Organisation'

/**
 * Splice plugin nav groups into the core config. Pure, so it is unit-tested rather than
 * reasoned about: a group is placed BEFORE the core group whose label it names, and appended when
 * that label is not there — which is what an app that deleted the anchor group gets, rather than a
 * plugin whose pages have no way in. Several groups naming the same anchor keep their declared
 * order. An UNLABELLED group landing straight after another unlabelled group joins it rather than
 * opening a new block: a label is what earns a group its own heading and gap, so four plugins with
 * one page each read as one list, not four spaced-out islands. The core config is never mutated,
 * and a unit's items keep their children: a unit adds groups, never children to another's item.
 */
export function composeNav(
  core: NavConfig,
  plugins: readonly PluginNavGroup[] = [],
  defaultAnchor: string = DEFAULT_NAV_ANCHOR
): NavConfig {
  const out: NavConfig = [...core]
  /** Per `after` anchor, the last thing placed after it: the next group naming it goes after that. */
  const placed = new Map<string, NavItem | NavGroup>()
  for (const group of plugins) {
    const { before, after, ...entry } = group
    if (after !== undefined) {
      const last = placeAfter(out, placed.get(after) ?? KIT_NAV[after], entry)
      if (last) {
        placed.set(after, last)
        continue
      }
    }
    const anchor = before ?? defaultAnchor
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

/** Where `target` stands: a top-level node (`item` undefined) or an item of a top-level group. */
function locate(
  config: NavConfig,
  target: NavItem | NavGroup | undefined
): { node: number; item?: number } | undefined {
  if (!target) return undefined
  // A kit item is matched by its path (an app may have spread and relabelled it); what this
  // function placed itself, by identity.
  const to = 'to' in target ? target.to : undefined
  const same = (n: NavItem | NavGroup) =>
    n === target || (to !== undefined && 'to' in n && n.to === to)
  for (const [node, entry] of config.entries()) {
    if (same(entry)) return { node }
    if (isNavGroup(entry)) {
      const item = entry.items.findIndex(same)
      if (item !== -1) return { node, item }
    }
  }
  return undefined
}

/**
 * Put `entry` right after `target` (`composeNav`'s `after`): an unlabelled plain group's items
 * join the target's group after it; any other group follows the target's group, splitting it when
 * items come after the target. Answers what to place the next group after, or `undefined` when the
 * nav does not hold the target.
 */
function placeAfter(
  out: NavConfig,
  target: NavItem | NavGroup | undefined,
  entry: NavGroup
): NavItem | NavGroup | undefined {
  const at = locate(out, target)
  if (!at) return undefined
  const host = out[at.node]
  if (at.item === undefined || !host || !isNavGroup(host)) {
    out.splice(at.node + 1, 0, entry)
    return entry
  }
  if (isPlainGroup(entry) && isPlainGroup(host)) {
    const items = [...host.items]
    items.splice(at.item + 1, 0, ...entry.items)
    out[at.node] = { ...host, items }
    return entry.items.at(-1) ?? target
  }
  const head = { ...host, items: host.items.slice(0, at.item + 1) }
  const rest = host.items.slice(at.item + 1)
  out.splice(at.node, 1, head, entry, ...(rest.length > 0 ? [{ items: rest }] : []))
  return entry
}

type CanAccess = (guard: NavGuard | undefined) => boolean

/**
 * Apply `canAccess` to every item, a group's action and its rows source, and drop groups that end
 * up with neither items nor rows. A group's action never keeps a group on its own: with every
 * item hidden, the action goes with it. A section heading whose group is hidden moves to the next
 * unlabelled group of its run still standing, so hiding a group never hides the heading over the
 * rest; it never lands on a labelled group, which has its own heading. Children and drill
 * templates are filtered the same way: a parent whose children all go and which has no `to` goes
 * with them, one with a `to` stays as a plain link, and a rows source whose template empties
 * stops drilling. An item with nothing filtered away is kept as it was (the same object).
 * Pure — unit-testable.
 */
export function filterNavConfig(config: NavConfig, canAccess: CanAccess): NavConfig {
  const out: NavConfig = []
  let pendingSection: string | undefined
  for (const node of config) {
    if (!isNavGroup(node)) {
      pendingSection = undefined
      const kept = filterNavItem(node, canAccess)
      if (kept) out.push(kept)
      continue
    }
    if (node.section !== undefined) pendingSection = node.section
    else if (node.label !== undefined) pendingSection = undefined
    const items = node.items.flatMap(i => filterNavItem(i, canAccess) ?? [])
    const rows =
      node.rows && canAccess(node.rows.guard) ? filterRows(node.rows, canAccess) : undefined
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

function filterNavItem(item: NavItem, canAccess: CanAccess): NavItem | undefined {
  if (!canAccess(item.guard)) return undefined
  if (item.children === undefined) return item
  if (isDrillItem(item)) {
    const children = filterNavConfig(item.children, canAccess)
    if (children.length > 0) return { ...item, children }
  } else {
    const children = item.children.filter(child => canAccess(child.guard))
    if (children.length === item.children.length) return item
    if (children.length > 0) return { ...item, children }
  }
  if (item.to === undefined) return undefined
  const { children: _children, display: _display, ...link } = item
  return { ...link, to: item.to }
}

function filterRows(rows: NavRowsSource, canAccess: CanAccess): NavRowsSource {
  if (!rows.drill) return rows
  const children = filterNavConfig(rows.drill.children, canAccess)
  if (children.length > 0) return { ...rows, drill: { children } }
  const { drill: _drill, ...plain } = rows
  return plain
}

/**
 * Whether `to` covers `pathname`: `/` matches only itself; every other path matches itself and its
 * descendants, on a segment boundary (`/acme` covers `/acme/stock`, never `/acmeX`). A query in
 * `to` is ignored here; `activeNavTarget` weighs it.
 */
export function isPathActive(pathname: string, to: string): boolean {
  return pathCovers(pathname, to)
}

/**
 * A nav target with the extra paths it is active on, or not (`NavItem`'s three fields), and its
 * children, which are targets too: any `NavItem` is one.
 */
export type NavTarget =
  | string
  | (Pick<NavItemFields, 'activeOn' | 'notActiveOn'> & {
      to?: string
      children?: readonly (NavItem | NavGroup)[]
    })

/** Every target in a list, each one's children after it; a target with no `to` adds none. */
function flattenTargets(targets: readonly (NavTarget | NavGroup)[]): Candidate<undefined>[] {
  return targets.flatMap((target): Candidate<undefined>[] => {
    if (typeof target === 'string') return [{ to: target, tag: undefined }]
    if ('items' in target) return flattenTargets(target.items)
    const { to, activeOn, notActiveOn, children = [] } = target
    const own = to === undefined ? [] : [{ to, activeOn, notActiveOn, tag: undefined }]
    return [...own, ...flattenTargets(children)]
  })
}

/**
 * The ONE target the side nav marks active for a location: of the targets that cover it, the one
 * with the most path segments, then the most query parameters, first in the list on a tie. So with
 * `/acme` and `/acme/stock` both listed only Stock lights on `/acme/stock/42`, while a lone
 * `/agents` still lights on `/agents/123`. A target with a query (`/settings?tab=ai`) covers a
 * location only when every one of its parameters is present with the same value. A target's
 * `activeOn` paths cover as its `to` does (the matching path's depth counts), and a path in its
 * `notActiveOn` uncovers it. A target's children (nested, or a drill panel's items; not data
 * rows, which the caller lists) are targets too, after it. Answers the target's `to`.
 */
export function activeNavTarget(
  location: { pathname: string; search?: string },
  targets: readonly NavTarget[]
): string | undefined {
  return bestCandidate(location, flattenTargets(targets))?.to
}

/** Every item the config renders at its top level, groups flattened, in order. */
export function navItems(config: NavConfig): NavItem[] {
  return config.flatMap(item => (isNavGroup(item) ? item.items : [item]))
}
