/**
 * The side nav: renders the app's nav (`useKitUi().nav`, the app's `ui/nav.ts` with every unit's
 * groups spliced in) filtered by `useNavGuard`, one item active at a time. A nested item's
 * children open in place under it; a drill item, or a drilling data row, swaps the whole panel
 * for its own level, the one the location decides (`useNavDrill`). The nav's shapes and pure
 * functions are `navigation/nav-config.ts`; the shapes are re-exported here, where an app names
 * them.
 */
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from '@heroicons/react/24/outline'
import { useQueries } from '@tanstack/react-query'
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { api } from '../../api/api-client'
import { useAppInfo } from '../../hooks/useAppInfo'
import { useBooleanPreference } from '../../hooks/useLocalStoragePreference'
import { type NavBadges, useNavBadges } from '../../hooks/useNavBadges'
import { useNavGuard } from '../../hooks/useNavGuard'
import { useBrand, useKitUi } from '../../kit-ui'
import {
  activeNavTarget,
  filterNavConfig,
  isNavGroup,
  type NavConfig,
  type NavDrillItem,
  type NavGroup,
  type NavGroupAction,
  type NavItem,
  type NavLinkItem,
  type NavNestedItem,
  type NavRow,
  type NavRowsSource,
  navItems,
} from '../../navigation/nav-config'
import {
  drillItemKey,
  firstNavTarget,
  isDrillItem,
  isNestedItem,
  type NavDrillStep,
  rowDrillKey,
} from '../../navigation/nav-tree'
import { usePreloadRoute } from '../../navigation/route-preload'
import { LogoMark } from '../shared/LogoMark'
import { isDrawerOpen, KEEP_DRAWER_OPEN, setDrawerOpen } from './useDrawer'
import { useNavDrill } from './useNavDrill'

export type { NavConfig, NavGroup, NavItem } from '../../navigation/nav-config'

/** Rows a group shows when its source names no `max`. */
const DEFAULT_NAV_ROWS = 5

/** What a dev server reports as its version: `RELEASE_VERSION`'s default in the tomls and config. */
const DEV_VERSION = 'dev'

/** One data row as the nav shows it, with the step key it drills to when its source drills. */
interface RowEntry {
  item: NavLinkItem
  drillKey?: string
}

/** What one group's rows source answered: the rows to show, and whether `max` cut them. */
interface GroupRows {
  rows: readonly RowEntry[]
  /** Every row fetched, before `max`: a drilled row's title is found here. */
  all: readonly NavRow[]
  cut: boolean
  loaded: boolean
}

/**
 * Every given group's rows, fetched with the kit's API client under the source's own key (no
 * timer: the unit's nudge refreshes it). Rows become nav items with the source's icon, so the
 * active-item rule and the collapsed rail treat them as any other item.
 */
function useNavRows(groups: readonly NavGroup[]): Map<NavGroup, GroupRows> {
  const withRows = groups.filter((g): g is NavGroup & { rows: NavRowsSource } => !!g.rows)
  const results = useQueries({
    queries: withRows.map(group => ({
      queryKey: [...group.rows.queryKey],
      queryFn: () => api.get<unknown>(group.rows.path),
    })),
  })
  const out = new Map<NavGroup, GroupRows>()
  withRows.forEach((group, i) => {
    const source = group.rows
    const data = results[i]?.data
    const all: readonly NavRow[] = data === undefined ? [] : source.select(data)
    const max = source.max ?? DEFAULT_NAV_ROWS
    out.set(group, {
      rows: all.slice(0, max).map(row => ({
        item: { to: row.to, label: row.label, icon: source.icon },
        ...(source.drill && row.id !== undefined && { drillKey: rowDrillKey(source, row.id) }),
      })),
      all,
      cut: all.length > max,
      loaded: data !== undefined,
    })
  })
  return out
}

/** A drilled level's title: the drill item's label, or the row's once its source has loaded. */
function stepTitle(
  step: NavDrillStep,
  level: NavConfig,
  groupRows: Map<NavGroup, GroupRows>
): string {
  if (!step.source) return step.label
  const group = level.find(
    (node): node is NavGroup => isNavGroup(node) && node.rows === step.source
  )
  const row = (group && groupRows.get(group))?.all.find(r => r.id === step.id)
  return row?.label ?? step.label
}

/** Press a group's named action: close the drawer, then tell whoever listens. */
function dispatchNavEvent(name: string) {
  closeMobileDrawer()
  window.dispatchEvent(new CustomEvent(name))
}

/** Close the mobile drawer after navigating (the desktop drawer is always open). */
function closeMobileDrawer() {
  if (window.innerWidth < 1024) setDrawerOpen(false)
}

/** Escape closes the open mobile drawer, at every level. */
function closeDrawerOnEscape(event: { key: string }) {
  if (event.key === 'Escape' && isDrawerOpen()) closeMobileDrawer()
}

interface SideNavProps {
  /** Overrides the app's nav from the assembly (tests, a second nav) */
  items?: NavConfig
  /** Rendered above the collapse toggle */
  footer?: ReactNode
  /**
   * Render the icon rail from the `lg` breakpoint up, whatever the reader saved (a plugin
   * `workspace` route). The saved preference is left alone and returns on leaving; below `lg` the
   * drawer is unchanged. The collapse toggle is hidden, since it could not take effect.
   */
  forceCollapsed?: boolean
}

/** The count an item shows: its live `badgeKey` first, then whatever it declared statically. */
export function badgeValueFor(item: NavItem, badges: NavBadges): number | undefined {
  if (item.badgeKey !== undefined) {
    const live = badges[item.badgeKey]
    if (live !== undefined) return live
  }
  return item.badge
}

/** One group's wrapper, with an id for its label to name the group by. */
function NavGroupBlock({ children }: { children: (labelId: string) => ReactNode }) {
  const labelId = useId()
  return <div>{children(labelId)}</div>
}

const LG_QUERY = '(min-width: 1024px)'

function subscribeLg(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(LG_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** The drawer's own `lg:drawer-open` breakpoint, in JS because the rail's markup depends on it. */
function useIsLg() {
  return useSyncExternalStore(subscribeLg, () =>
    typeof window.matchMedia === 'function' ? window.matchMedia(LG_QUERY).matches : true
  )
}

/** How one entry renders: a link (`to`) or a button, and what marks it. */
interface EntryOptions {
  key: string
  to?: string
  onClick: () => void
  /** Drawn as the selection. */
  active: boolean
  /** The page itself (`aria-current`), which a parent drawn active for a child is not. */
  current?: boolean
  /** Opens a level or a list: kept at the touch-size minimum. */
  opens?: boolean
  expanded?: boolean
  controls?: string
  /** Names the entry for focus when a back press returns to its level. */
  navKey?: string
  trailing?: ReactNode
}

/**
 * A nested item: its row, and its children indented under it while open. Open while the active
 * page is in its subtree; otherwise as the reader left it, kept for the session. A toggle made on
 * this page holds while the reader stays on it.
 */
function NestedNavItem({
  item,
  activeTo,
  pathname,
  isCollapsed,
  renderEntry,
}: {
  item: NavNestedItem
  activeTo: string | undefined
  pathname: string
  isCollapsed: boolean
  renderEntry: (item: NavItem, options: EntryOptions) => ReactNode
}) {
  const listId = useId()
  const storageKey = `sideNavOpen:${item.label}\u0000${item.to ?? ''}`
  const [choice, setChoice] = useState<{ open: boolean; at: string } | null>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey)
      return saved ? (JSON.parse(saved) as { open: boolean; at: string }) : null
    } catch {
      return null
    }
  })
  const childActive = item.children.some(child => child.to === activeTo)
  const inSubtree = childActive || (item.to !== undefined && item.to === activeTo)
  const open = choice && (choice.at === pathname || !inSubtree) ? choice.open : inSubtree
  const toggle = () => {
    const next = { open: !open, at: pathname }
    setChoice(next)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Privacy mode: the in-memory choice still holds
    }
  }
  const self = item.to !== undefined && item.to === activeTo
  const key = `${item.label}:${item.to ?? ''}`

  // The rail has no room for a list: the parent alone, opening its page or its first child's.
  if (isCollapsed) {
    return renderEntry(item, {
      key,
      to: item.to ?? firstNavTarget(item.children),
      onClick: closeMobileDrawer,
      active: inSubtree,
      current: self,
    })
  }

  const chevron = (
    <ChevronDownIcon
      className={`w-4 h-4 motion-safe:transition-transform ${open ? '' : '-rotate-90'}`}
      aria-hidden="true"
    />
  )
  return (
    <div key={key}>
      {item.to !== undefined ? (
        <div className="flex items-center gap-0.5">
          <div className="flex-1 min-w-0">
            {renderEntry(item, {
              key,
              to: item.to,
              onClick: closeMobileDrawer,
              active: self || (!open && childActive),
              current: self,
            })}
          </div>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${item.label}`}
            className="nav-item flex items-center justify-center px-2 py-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {chevron}
          </button>
        </div>
      ) : (
        renderEntry(item, {
          key,
          onClick: toggle,
          active: !open && childActive,
          opens: true,
          expanded: open,
          controls: listId,
          trailing: chevron,
        })
      )}
      {open && (
        <div id={listId} className="ml-4 mt-0.5 space-y-0.5 border-l rail-divider pl-2">
          {item.children.map(child =>
            renderEntry(child, {
              key: child.to,
              to: child.to,
              onClick: closeMobileDrawer,
              active: child.to === activeTo,
              current: child.to === activeTo,
            })
          )}
        </div>
      )}
    </div>
  )
}

export default function SideNav({ items, footer, forceCollapsed }: SideNavProps) {
  const kitUi = useKitUi()
  const { NavBrand } = useBrand()
  const location = useLocation()
  const canAccess = useNavGuard()
  const preloadRoute = usePreloadRoute()
  const { name, version } = useAppInfo()
  const build = version && version !== DEV_VERSION ? version : null
  const nav = items ?? kitUi.nav
  const badges = useNavBadges(nav)
  const [savedCollapsed, setSavedCollapsed] = useBooleanPreference('sideNavCollapsed', false)
  const isLg = useIsLg()
  const isCollapsed = savedCollapsed || (forceCollapsed === true && isLg)

  const visible = filterNavConfig(nav, canAccess)
  const drill = useNavDrill(visible)
  // Every level from the top to the one shown: their rows are fetched (the top's always, as a
  // drilled row's title is among them), the last is rendered.
  const levels: NavConfig[] = [visible, ...drill.steps.map(step => step.panel)]
  const panel = levels[levels.length - 1] ?? visible
  const groupRows = useNavRows(levels.flatMap(level => level.filter(isNavGroup)))
  // One item is active at a time, across every group and level: the closest match, so a unit's
  // nested entries do not all light up together. Computed over the VISIBLE items only (data rows
  // included): a hidden child must not take the highlight from the parent the reader can see.
  const activeTo = activeNavTarget(location, [
    ...[...groupRows.values()].flatMap(g => g.rows.map(row => row.item)),
    ...levels.flatMap(navItems),
  ])
  const step = drill.steps.at(-1)
  const title = step ? stepTitle(step, levels[levels.length - 2] ?? visible, groupRows) : undefined

  const renderAction = (action: NavGroupAction) => {
    const Icon = action.icon
    const className = `btn btn-primary btn-sm w-full ${isCollapsed ? 'btn-square' : 'justify-start gap-2'}`
    const content = (
      <>
        <Icon className="w-4 h-4" />
        {!isCollapsed && <span>{action.label}</span>}
      </>
    )
    const name = isCollapsed ? action.label : undefined
    return (
      <div className="pb-2">
        {action.to !== undefined ? (
          <Link
            to={action.to}
            onClick={closeMobileDrawer}
            className={className}
            title={name}
            aria-label={name}
          >
            {content}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => dispatchNavEvent(action.event)}
            className={className}
            title={name}
            aria-label={name}
          >
            {content}
          </button>
        )}
      </div>
    )
  }

  const renderGroup = (group: NavGroup) => {
    const rows = groupRows.get(group)
    const source = group.rows
    return (
      <NavGroupBlock
        key={
          group.label ??
          group.section ??
          group.items[0]?.to ??
          group.items[0]?.label ??
          source?.path
        }
      >
        {(labelId: string) => (
          <>
            {group.section && !isCollapsed && (
              <h2 className="nav-group-label px-2.5 pb-1.5">{group.section}</h2>
            )}
            <div role="group" aria-labelledby={group.label && !isCollapsed ? labelId : undefined}>
              {!isCollapsed && group.label && (
                <div id={labelId} className="nav-group-label px-2.5 pb-1.5">
                  {group.label}
                </div>
              )}
              {group.action && renderAction(group.action)}
              <div className="space-y-0.5">
                {rows?.rows.map(renderRow)}
                {source &&
                  rows?.loaded &&
                  rows.rows.length === 0 &&
                  source.empty &&
                  !isCollapsed && (
                    <p className="px-2.5 py-1.5 text-xs rail-muted">{source.empty}</p>
                  )}
                {source?.more && rows?.cut && !isCollapsed && (
                  <Link
                    to={source.more.to}
                    onClick={closeMobileDrawer}
                    className="nav-item flex px-2.5 py-1.5 text-xs rail-muted"
                  >
                    {source.more.label}
                  </Link>
                )}
                {group.items.map(renderItem)}
              </div>
            </div>
          </>
        )}
      </NavGroupBlock>
    )
  }

  const drillChevron = <ChevronRightIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />

  const renderRow = ({ item, drillKey }: RowEntry) => {
    if (drillKey === undefined) return renderLink(item)
    return renderEntry(item, {
      key: item.to,
      to: item.to,
      onClick: () => drill.enter(),
      active: item.to === activeTo || drill.derivedKeys.includes(drillKey),
      current: item.to === activeTo,
      opens: true,
      navKey: drillKey,
      trailing: drillChevron,
    })
  }

  const renderDrillItem = (item: NavDrillItem) => {
    const key = drillItemKey(item)
    const to = item.to ?? firstNavTarget(item.children)
    return renderEntry(item, {
      key,
      to,
      // With a page to open, the location then decides the level; without one, peek into it.
      onClick: () => drill.enter(to === undefined ? key : undefined),
      active: (item.to !== undefined && item.to === activeTo) || drill.derivedKeys.includes(key),
      current: item.to !== undefined && item.to === activeTo,
      opens: true,
      navKey: key,
      trailing: drillChevron,
    })
  }

  const renderLink = (item: NavLinkItem) =>
    renderEntry(item, {
      key: item.to,
      to: item.to,
      onClick: closeMobileDrawer,
      active: item.to === activeTo,
      current: item.to === activeTo,
    })

  const renderItem = (item: NavItem) => {
    if (isDrillItem(item)) return renderDrillItem(item)
    if (isNestedItem(item))
      return (
        <NestedNavItem
          key={`${item.label}:${item.to ?? ''}`}
          item={item}
          activeTo={activeTo}
          pathname={location.pathname}
          isCollapsed={isCollapsed}
          renderEntry={renderEntry}
        />
      )
    return renderLink(item)
  }

  const renderEntry = (item: NavItem, options: EntryOptions) => {
    const badge = badgeValueFor(item, badges)
    const warn = item.badgeTone === 'warning'
    const accent = item.badgeTone === 'accent'
    const { active, current = active, opens = false, to } = options
    const className = `nav-item flex items-center gap-2.5 ${
      isCollapsed ? 'justify-center px-3 py-2.5' : 'px-2.5 py-2'
    }${opens ? ' w-full min-w-0 pointer-coarse:min-h-11' : ''}`
    const content = (
      <>
        <span className="relative flex-shrink-0">
          <item.icon className="w-[18px] h-[18px]" />
          {/* Collapsed, the count has nowhere to go — so it becomes a dot on the icon. Without
              this the whole feature is invisible to everyone who collapsed the sidebar. */}
          {isCollapsed && badge !== undefined && (
            <span
              data-testid={`nav-badge-dot-${item.badgeKey ?? options.key}`}
              className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                warn ? 'bg-warning' : accent ? 'bg-primary' : 'bg-[color:var(--rail-focus-ring)]'
              }`}
              aria-hidden="true"
            />
          )}
        </span>
        {!isCollapsed && (
          <span className={`flex-1${opens ? ' min-w-0 truncate text-left' : ''}`}>
            {item.label}
          </span>
        )}
        {!isCollapsed && badge !== undefined && (
          <span
            className={`text-xs tabular-nums ${
              warn
                ? 'badge badge-warning badge-sm'
                : accent
                  ? 'badge badge-primary badge-sm'
                  : 'rail-muted'
            }`}
          >
            {badge}
            {item.badgeLabel && !warn && !accent ? ` ${item.badgeLabel}` : ''}
          </span>
        )}
        {!isCollapsed && options.trailing}
        {badge !== undefined && (
          <span className="sr-only">
            {warn ? `${badge} waiting for you` : `${badge} ${item.badgeLabel ?? 'items'}`}
          </span>
        )}
      </>
    )
    return (
      <div key={options.key} className="relative group">
        {to !== undefined ? (
          // A plain Link: NavLink would set aria-current on every prefix match by itself.
          <Link
            to={to}
            // An entry that opens a level navigates and stays in the drawer, to show that level.
            state={opens ? KEEP_DRAWER_OPEN : undefined}
            onClick={options.onClick}
            // The page's code starts loading as the pointer or focus arrives, before the click.
            onPointerEnter={() => preloadRoute(to)}
            onFocus={() => preloadRoute(to)}
            data-active={active}
            data-nav-key={options.navKey}
            aria-current={current ? 'page' : undefined}
            title={isCollapsed ? item.label : undefined}
            className={className}
          >
            {content}
          </Link>
        ) : (
          <button
            type="button"
            onClick={options.onClick}
            data-active={active}
            data-nav-key={options.navKey}
            aria-expanded={options.expanded}
            aria-controls={options.controls}
            title={isCollapsed ? item.label : undefined}
            aria-label={isCollapsed ? item.label : undefined}
            className={className}
          >
            {content}
          </button>
        )}
        {isCollapsed && (
          <div className="hidden md:block absolute left-full ml-2 top-1/2 -translate-y-1/2 z-50 opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity">
            <div className="popover-surface px-3 py-2 text-sm whitespace-nowrap">
              {item.label}
              {badge !== undefined && <span className="ml-1.5 text-muted">{badge}</span>}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <aside
      className={`app-nav h-full flex flex-col transition-[width] duration-300 ${
        isCollapsed ? 'w-16' : 'w-56'
      }`}
      onKeyDown={closeDrawerOnEscape}
    >
      {/* Brand — the same height as the top bar, so the logo sits on the header's line. Below
          `lg` the drawer opens under the top bar, which carries the brand itself (`Layout`);
          `kit.css` shows this row there while the top bar's brand gives way to `headerStart`. */}
      <div
        className={`app-nav-brand hidden lg:flex items-center gap-2.5 h-14 px-4 ${isCollapsed ? 'justify-center' : ''}`}
      >
        <Link to="/" className="flex items-center gap-2.5 truncate" aria-label={name}>
          {NavBrand ? (
            <NavBrand collapsed={isCollapsed} name={name} />
          ) : (
            <>
              <LogoMark />
              {!isCollapsed && (
                <span className="text-[15px] font-semibold tracking-tight truncate">{name}</span>
              )}
            </>
          )}
        </Link>
      </div>

      <nav
        key={drill.steps.map(s => s.key).join('\u0001')}
        ref={drill.navRef}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-6"
        aria-label="Main"
      >
        {title !== undefined && (
          <div className="min-w-0">
            <button
              ref={drill.backRef}
              type="button"
              onClick={drill.back}
              title={isCollapsed ? `Back from ${title}` : undefined}
              aria-label={isCollapsed ? `Back from ${title}` : undefined}
              className={`nav-item flex w-full min-w-0 items-center gap-2.5 pointer-coarse:min-h-11 ${
                isCollapsed ? 'justify-center px-3 py-2.5' : 'px-2.5 py-2'
              }`}
            >
              <ArrowLeftIcon className="w-[18px] h-[18px] flex-shrink-0" aria-hidden="true" />
              {!isCollapsed && (
                <span className="min-w-0 truncate">
                  <span className="sr-only">Back from </span>
                  {title}
                </span>
              )}
            </button>
            {!isCollapsed && (
              <h2
                className="truncate px-2.5 pt-3 text-sm font-semibold text-[color:var(--rail-text)]"
                title={title}
              >
                {title}
              </h2>
            )}
          </div>
        )}
        {panel.map(item => (isNavGroup(item) ? renderGroup(item) : renderItem(item)))}
      </nav>

      {/* Deployed build (RELEASE_VERSION via /api/health): a release number takes a v, a branch
          deploy's <branch>-<sha7> shows as it is, a dev server's placeholder shows nothing. */}
      {build && !isCollapsed && (
        <div className="px-5 pb-2 text-xs rail-muted tabular-nums" title="Deployed release">
          {/^\d+\.\d+\.\d+$/.test(build) ? `v${build}` : build}
        </div>
      )}

      {footer && !isCollapsed && <div className="px-3 py-2 border-t rail-divider">{footer}</div>}

      {!forceCollapsed && (
        <div className="p-3 hidden lg:block border-t rail-divider">
          <button
            type="button"
            onClick={() => setSavedCollapsed(c => !c)}
            className={`btn btn-ghost btn-sm w-full ${isCollapsed ? 'btn-square' : 'justify-start gap-2'}`}
            title={isCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-label={isCollapsed ? 'Expand navigation' : 'Collapse navigation'}
          >
            {isCollapsed ? (
              <ChevronRightIcon className="w-4 h-4" />
            ) : (
              <>
                <ChevronLeftIcon className="w-4 h-4" />
                <span>Collapse</span>
              </>
            )}
          </button>
        </div>
      )}
    </aside>
  )
}
