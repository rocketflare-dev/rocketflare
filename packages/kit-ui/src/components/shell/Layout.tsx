import { Bars3Icon, XMarkIcon } from '@heroicons/react/24/outline'
import { type ReactNode, useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { useAppInfo } from '../../hooks/useAppInfo'
import { useEnvironmentTitle } from '../../hooks/useEnvironmentTitle'
import { useShell } from '../../kit-ui'
import { LogoMark } from '../shared/LogoMark'
import { EnvironmentBadge } from './EnvironmentBadge'
import { ErrorBoundary } from './ErrorBoundary'
import SideNav from './SideNav'
import ThemeToggle from './ThemeToggle'
import { UpdateBanner } from './UpdateBanner'
import { DRAWER_TOGGLE_ID, keepsDrawerOpen, setDrawerOpen, useDrawerOpen } from './useDrawer'

/**
 * Where the top bar's brand shows while `headerStart` renders something (below `lg` only: from
 * `lg` up the side nav carries the brand). With `headerStart` empty the brand always shows.
 */
export type BrandBesideHeaderStart = 'always' | 'from-sm' | 'never'

export interface LayoutProps {
  children: ReactNode
  /**
   * Left side of the top bar, after the menu button and the brand: `<OrgSwitcher />`
   * (hidden when `TENANCY_MODE=single`).
   */
  headerStart?: ReactNode
  /**
   * Below `lg` the top bar draws the brand (the logo and the name, a link home). While
   * `headerStart` renders something, the brand shows beside it `always`, `from-sm` (the default:
   * on a phone the row is `headerStart`'s), or `never`. Where it gives way, the drawer shows it.
   */
  brandBesideHeaderStart?: BrandBesideHeaderStart
  /**
   * Middle of the top bar: the shell puts the `center` plugin header items here
   * (`<PluginHeaderSlot placement="center" />`, a search box); empty without one.
   */
  headerCenter?: ReactNode
  /**
   * Right side of the top bar, before the theme toggle: the `end` plugin header items, then
   * `<NotificationsBell />`,
   * user dropdown (`<details>/<summary>` avatar → Profile / Settings / Sign out),
   * `<WebSocketStatus />`.
   */
  headerEnd?: ReactNode
  /**
   * Rendered above the collapse toggle in the sidebar (e.g. tenant name, support banner). With no
   * side nav (`createKitUi({ shell: { sideNav: false } })`) it sits in the top bar before
   * `headerEnd`, from `md` up (the account menu names the organisation and role below that), with
   * the rail's text tokens pointed at the bar's (`.app-header-footer`).
   */
  sidebarFooter?: ReactNode
  /**
   * A plugin `workspace` route: the sidebar collapses to its icon rail, `<main>` has no padding
   * and the page exactly fills the viewport under the header, scrolling only its own panes.
   */
  workspace?: boolean
  /**
   * The app's own navigation, drawn in place of `SideNav` (whose `sidebarFooter` it then draws
   * itself, if it wants one). Below `lg` it is in the drawer: `open` says whether that shows, and
   * `close` is for a choice that changes no route (a change of route closes it). Not drawn with
   * `createKitUi({ shell: { sideNav: false } })`.
   */
  navPanel?: (drawer: { open: boolean; close: () => void }) => ReactNode
}

const closeDrawer = () => setDrawerOpen(false)

// Literal class strings, so the Tailwind scan emits them. The brand hides while `headerStart`'s
// wrapper (`.app-header-start`) holds anything.
const BRAND_YIELDS: Record<BrandBesideHeaderStart, string> = {
  always: '',
  'from-sm': 'max-sm:group-has-[>.app-header-start:not(:empty)]/header:hidden',
  never: 'group-has-[>.app-header-start:not(:empty)]/header:hidden',
}

/**
 * The brand in the top bar while the side nav is a drawer (at every width with no side nav); it
 * gives up its room first.
 */
function TopBarBrand({ beside, sideNav }: { beside: BrandBesideHeaderStart; sideNav: boolean }) {
  const { name } = useAppInfo()
  return (
    <Link
      to="/"
      aria-label={name}
      data-top-bar-brand={beside}
      className={`flex ${sideNav ? 'lg:hidden' : ''} min-w-8 shrink-[999] items-center gap-2.5 px-1 rounded-[var(--radius-control)] pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${BRAND_YIELDS[beside]}`}
    >
      <LogoMark />
      <span className="truncate text-[15px] font-semibold tracking-tight">{name}</span>
    </Link>
  )
}

/**
 * Drawer shell: left `SideNav`, sticky top bar, `<main>` behind its own ErrorBoundary (a page
 * crash keeps the chrome; navigating resets it), with `UpdateBanner` above the top bar once a newer
 * build is serving. Mounted ONCE under `/*` — see App.tsx.
 *
 * Below `lg` the side nav is a drawer that opens under the top bar: the menu button toggles it
 * (its label and `aria-expanded` follow it) and a change of route closes it. The `#drawer-toggle`
 * checkbox is the state (`useDrawer.ts`).
 *
 * With `createKitUi({ shell: { sideNav: false } })` there is no side nav at any width, so no drawer,
 * no menu button and no checkbox: the top bar (brand at every width, `sidebarFooter` before
 * `headerEnd`) over `<main>`.
 */
export default function Layout({
  children,
  headerStart,
  brandBesideHeaderStart = 'from-sm',
  headerCenter,
  headerEnd,
  sidebarFooter,
  workspace = false,
  navPanel,
}: LayoutProps) {
  const { pathname, state } = useLocation()
  const { sideNav } = useShell()
  const open = useDrawerOpen()
  useEnvironmentTitle()
  // A new page closes the drawer, whatever navigated: a nav row, a header control, a page's link.
  // A side-nav entry that opens a level says to stay (`KEEP_DRAWER_OPEN`).
  const keep = keepsDrawerOpen(state)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the route changes
  useEffect(() => {
    if (!keep) setDrawerOpen(false)
  }, [pathname])
  // Workspace pages size to the viewport; every other page grows it and the document scrolls.
  const height = workspace ? 'h-dvh' : 'min-h-screen'
  const MenuIcon = open ? XMarkIcon : Bars3Icon

  const header = (
    <header className="app-header group/header sticky top-0 z-30 flex items-center border-b px-2 gap-1 sm:px-3 sm:gap-2 h-14">
      {sideNav && (
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-square shrink-0 lg:hidden pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          aria-expanded={open}
          aria-controls="app-drawer-side"
          onClick={() => setDrawerOpen(!open)}
        >
          <MenuIcon className="w-5 h-5" />
        </button>
      )}

      <TopBarBrand beside={brandBesideHeaderStart} sideNav={sideNav} />
      <div className="app-header-start flex min-w-0 items-center empty:hidden">{headerStart}</div>
      <EnvironmentBadge className="shrink-0" />

      <div className="flex-1 flex justify-start min-w-0 max-sm:min-w-fit">{headerCenter}</div>

      {!sideNav && sidebarFooter && (
        <div className="app-header-footer hidden md:flex min-w-0 max-w-56 shrink items-center">
          {sidebarFooter}
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        {headerEnd}
        <ThemeToggle />
      </div>
    </header>
  )
  const main = (
    <main
      className={workspace ? 'flex min-h-0 flex-1 flex-col overflow-clip' : 'flex-1 p-4 md:p-8'}
    >
      <ErrorBoundary resetKeys={[pathname]}>{children}</ErrorBoundary>
    </main>
  )

  if (!sideNav) {
    return (
      <div
        className={`app-canvas flex flex-col ${height}`}
        data-brand-beside={brandBesideHeaderStart}
      >
        {/* A newer build is serving: a thin bar above the top bar. */}
        <UpdateBanner />
        {header}
        {main}
      </div>
    )
  }

  return (
    <div
      className={`drawer lg:drawer-open app-canvas app-drawer ${height}`}
      data-brand-beside={brandBesideHeaderStart}
    >
      {/* The state, not a control: the menu button drives it. */}
      <input
        id={DRAWER_TOGGLE_ID}
        type="checkbox"
        className="drawer-toggle"
        tabIndex={-1}
        aria-hidden="true"
      />

      <div className={`drawer-content flex flex-col ${height}`}>
        {/* A newer build is serving: a thin bar above the top bar. */}
        <UpdateBanner />
        {header}
        {main}
      </div>

      <div id="app-drawer-side" className="drawer-side z-40">
        {/* The pointer's way out; the keyboard's are the menu button and Escape. */}
        <label htmlFor={DRAWER_TOGGLE_ID} aria-hidden="true" className="drawer-overlay" />
        {navPanel ? (
          navPanel({ open, close: closeDrawer })
        ) : (
          <SideNav footer={sidebarFooter} forceCollapsed={workspace} />
        )}
      </div>
    </div>
  )
}
