import {
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  HomeIcon,
  MagnifyingGlassIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { type ComponentType, type ReactNode, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { useAppInfo } from '@/ui/hooks/useAppInfo'
import { useBooleanPreference } from '@/ui/hooks/useLocalStoragePreference'
import { type NavBadgeKey, type NavBadges, useNavBadges } from '@/ui/hooks/useNavBadges'
import { type NavGuard, useNavGuard } from '@/ui/hooks/useNavGuard'
import { uiUnits } from '@/units/ui'
import { LogoMark } from './shared/LogoMark'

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
   * so `navigationConfig` stays plain data and `filterNavConfig` stays a pure function.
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

/**
 * The core navigation (each `guard` is the SAME flag the route uses). Profile and
 * Notifications live in the header `UserMenu`; apps add their own groups above "Organisation",
 * and an installed plugin does the same through `UiPlugin.nav` — see `composeNav` below.
 */
export const CORE_NAVIGATION: NavConfig = [
  {
    items: [
      { to: '/', label: 'Home', icon: HomeIcon },
      // Every role may chat (ownership is the route's userId filter)
      {
        to: '/chat',
        label: 'Chat',
        icon: ChatBubbleLeftRightIcon,
        guard: { action: 'read', subject: 'Conversation' },
      },
      // Every role may start the example agent; members see their own runs
      // The badge counts the asks waiting on THIS person and is fed by a nudge, never
      // a poll. It is warning-toned because a parked agent is blocked until somebody answers.
      {
        to: '/agents',
        label: 'Agents',
        icon: CpuChipIcon,
        guard: { action: 'read', subject: 'AgentRun' },
        badgeKey: 'agentsAwaiting',
        badgeTone: 'warning',
      },
      // The knowledge base is tenant-shared; every member may read and search. With knowledge
      // facts on, the badge counts the facts and possible matches waiting on THIS person.
      {
        to: '/documents',
        label: 'Knowledge',
        icon: BookOpenIcon,
        guard: { action: 'read', subject: 'Document' },
        badgeKey: 'knowledgeReview',
        badgeTone: 'warning',
      },
      {
        to: '/search',
        label: 'Search',
        icon: MagnifyingGlassIcon,
        guard: { action: 'read', subject: 'Document' },
      },
    ],
  },
  {
    label: 'Organisation',
    items: [
      { to: '/settings', label: 'Settings', icon: Cog6ToothIcon, guard: 'admin' },
      { to: '/activity', label: 'Activity', icon: ClockIcon, guard: 'admin' },
    ],
  },
  {
    label: 'Platform',
    items: [{ to: '/admin', label: 'Admin', icon: ShieldCheckIcon, guard: 'globalAdmin' }],
  },
]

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

/** The core nav with every installed plugin's groups spliced in. */
export const navigationConfig: NavConfig = composeNav(
  CORE_NAVIGATION,
  uiUnits.flatMap(p => p.nav ?? [])
)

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
function navItems(config: NavConfig): NavItem[] {
  return config.flatMap(item => (isNavGroup(item) ? item.items : [item]))
}

/** Close the mobile drawer after navigating (the desktop drawer is always open). */
function closeMobileDrawer() {
  const toggle = document.getElementById('drawer-toggle') as HTMLInputElement | null
  if (toggle && window.innerWidth < 1024) toggle.checked = false
}

interface SideNavProps {
  /** Overrides the default config (tests, apps composing their own nav) */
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

export default function SideNav({
  items = navigationConfig,
  footer,
  forceCollapsed,
}: SideNavProps) {
  const location = useLocation()
  const canAccess = useNavGuard()
  const { name, version } = useAppInfo()
  const release = version && /^\d/.test(version) ? version : null
  const badges = useNavBadges()
  const [savedCollapsed, setSavedCollapsed] = useBooleanPreference('sideNavCollapsed', false)
  const isLg = useIsLg()
  const isCollapsed = savedCollapsed || (forceCollapsed === true && isLg)

  const visible = filterNavConfig(items, canAccess)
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
