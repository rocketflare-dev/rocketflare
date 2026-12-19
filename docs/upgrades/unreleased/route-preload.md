---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A deep link or refresh now loads the page's code alongside the session request, and a side nav link loads its page's code on hover or focus; the kit's start-up bundle ceilings become a generous tripwire.

- `@rocketflare/kit-ui/navigation/route-preload` is new: `lazyPage(() => import(...))` is a lazy page that keeps its loader (`preload()`, one import, reused by the page), `RoutePreloadProvider` takes a table of paths with their `preload` and starts the address's page as it first renders, and `usePreloadRoute()` / `preloadRoute(routes, to)` start a path's page.
- A `lazyPage` whose module is in renders without suspending: a `lazy()` over a settled promise still commits its fallback and waits out React's reveal throttle (about 300 ms).
- `SideNav` starts a link's page on `pointerenter` or `focus`, once per path, when a `RoutePreloadProvider` is mounted; without one it does nothing new.
- A preload that fails is forgotten: the page's own load tries again and reports the error as before.
- The kit's `App.tsx` declares every lazy page with `lazyPage`, lists them in `PRELOADS` and mounts `RoutePreloadProvider` above `ErrorBoundary`. A unit's route (`PluginRoute.Component`, a `lazy()`) gives no loader: it is listed for the ranking only and does not preload.
- The kit's `vite.config.ts` raises the start-up ceiling from 202 500 to 500 000 gzip bytes and Home's view from 26 500 to 65 000: the ceilings catch an accident, the structural checks hold the shape, and both only warn.

## How to apply

- In `apps/web/src/ui/App.tsx`, declare each lazy page with `lazyPage` from `@rocketflare/kit-ui/navigation/route-preload` in place of `lazy`, list each path with its `preload` in a `PRELOADS` table (nested routes as `children`, each unit route as `{ path }`), and wrap the tree inside `KitUiProvider` in `<RoutePreloadProvider routes={PRELOADS}>`; the kit's `App.tsx` is the model. <!-- applies: edited apps/web/src/ui/App.tsx; done: apps/web/src/ui/App.tsx RoutePreloadProvider -->
- To take the kit's new ceilings, set `startUp.jsGzipBytes` to `500_000` and `views.home.jsGzipBytes` to `65_000` in `uiBuildReport({ … })` in `apps/web/vite.config.ts`; an app that keeps its own numbers changes nothing (the ceilings only warn). <!-- applies: edited apps/web/vite.config.ts; done: apps/web/vite.config.ts jsGzipBytes: 500_000 -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/route-preload.test.tsx` passes.
- Open a deep link (`/agents`) with the network panel open: the page's chunk is requested alongside `/auth/session`, not after it.
- `pnpm gate` passes.
