/**
 * Loading a page's code before it is needed. A lazy page is declared with
 * `lazyPage(() => import(...))`, which keeps the loader beside the component, and the app hands
 * `RoutePreloadProvider` the SAME `<Route>` elements its `<Routes>` render: the provider reads each
 * route's path and finds its page in the route's `element`, the element itself or the first
 * `lazyPage` inside it (a page sits inside its guard). There is no second table to keep in step.
 * Two moments start a load:
 *
 * - At start-up the provider matches the address against the routes (React Router's own ranking,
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
  isValidElement,
  lazy,
  type ReactNode,
  useContext,
  useState,
} from 'react'
import { createRoutesFromChildren, matchRoutes, type RouteObject } from 'react-router'
import type { SlotCode } from '../components/plugins/plugin-slots'

/** `() => import('./pages/X')`: the module, its page the default export. */
export type PageLoader = () => Promise<{ default: ComponentType }>

/** A lazy page that can be told to load early. Render it as any component. */
export type PreloadablePage = ComponentType & {
  /** Starts the page's import, once; resolves when it settles and never rejects. */
  readonly preload: () => Promise<void>
}

/** Every page `lazyPage` made, by loader (one page per loader) and by component (its preload). */
const pagesByLoader = new WeakMap<PageLoader, PreloadablePage>()
const preloads = new WeakMap<object, () => Promise<void>>()

/**
 * A lazy page with its loader kept: `lazyPage(() => import('./pages/X'))` in place of
 * `lazy(() => import('./pages/X'))`. The import runs once however often `preload` is called, and
 * the page's own load reuses it. The same loader always gives the same page, so a host may call it
 * for a unit's `load` route wherever it renders one. A mounted page keeps the form it first
 * rendered with, so the module landing never remounts it.
 */
export function lazyPage(load: PageLoader): PreloadablePage {
  const known = pagesByLoader.get(load)
  if (known) return known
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
  const preload = () =>
    start().then(
      () => undefined,
      () => undefined
    )
  const page = Object.assign(LazyPage, { preload })
  pagesByLoader.set(load, page)
  preloads.set(page, preload)
  return page
}

/**
 * The page a unit's route renders (`PluginRoute`): its `load` as a `lazyPage`, which the preload
 * table finds and which renders without suspending once in, else its own `Component` (a `lazy()`,
 * loaded when it renders).
 */
export function routePageOf(code: SlotCode): ComponentType {
  return code.load ? lazyPage(code.load) : code.Component
}

/** One entry of the preload table: a route's path and, for a lazy page, its `preload`. */
export interface PreloadRoute {
  /** As the `<Route>` has it: absolute at the top, relative under a parent. Absent: an index route. */
  path?: string
  index?: boolean
  /** Absent for a route with nothing to load (an eager page, a `lazy()`): kept for the ranking. */
  preload?: () => unknown
  children?: readonly PreloadRoute[]
}

/** The `preload` of the first `lazyPage` in an element: the element itself, else its children's. */
function preloadIn(node: ReactNode): (() => Promise<void>) | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = preloadIn(child)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement(node)) return undefined
  if (typeof node.type === 'function' || typeof node.type === 'object') {
    const own = preloads.get(node.type as object)
    if (own) return own
  }
  return preloadIn((node.props as { children?: ReactNode }).children)
}

function toPreloadRoutes(routes: readonly RouteObject[]): PreloadRoute[] {
  return routes.map(route => ({
    path: route.path,
    index: route.index,
    preload: preloadIn(route.element),
    children: route.children ? toPreloadRoutes(route.children) : undefined,
  }))
}

/**
 * The preload table of `<Route>` elements, as a `<Routes>` reads them (`createRoutesFromChildren`):
 * each route's path, its nested routes, and the `preload` of the first `lazyPage` in its element.
 */
export function preloadRoutesOf(routes: ReactNode): PreloadRoute[] {
  return toPreloadRoutes(createRoutesFromChildren(routes))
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
 * Starts the current address's page as it first renders (mount it above `AuthProvider`, so the
 * load leaves with the session request) and gives the side nav `usePreloadRoute`. `routes` are the
 * app's `<Route>` elements, the ones its `<Routes>` render (a nested `<Routes>`' too, side by side
 * in a fragment): the table is derived from them, once.
 */
export function RoutePreloadProvider({
  routes,
  children,
}: {
  routes: ReactNode
  children: ReactNode
}) {
  const [preload] = useState(() => {
    const table = preloadRoutesOf(routes)
    // Once per path: a hover after the first is free.
    const asked = new Set<string>()
    const preloadTo = (to: string) => {
      const path = to.split(/[?#]/)[0] ?? to
      if (asked.has(path)) return
      asked.add(path)
      preloadRoute(table, path)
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
