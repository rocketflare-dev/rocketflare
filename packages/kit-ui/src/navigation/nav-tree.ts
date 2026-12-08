/**
 * The side nav's tree helpers, private to kit-ui (in no `exports`): the drill levels a location opens (`drillPathFor`),
 * a drilling row's filled template, and the walks over children and templates that `SideNav`,
 * `useNavBadges`, `useNavigationEntries` and `createKitUi` make. Pure, unit-tested. The shapes
 * and the public functions are `./nav-config`; an app or a unit names those, never these.
 */
import type { NavGuard } from '../hooks/useNavGuard'
import type {
  NavConfig,
  NavDrillItem,
  NavGroup,
  NavItem,
  NavLinkItem,
  NavNestedItem,
  NavRowsDrill,
  NavRowsSource,
} from './nav-config'

function isGroup(node: NavItem | NavGroup): node is NavGroup {
  return 'items' in node
}

export function isDrillItem(item: NavItem): item is NavDrillItem {
  return item.display === 'drill'
}

export function isNestedItem(item: NavItem): item is NavNestedItem {
  return item.display !== 'drill' && item.children !== undefined
}

/** A rows source whose rows drill. */
export type NavDrillRowsSource = NavRowsSource & { drill: NavRowsDrill }

/** The path part of a nav target, without its query and any trailing slash. */
export function navPath(to: string): string {
  const path = to.split('?')[0] || '/'
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

/** Whether `to` covers `pathname` (`isPathActive`'s rule). */
export function pathCovers(pathname: string, to: string): boolean {
  const path = navPath(to)
  if (path === '/') return pathname === '/'
  return pathname === path || pathname.startsWith(`${path}/`)
}

/** One target's own paths, and what it stands for. */
export interface Candidate<T> {
  to: string
  activeOn?: readonly string[]
  notActiveOn?: readonly string[]
  tag: T
}

export type NavLocation = { pathname: string; search?: string }

/** The candidate `activeNavTarget`'s rule picks for a location; the first on a tie. */
export function bestCandidate<T>(
  location: NavLocation,
  candidates: readonly Candidate<T>[]
): Candidate<T> | undefined {
  const current = new URLSearchParams(location.search ?? '')
  let best: { candidate: Candidate<T>; segments: number; params: number } | undefined
  for (const candidate of candidates) {
    const { to, activeOn = [], notActiveOn = [] } = candidate
    if (notActiveOn.some(path => pathCovers(location.pathname, path))) continue
    const covering = [to, ...activeOn].filter(path => pathCovers(location.pathname, path))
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
    if (!isGroup(node)) {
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
    if (!isGroup(node)) {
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
    const items = isGroup(node) ? node.items : [node]
    const source = isGroup(node) ? node.rows : undefined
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
    for (const item of isGroup(node) ? node.items : [node]) {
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
    if (isGroup(node)) {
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
    if (isGroup(node)) {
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
  if (isGroup(node)) {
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
