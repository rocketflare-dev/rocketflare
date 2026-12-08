/**
 * The side nav as data: the item and group shapes, how a unit's groups are spliced into the app's
 * nav (`composeNav`), how a reader's guard filters it (`filterNavConfig`), which item is active
 * (`activeNavTarget`) and which drilled level the location opens (`drillPathFor`). Pure, so each
 * is unit-tested rather than reasoned about; `SideNav` renders the result and re-exports the
 * three shapes an app's pages name; the SDK's plugin entries re-export the rest. The app's own
 * nav is `ui/nav.ts`, built from the kit's items (`KIT_NAV`, `./kit-nav`); the assembly
 * (`./kit-ui`) composes it on every read.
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
 * (`drillPathFor`), so each of its pages must sit inside its subtree. Without `to` it opens its
 * first child's page (`firstNavTarget`); a level with no static page is shown, not opened.
 */
export interface NavDrillItem extends NavItemFields {
  to?: string
  display: 'drill'
  children: NavConfig
}

export type NavItem = NavLinkItem | NavNestedItem | NavDrillItem

export function isDrillItem(item: NavItem): item is NavDrillItem {
  return item.display === 'drill'
}

export function isNestedItem(item: NavItem): item is NavNestedItem {
  return item.display !== 'drill' && item.children !== undefined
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
  /** The record's id: required when the source drills, and what `:id` in its template becomes. */
  id?: string
}

/**
 * The panel each row of a source drills into (`NavRowsSource.drill`), as a template: `:id` in its
 * items' `to`, `activeOn` and `notActiveOn`, an action's `to`, and a rows source's `path`,
 * `queryKey` and `more.to` becomes the row's id (`fillNavTemplate`), except inside a deeper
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

/** A rows source whose rows drill. */
export type NavDrillRowsSource = NavRowsSource & { drill: NavRowsDrill }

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
 * one page each read as one list, not four spaced-out islands. The core config is never mutated,
 * and a unit's items keep their children: a unit adds groups, never children to another's item.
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
 * A nav target with the extra paths it is active on, or not (`NavItem`'s three fields), and its
 * children, which are targets too: any `NavItem` is one.
 */
export type NavTarget =
  | string
  | (Pick<NavItemFields, 'activeOn' | 'notActiveOn'> & {
      to?: string
      children?: readonly (NavItem | NavGroup)[]
    })

/** One target's own paths, and what it stands for. */
interface Candidate<T> {
  to: string
  activeOn?: readonly string[]
  notActiveOn?: readonly string[]
  tag: T
}

type NavLocation = { pathname: string; search?: string }

/** The candidate `activeNavTarget`'s rule picks for a location; the first on a tie. */
function bestCandidate<T>(
  location: NavLocation,
  candidates: readonly Candidate<T>[]
): Candidate<T> | undefined {
  const current = new URLSearchParams(location.search ?? '')
  let best: { candidate: Candidate<T>; segments: number; params: number } | undefined
  for (const candidate of candidates) {
    const { to, activeOn = [], notActiveOn = [] } = candidate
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
      best = { candidate, segments, params }
    }
  }
  return best?.candidate
}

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
  location: NavLocation,
  targets: readonly NavTarget[]
): string | undefined {
  return bestCandidate(location, flattenTargets(targets))?.to
}

/** Every item the config renders at its top level, groups flattened, in order. */
export function navItems(config: NavConfig): NavItem[] {
  return config.flatMap(item => (isNavGroup(item) ? item.items : [item]))
}

/**
 * One drilled level on the way to the location: a drill item, or a row of a drilling rows source
 * with its id. `key` names it across renders (`resolveDrillPath`); `label` is its title (a row's
 * is the fallback, `more.label` or "Details", until the caller finds the row); `panel` is the
 * level it opens, a row's with `:id` filled.
 */
export type NavDrillStep = { key: string; label: string; panel: NavConfig } & (
  | { item: NavDrillItem; source?: never; id?: never }
  | { source: NavDrillRowsSource; id: string; item?: never }
)

/** The key a drill item's step carries, to compare a rendered item with a step. */
export function drillItemKey(item: NavDrillItem): string {
  return `item:${item.label}\u0000${item.to ?? ''}`
}

/** A row step key's source part: the rows source it came from, by its cache key. */
function sourceKey(source: NavRowsSource): string {
  return `row:${JSON.stringify(source.queryKey)}\u0000`
}

/** The key a drilling row's step carries, to compare a rendered row with a step. */
export function rowDrillKey(source: NavRowsSource, id: string): string {
  return `${sourceKey(source)}${id}`
}

function itemStep(item: NavDrillItem): NavDrillStep {
  return { key: drillItemKey(item), label: item.label, item, panel: item.children }
}

/** The step a drilling row opens: its template filled with the row's id. */
export function rowDrillStep(source: NavDrillRowsSource, id: string): NavDrillStep {
  return {
    key: rowDrillKey(source, id),
    label: source.more?.label ?? 'Details',
    source,
    id,
    panel: fillNavTemplate(source.drill.children, id),
  }
}

const ID_PLACEHOLDER = /:id(?![A-Za-z0-9_])/g

/**
 * A `rows.drill` template with `:id` filled from a row (see `NavRowsDrill`): paths take the id
 * URL-encoded, a query key the id as it is. A deeper `rows.drill` is left for its own rows.
 */
export function fillNavTemplate(config: NavConfig, id: string): NavConfig {
  const encoded = encodeURIComponent(id)
  const path = (value: string) => value.replace(ID_PLACEHOLDER, encoded)
  const fillLink = (node: NavLinkItem): NavLinkItem => fillPaths(node, path)
  return config.map(node => {
    if (!isNavGroup(node)) {
      if (isDrillItem(node))
        return { ...fillPaths(node, path), children: fillNavTemplate(node.children, id) }
      if (node.children) return { ...fillPaths(node, path), children: node.children.map(fillLink) }
      return fillLink(node)
    }
    const { action, rows } = node
    const queryKey = rows?.queryKey.map(part =>
      typeof part === 'string' ? part.replace(ID_PLACEHOLDER, id) : part
    ) as NavRowsSource['queryKey'] | undefined
    return {
      ...node,
      ...(action?.to !== undefined && { action: { ...action, to: path(action.to) } }),
      ...(rows &&
        queryKey && {
          rows: {
            ...rows,
            path: path(rows.path),
            queryKey,
            ...(rows.more && { more: { ...rows.more, to: path(rows.more.to) } }),
          },
        }),
      items: fillNavTemplate(node.items, id) as NavItem[],
    }
  })
}

function fillPaths<T extends NavItem>(node: T, path: (value: string) => string): T {
  return {
    ...node,
    ...(node.to !== undefined && { to: path(node.to) }),
    ...(node.activeOn && { activeOn: node.activeOn.map(path) }),
    ...(node.notActiveOn && { notActiveOn: node.notActiveOn.map(path) }),
  }
}

/** The id `pattern`'s `:id` segment takes on `pathname`, when its segments up to it match. */
function idFromPath(pattern: string, pathname: string): string | undefined {
  const want = navPath(pattern).split('/').filter(Boolean)
  const have = pathname.split('/').filter(Boolean)
  const last = want.lastIndexOf(':id')
  if (last === -1 || have.length <= last) return undefined
  let id: string | undefined
  for (let i = 0; i <= last; i++) {
    if (want[i] === ':id') {
      if (id !== undefined && id !== have[i]) return undefined
      id = have[i]
    } else if (want[i] !== have[i]) {
      return undefined
    }
  }
  if (id === undefined) return undefined
  try {
    return decodeURIComponent(id)
  } catch {
    return undefined
  }
}

/** The ids a drilling source's template could take on this location, one per pattern matched. */
function templateIds(source: NavDrillRowsSource, pathname: string): Set<string> {
  const patterns = navTree(source.drill.children, { templates: false }).flatMap(item => [
    ...(item.to === undefined ? [] : [item.to]),
    ...(item.activeOn ?? []),
  ])
  return new Set(patterns.flatMap(pattern => idFromPath(pattern, pathname) ?? []))
}

/**
 * Every target of a level, tagged with the drill path that shows it, depth first. `outside` is
 * what the drill items around the level exclude (`notActiveOn`), for every target inside them.
 */
function drillCandidates(
  config: NavConfig,
  location: NavLocation,
  path: readonly NavDrillStep[],
  outside: readonly string[] = []
): Candidate<readonly NavDrillStep[]>[] {
  const out: Candidate<readonly NavDrillStep[]>[] = []
  const own = (item: NavItem, tag: readonly NavDrillStep[], exclude: readonly string[]) => {
    if (item.to !== undefined)
      out.push({
        to: item.to,
        activeOn: item.activeOn,
        notActiveOn: [...(item.notActiveOn ?? []), ...exclude],
        tag,
      })
  }
  const visit = (item: NavItem) => {
    if (isDrillItem(item)) {
      const inside = [...path, itemStep(item)]
      const exclude = [...outside, ...(item.notActiveOn ?? [])]
      own(item, inside, outside)
      out.push(...drillCandidates(item.children, location, inside, exclude))
      return
    }
    own(item, path, outside)
    for (const child of item.children ?? []) own(child, path, outside)
  }
  for (const node of config) {
    if (!isNavGroup(node)) {
      visit(node)
      continue
    }
    const source = node.rows
    if (source?.drill) {
      for (const id of templateIds(source, location.pathname)) {
        const step = rowDrillStep(source, id)
        out.push(...drillCandidates(step.panel, location, [...path, step], outside))
      }
    }
    for (const item of node.items) visit(item)
  }
  return out
}

/**
 * The drilled levels the location opens, outermost first; none for the top level. The target
 * `activeNavTarget`'s rule picks across the whole tree (every level, each drilling rows source's
 * template filled with the id the location carries) decides it, so the deepest level wins, a
 * drill item's own `to` and `activeOn` count as inside it and its `notActiveOn` as outside it
 * (for its children's targets too), and a
 * level `filterNavConfig` hid is never answered: pass the filtered config, and a page whose level
 * is hidden lands on the nearest level still covering it.
 */
export function drillPathFor(config: NavConfig, location: NavLocation): NavDrillStep[] {
  return [...(bestCandidate(location, drillCandidates(config, location, []))?.tag ?? [])]
}

/** The step `key` names on this level: one of its drill items, or a row of a drilling source. */
function stepAt(config: NavConfig, key: string): NavDrillStep | undefined {
  for (const node of config) {
    const items = isNavGroup(node) ? node.items : [node]
    const source = isNavGroup(node) ? node.rows : undefined
    if (source?.drill && key.startsWith(sourceKey(source)))
      return rowDrillStep(source, key.slice(sourceKey(source).length))
    for (const item of items)
      if (isDrillItem(item) && drillItemKey(item) === key) return itemStep(item)
  }
  return undefined
}

/**
 * The steps `keys` name, resolved against this config: what a level the reader peeked at (the
 * back control, a drill item with no page) is on the next render. Stops at the first key no
 * longer there, so a level hidden since falls back to its nearest visible parent.
 */
export function resolveDrillPath(config: NavConfig, keys: readonly string[]): NavDrillStep[] {
  const out: NavDrillStep[] = []
  let level = config
  for (const key of keys) {
    const step = stepAt(level, key)
    if (!step) break
    out.push(step)
    level = step.panel
  }
  return out
}

/**
 * The page a parent without `to` opens: its first child's, depth first through groups, nested
 * children and drill panels; data rows are not known here. Undefined when there is none.
 */
export function firstNavTarget(config: readonly (NavItem | NavGroup)[]): string | undefined {
  for (const node of config) {
    for (const item of isNavGroup(node) ? node.items : [node]) {
      const to = item.to ?? (item.children ? firstNavTarget(item.children) : undefined)
      if (to !== undefined) return to
    }
  }
  return undefined
}

/**
 * Every item in a config, depth first: top-level items, groups' items, nested children, drill
 * panels and, unless `templates` is false, drilling rows' templates (unfilled).
 */
export function navTree(
  config: readonly (NavItem | NavGroup)[],
  { templates = true } = {}
): NavItem[] {
  return config.flatMap((node): NavItem[] => {
    if (isNavGroup(node)) {
      const template =
        templates && node.rows?.drill ? navTree(node.rows.drill.children, { templates }) : []
      return [...template, ...navTree(node.items, { templates })]
    }
    if (isDrillItem(node)) return [node, ...navTree(node.children, { templates })]
    return [node, ...(node.children ?? [])]
  })
}

/** Every rows source in a config, its drill panels' and its templates' included. */
export function navRowsSources(config: readonly (NavItem | NavGroup)[]): NavRowsSource[] {
  return config.flatMap((node): NavRowsSource[] => {
    if (isNavGroup(node)) {
      const own = node.rows ? [node.rows, ...navRowsSources(node.rows.drill?.children ?? [])] : []
      return [...own, ...navRowsSources(node.items)]
    }
    return isDrillItem(node) ? navRowsSources(node.children) : []
  })
}

/** Every badge key a config names, children and drill templates included. */
export function navBadgeKeys(config: readonly (NavItem | NavGroup)[]): Set<string> {
  return new Set(navTree(config).flatMap(item => item.badgeKey ?? []))
}

/**
 * The node with `gate` applied to every guard in it (items, children, actions, rows sources,
 * drill templates): how the assembly ANDs a unit's domain into each of its nav doors.
 */
export function mapNavGuards<T extends NavItem | NavGroup>(
  node: T,
  gate: (guard: NavGuard | undefined) => NavGuard
): T {
  const config = (children: readonly (NavItem | NavGroup)[]) =>
    children.map(child => mapNavGuards(child, gate))
  if (isNavGroup(node)) {
    const { action, rows } = node
    return {
      ...node,
      ...(action && { action: { ...action, guard: gate(action.guard) } }),
      ...(rows && {
        rows: {
          ...rows,
          guard: gate(rows.guard),
          ...(rows.drill && { drill: { children: config(rows.drill.children) } }),
        },
      }),
      items: config(node.items),
    }
  }
  const item: NavItem = node
  return {
    ...item,
    guard: gate(item.guard),
    ...(item.children && { children: config(item.children) }),
  } as T
}
