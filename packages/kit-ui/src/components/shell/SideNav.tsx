/**
 * The side nav: renders the app's nav (`useKitUi().nav`, the app's `ui/nav.ts` with every unit's
 * groups spliced in) filtered by `useNavGuard`, one item active at a time. The nav's shapes and
 * pure functions are `navigation/nav-config.ts`; the shapes are re-exported here, where an app
 * names them.
 */
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import { useQueries } from '@tanstack/react-query'
import { type ReactNode, useId, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { api } from '../../api/api-client'
import { useAppInfo } from '../../hooks/useAppInfo'
import { useBooleanPreference } from '../../hooks/useLocalStoragePreference'
import { type NavBadges, useNavBadges } from '../../hooks/useNavBadges'
import { useNavGuard } from '../../hooks/useNavGuard'
import { useKitUi } from '../../kit-ui'
import {
  activeNavTarget,
  filterNavConfig,
  isNavGroup,
  type NavConfig,
  type NavGroup,
  type NavGroupAction,
  type NavItem,
  type NavRow,
  type NavRowsSource,
  navItems,
} from '../../navigation/nav-config'
import { LogoMark } from '../shared/LogoMark'

export type { NavConfig, NavGroup, NavItem } from '../../navigation/nav-config'

/** Rows a group shows when its source names no `max`. */
const DEFAULT_NAV_ROWS = 5

/** What one group's rows source answered: the rows to show, and whether `max` cut them. */
interface GroupRows {
  rows: readonly NavItem[]
  cut: boolean
  loaded: boolean
}

/**
 * Every visible group's rows, fetched with the kit's API client under the source's own key (no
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
      rows: all.slice(0, max).map(row => ({ to: row.to, label: row.label, icon: source.icon })),
      cut: all.length > max,
      loaded: data !== undefined,
    })
  })
  return out
}

/** Press a group's named action: close the drawer, then tell whoever listens. */
function dispatchNavEvent(name: string) {
  closeMobileDrawer()
  window.dispatchEvent(new CustomEvent(name))
}

/** Close the mobile drawer after navigating (the desktop drawer is always open). */
function closeMobileDrawer() {
  const toggle = document.getElementById('drawer-toggle') as HTMLInputElement | null
  if (toggle && window.innerWidth < 1024) toggle.checked = false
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

export default function SideNav({ items, footer, forceCollapsed }: SideNavProps) {
  const kitUi = useKitUi()
  const location = useLocation()
  const canAccess = useNavGuard()
  const { name, version } = useAppInfo()
  const release = version && /^\d/.test(version) ? version : null
  const badges = useNavBadges()
  const [savedCollapsed, setSavedCollapsed] = useBooleanPreference('sideNavCollapsed', false)
  const isLg = useIsLg()
  const isCollapsed = savedCollapsed || (forceCollapsed === true && isLg)

  const visible = filterNavConfig(items ?? kitUi.nav, canAccess)
  const groupRows = useNavRows(visible.filter(isNavGroup))
  // One item is active at a time, across every group: the closest match, so a unit's nested
  // entries do not all light up together. Computed over the VISIBLE items only (data rows
  // included): a hidden child must not take the highlight from the parent the reader can see.
  const activeTo = activeNavTarget(location, [
    ...[...groupRows.values()].flatMap(g => g.rows),
    ...navItems(visible),
  ])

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
      <NavGroupBlock key={group.label ?? group.section ?? group.items[0]?.to ?? source?.path}>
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
                {rows?.rows.map(renderItem)}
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

  const renderItem = (item: NavItem) => {
    const badge = badgeValueFor(item, badges)
    const warn = item.badgeTone === 'warning'
    const accent = item.badgeTone === 'accent'
    const active = item.to === activeTo
    return (
      <div key={item.to} className="relative group">
        {/* A plain Link: NavLink would set aria-current on every prefix match by itself. */}
        <Link
          to={item.to}
          onClick={closeMobileDrawer}
          data-active={active}
          aria-current={active ? 'page' : undefined}
          title={isCollapsed ? item.label : undefined}
          className={`nav-item flex items-center gap-2.5 ${
            isCollapsed ? 'justify-center px-3 py-2.5' : 'px-2.5 py-2'
          }`}
        >
          <span className="relative flex-shrink-0">
            <item.icon className="w-[18px] h-[18px]" />
            {/* Collapsed, the count has nowhere to go — so it becomes a dot on the icon. Without
              this the whole feature is invisible to everyone who collapsed the sidebar. */}
            {isCollapsed && badge !== undefined && (
              <span
                data-testid={`nav-badge-dot-${item.badgeKey ?? item.to}`}
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                  warn ? 'bg-warning' : accent ? 'bg-primary' : 'bg-[color:var(--rail-focus-ring)]'
                }`}
                aria-hidden="true"
              />
            )}
          </span>
          {!isCollapsed && <span className="flex-1">{item.label}</span>}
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
            </span>
          )}
          {badge !== undefined && (
            <span className="sr-only">{warn ? `${badge} waiting for you` : `${badge} items`}</span>
          )}
        </Link>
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
    >
      {/* Brand — the same height as the top bar, so the logo sits on the header's line */}
      <div className={`flex items-center gap-2.5 h-14 px-4 ${isCollapsed ? 'justify-center' : ''}`}>
        <Link to="/" className="flex items-center gap-2.5 truncate" aria-label={name}>
          <LogoMark />
          {!isCollapsed && (
            <span className="text-[15px] font-semibold tracking-tight truncate">{name}</span>
          )}
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-6" aria-label="Main">
        {visible.map(item => (isNavGroup(item) ? renderGroup(item) : renderItem(item)))}
      </nav>

      {/* Deployed release (RELEASE_VERSION via /api/health), at the foot of the rail. A dev
          server reports no release number, so it shows nothing. */}
      {release && !isCollapsed && (
        <div className="px-5 pb-2 text-xs rail-muted tabular-nums" title="Deployed release">
          v{release}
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
