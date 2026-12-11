---
breaking: false
migrations: []
areas: [api, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-sdk/./assembly#PluginRoutes
    change: compatible
  - row: kit-sdk/./http#PluginMount
    change: compatible
  - row: kit-sdk/./http#PluginPublicMount
    change: compatible
  - row: kit-sdk/./http#PublicSitesDeclaration
    change: compatible
---

## What changed

A mount's router may now be a loader, `() => import('./api/routes').then(m => m.router)`, loaded on its first request, so routes and what they import cost nothing at Worker startup; `mounts`, `publicMounts` and `publicSites.router` all take one.

- New `mountRouter(app, prefix, router | loader)` (`@rocketflare/kit-core/http/lazy-router`, with the types `RouterLoader` and `MountedRouter`, also exported by `@rocketflare/kit-sdk/plugin-types`): a router is `app.route`; a loader is loaded once per isolate on the first request under the prefix (concurrent first requests share one load, a failed load answers the kit's 500 and is tried again on the next request), then dispatched in the same Hono context, after the auth, unit and gate middleware, with the same params, errors, 404s, HEAD and SSE as an eager mount.
- `mountPublicRoutes` mounts through it: a public mount's rate limit and body cap run before its loader. `publicSitesMiddleware` builds a site's dispatcher on the first request the cache does not answer: a page served from the cache never loads the router.
- `apps/web/src/api/index.ts` mounts its table with `mountRouter`; the example-feature plugin's authed mount uses a loader (its scaffold copy too).
- Hono is pinned exactly (`4.13.16`) in `apps/web` and `kit-core`: the lazy mount uses Hono's request constructor and a copy of its `compose`.
- `plugin check`'s mount table follows a loader to the file it imports, so a lazily loaded route is still sorted by its router's file.

## How to apply

- Take the release: `pnpm kit:upgrade` brings kit-core, kit-sdk and kit-tools.
- In `apps/web/src/api/index.ts` (scaffold), import `mountRouter` and `MountedRouter` from `@rocketflare/kit-core/http/lazy-router`, type the mount table's router as `MountedRouter`, and replace `app.route(prefix, router)` in the mount loop with `mountRouter(app, prefix, router)`. Until then, a unit that gives a loader fails the app's typecheck.
- In `apps/web/package.json`, pin `hono` to `4.13.16` (no caret); run `pnpm install`.
- Optional: in `apps/web/src/plugins/example-feature/server.ts`, mount `() => import('./api/routes').then(m => m.exampleFeatureRouter)` in place of the imported router. Do the same for your own mounts whose routes pull heavy code (`.claude/rules/kit/worker-startup.md`); `pnpm build`'s Worker report shows the code leave the startup graph.

## Conflicts to expect

`apps/web/src/api/index.ts`, if the app changed its mount loop: keep the app's middleware and swap only the last call for `mountRouter`.

## Verify

- `TEST_KIT_PACKAGES=kit-core pnpm test config packages/kit-core/tests/config/lazy-router.test.ts` passes.
- `pnpm gate` passes.
