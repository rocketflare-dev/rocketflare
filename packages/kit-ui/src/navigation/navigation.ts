/**
 * Navigation outside React Router. `AuthProvider` sits ABOVE `BrowserRouter`, so the
 * global 401 handler cannot call `useNavigate()`; `<NavigationBridge />` (mounted inside the router)
 * registers the router's `navigate` and current location here. `hardNavigate` wraps
 * `window.location.assign` so tests can stub it (jsdom cannot navigate) and so full-page
 * transitions — OAuth, dev-login — are greppable.
 *
 * While a newer build is serving (`isAppStale`, `api/app-version.ts`), the bridge turns the next
 * in-app navigation into a full page load of the same URL: the person was leaving the page
 * anyway, so the reload into the new build loses nothing.
 */
import { isSameOriginPath } from '@rocketflare/kit-contracts/identity/auth'
import { useEffect, useRef } from 'react'
import { type NavigateFunction, useLocation, useNavigate } from 'react-router'
import { isAppStale } from '../api/app-version'

let routerNavigate: NavigateFunction | null = null
let routerPath: string | null = null

/** Mount once inside the router. */
export function NavigationBridge() {
  const navigate = useNavigate()
  const location = useLocation()
  routerPath = location.pathname + location.search
  // A new page, not a hash moving within one, is the moment to load the new build.
  const href = location.pathname + location.search
  const previous = useRef(href)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes, not its hash
  useEffect(() => {
    if (previous.current === href) return
    previous.current = href
    if (isAppStale()) hardNavigate(href + location.hash)
  }, [href])
  useEffect(() => {
    routerNavigate = navigate
    return () => {
      routerNavigate = null
      routerPath = null
    }
  }, [navigate])
  return null
}

/** Client-side navigation when the router is mounted; full-page fallback otherwise. */
export function navigateTo(to: string, options: { replace?: boolean } = {}): void {
  if (routerNavigate) routerNavigate(to, { replace: options.replace ?? false })
  else hardNavigate(to)
}

const assignLocation = (url: string) => window.location.assign(url)
let assign: (url: string) => void = assignLocation

/** Full-page navigation — the server sets/clears the cookie and every cache starts clean. */
export function hardNavigate(url: string): void {
  assign(url)
}

/**
 * **Tests only.** Records full-page navigations instead of making them (jsdom cannot navigate),
 * so a test needs no `vi.mock` of this module and shares the `ui` registry; `null` restores
 * the real one. `tests/ui/setup.ts` restores it after each file.
 */
export function overrideHardNavigateForTests(fn: ((url: string) => void) | null): void {
  assign = fn ?? assignLocation
}

/** `/settings/people?tab=x` — the current in-app location (router's when mounted). */
export function currentPath(): string {
  return routerPath ?? window.location.pathname + window.location.search
}

export function currentPathname(): string {
  return currentPath().split('?')[0]
}

/** Only same-origin relative paths are honoured (the rule `redirectToSchema` applies on the server). */
export function safeReturnUrl(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback
  return isSameOriginPath(value) ? value : fallback
}

export function loginUrl(returnUrl?: string): string {
  const target = returnUrl ?? currentPath()
  if (!target || target === '/' || target.startsWith('/login')) return '/login'
  return `/login?returnUrl=${encodeURIComponent(target)}`
}
