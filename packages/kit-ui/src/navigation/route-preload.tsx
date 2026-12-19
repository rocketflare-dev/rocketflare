/**
 * Loading a page's code before it is needed. The app's route table (`App.tsx`) declares each
 * lazy page with `lazyPage(() => import(...))`, which keeps the loader beside the component, and
 * hands `RoutePreloadProvider` the paths with their `preload`. Two moments start a load:
 *
 * - At start-up the provider matches the address against the table (React Router's own ranking,
 *   `matchRoutes`) and starts the page's import as it renders, before the session answers: a deep
 *   link or a refresh loads the page's chunk alongside the session, not after it.
 * - A side nav link starts its page's import on `pointerenter` or `focus` (`usePreloadRoute`), so
 *   the code is usually in by the click.
 *
 * A page whose module is in renders it directly, never through `lazy()`: a `lazy()` over a promise
 * that has already settled still suspends once, and a render that is not a transition (the first
 * one, or the one after the session answers) then commits the `Suspense` fallback and holds the
 * page behind React's reveal throttle (about 300 ms). A page still loading renders its `lazy()`
 * exactly as before, over the same promise.
 *
 * A load that fails is forgotten, so the page's own load (its `lazy()`) tries again and surfaces
 * the error as it always has: the error boundary, a chunk a deploy removed reloading once.
 */
import {
  type ComponentType,
  createContext,
  lazy,
  type ReactNode,
  useContext,
  useState,
} from 'react'
import { matchRoutes, type RouteObject } from 'react-router'

/** `() => import('./pages/X')`: the module, its page the default export. */
export type PageLoader = () => Promise<{ default: ComponentType }>

/** A lazy page that can be told to load early. Render it as any component. */
export type PreloadablePage = ComponentType & {
  /** Starts the page's import, once; resolves when it settles and never rejects. */
  readonly preload: () => Promise<void>
}

/**
 * A lazy page with its loader kept: `lazyPage(() => import('./pages/X'))` in place of
 * `lazy(() => import('./pages/X'))`. The import runs once however often `preload` is called, and
 * the page's own load reuses it. A mounted page keeps the form it first rendered with, so the module
 * landing never remounts it.
 */
export function lazyPage(load: PageLoader): PreloadablePage {
  let pending: Promise<{ default: ComponentType }> | undefined
  let loaded: ComponentType | undefined
  const start = () => {
    pending ??= (async () => load())().then(
      module => {
        loaded = module.default
        return module
      },
      error => {
        pending = undefined
        throw error
      }
    )
    return pending
  }
  const Lazy = lazy(start)
  // biome-ignore lint/correctness/noComponentHookFactories: a factory like `lazy()`, called once per page at module scope, never during a render
  function LazyPage() {
    const [Page] = useState(() => loaded ?? Lazy)
    return <Page />
  }
  return Object.assign(LazyPage, {
    preload: () =>
      start().then(
        () => undefined,
        () => undefined
      ),
  })
}

/** One entry of the preload table: a path of the route table and, for a lazy page, its `preload`. */
export interface PreloadRoute {
  /** As the `<Route>` has it: absolute at the top, relative under a parent. */
  path: string
  /** Absent for a path with nothing to load (an eager page, a plugin's route): kept for the ranking. */
  preload?: () => unknown
  children?: readonly PreloadRoute[]
}

/**
 * Starts the loads of every route `to` matches (a nested route's parent and child both), ranked as
 * the router ranks them. True when one started; a path nothing matches starts nothing. Never
 * throws: a preload is a hint, and the page's own load reports a failure.
 */
export function preloadRoute(routes: readonly PreloadRoute[], to: string): boolean {
  let started = false
  for (const match of matchRoutes(routes as RouteObject[], to) ?? []) {
    const preload = (match.route as PreloadRoute).preload
    if (!preload) continue
    started = true
    try {
      Promise.resolve(preload()).catch(() => {})
    } catch {
      // the page's own load reports it
    }
  }
  return started
}

const RoutePreloadContext = createContext<(to: string) => void>(() => {})

/**
 * Holds the app's preload table: starts the current address's page as it first renders (mount it
 * above `AuthProvider`, so the load leaves with the session request) and gives the side nav
 * `usePreloadRoute`.
 */
export function RoutePreloadProvider({
  routes,
  children,
}: {
  routes: readonly PreloadRoute[]
  children: ReactNode
}) {
  const [preload] = useState(() => {
    // Once per path: a hover after the first is free.
    const asked = new Set<string>()
    const preloadTo = (to: string) => {
      const path = to.split(/[?#]/)[0] ?? to
      if (asked.has(path)) return
      asked.add(path)
      preloadRoute(routes, path)
    }
    if (typeof window !== 'undefined') preloadTo(window.location.pathname)
    return preloadTo
  })
  return <RoutePreloadContext.Provider value={preload}>{children}</RoutePreloadContext.Provider>
}

/** Starts the page `to` opens loading; does nothing without a `RoutePreloadProvider`. */
export function usePreloadRoute(): (to: string) => void {
  return useContext(RoutePreloadContext)
}
