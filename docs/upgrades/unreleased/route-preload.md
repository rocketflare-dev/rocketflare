---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#PluginRoute
    change: compatible
  - row: kit-sdk/./ui-wiring#PluginRoute
    change: compatible
---

## What changed

A deep link or refresh now loads the page's code alongside the session request, and a side nav link loads its page's code on hover or focus, a unit's route included when it gives its page as `load`; the kit's start-up bundle ceilings become a generous tripwire.

- `@rocketflare/kit-ui/navigation/route-preload` is new: `lazyPage(() => import(...))` is a lazy page that keeps its loader (`preload()`, one import, reused by the page; the same loader always gives the same page), `RoutePreloadProvider` takes the app's `<Route>` elements and starts the address's page as it first renders, `usePreloadRoute()` / `preloadRoute(routes, to)` start a path's page, `preloadRoutesOf(elements)` is the table the provider derives, and `routePageOf(route)` is the page a unit's route renders.
- The table is derived from the routes the app already declares (`createRoutesFromChildren`): each route's preload is the first `lazyPage` in its element, so a page inside its guard (`RequireGuard`, `ProtectedRoute`, a `Suspense`) is found. There is no second list of paths to keep in step.
- A `lazyPage` whose module is in renders without suspending: a `lazy()` over a settled promise still commits its fallback and waits out React's reveal throttle (about 300 ms).
- `PluginRoute` takes exactly one of `Component` (a `lazy()`, unchanged) or `load: () => import(...)` (`SlotCode`, as a Home card and a header item do). A `load` route renders as a `lazyPage`: it preloads on a deep link and on its nav link's hover, and renders without suspending once in. A `Component` route ranks in the table but loads when it renders. `pnpm plugin check` accepts `load: () => import(...)` for a route as it does for a card. `PluginRoute` is now a type alias (`PluginRouteFields & SlotCode`) where it was an interface.
- The kit's reference plugin (`example-feature`) and the example domains give their routes as `load`.
- `SideNav` starts a link's page on `pointerenter` or `focus`, once per path, when a `RoutePreloadProvider` is mounted; without one it does nothing new.
- A preload that fails is forgotten: the page's own load tries again and reports the error as before.
- The kit's `App.tsx` declares every lazy page with `lazyPage`, writes its routes once as values (`APP_ROUTES`, and `SHELL_ROUTES` for the shell's nested `<Routes>`) read by both its `<Routes>` and `RoutePreloadProvider`, renders a unit's route through `routePageOf`, and mounts the provider above `ErrorBoundary`.
- The kit's `vite.config.ts` raises the start-up ceiling from 202 500 to 500 000 gzip bytes and Home's view from 26 500 to 65 000: the ceilings catch an accident, the structural checks hold the shape, and both only warn.

## How to apply

- In `apps/web/src/ui/App.tsx`, declare each lazy page with `lazyPage` from `@rocketflare/kit-ui/navigation/route-preload` in place of `lazy`; move the children of the top-level `<Routes>` and of the shell's `<Routes>` into module-level values (`const APP_ROUTES = (<>…</>)`, `const SHELL_ROUTES = (<>…</>)`) that the two `<Routes>` render; render a unit's route as `const Page = routePageOf(r)` in place of `r.Component`; and wrap the tree inside `KitUiProvider` in `<RoutePreloadProvider routes={<>{APP_ROUTES}{SHELL_ROUTES}</>}>`. The kit's `App.tsx` is the model. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx RoutePreloadProvider -->
- Move each of your units' routes from `Component: lazy(() => import('./pages/X'))` to `load: () => import('./pages/X')` (drop the `lazy` import if nothing else uses it); a route left on `Component` still works and loads when it renders. <!-- applies: grep apps/web/src/** routes\s*:\s*\[ -->
- Code that reads a route's `Component` (`route.Component`, an app test rendering `<r.Component />`) now sees it as optional: render the route through `routePageOf(route)`. <!-- applies: grep apps/web/** r\.Component|route\.Component -->
- To take the kit's new ceilings, set `startUp.jsGzipBytes` to `500_000` and `views.home.jsGzipBytes` to `65_000` in `uiBuildReport({ … })` in `apps/web/vite.config.ts`; an app that keeps its own numbers changes nothing (the ceilings only warn). <!-- applies: edited apps/web/vite.config.ts; done: apps/web/vite.config.ts jsGzipBytes: 500_000 -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/route-preload.test.tsx` passes.
- Open a deep link (`/agents`, or a unit's `load` route) with the network panel open: the page's chunk is requested alongside `/auth/session`, not after it.
- `pnpm gate` passes.
