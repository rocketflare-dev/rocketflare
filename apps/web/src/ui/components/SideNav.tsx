/**
 * The side nav: renders the app's nav (`useKitUi().nav`, the app's `ui/nav.ts` with every unit's
 * groups spliced in) filtered by `useNavGuard`, one item active at a time. The nav's shapes and
 * pure functions are `lib/nav-config.ts`, re-exported here under the names they always had.
 */
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import { type ReactNode, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { useAppInfo } from '@/ui/hooks/useAppInfo'
import { useBooleanPreference } from '@/ui/hooks/useLocalStoragePreference'
import { type NavBadges, useNavBadges } from '@/ui/hooks/useNavBadges'
import { useNavGuard } from '@/ui/hooks/useNavGuard'
import { useKitUi } from '@/ui/lib/kit-ui'
import {
  activeNavTarget,
  filterNavConfig,
  isNavGroup,
  type NavConfig,
  type NavItem,
  navItems,
} from '@/ui/lib/nav-config'
import { LogoMark } from './shared/LogoMark'

export {
  activeNavTarget,
  composeNav,
  DEFAULT_NAV_ANCHOR,
  filterNavConfig,
  isNavGroup,
  isPathActive,
  type NavConfig,
  type NavGroup,
  type NavItem,
  type PluginNavGroup,
} from '@/ui/lib/nav-config'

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
  // One item is active at a time, across every group: the closest match, so a unit's nested
  // entries do not all light up together. Computed over the VISIBLE items only: a hidden child
  // must not take the highlight from the parent the reader can see.
  const activeTo = activeNavTarget(
    location,
    navItems(visible).map(i => i.to)
  )

  const renderItem = (item: NavItem) => {
    const badge = badgeValueFor(item, badges)
    const warn = item.badgeTone === 'warning'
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
                  warn ? 'bg-warning' : 'bg-[color:var(--rail-focus-ring)]'
                }`}
                aria-hidden="true"
              />
            )}
          </span>
          {!isCollapsed && <span className="flex-1">{item.label}</span>}
          {!isCollapsed && badge !== undefined && (
            <span
              className={`text-xs tabular-nums ${
                warn ? 'badge badge-warning badge-sm' : 'rail-muted'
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
        {visible.map(item => {
          if (isNavGroup(item)) {
            return (
              <div key={item.label ?? item.items[0]?.to}>
                {!isCollapsed && item.label && (
                  <div className="nav-group-label px-2.5 pb-1.5">{item.label}</div>
                )}
                <div className="space-y-0.5">{item.items.map(renderItem)}</div>
              </div>
            )
          }
          return renderItem(item)
        })}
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
