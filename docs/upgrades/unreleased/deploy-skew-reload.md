---
breaking: false
migrations: []
areas: [ui, api, build, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./routes/health#healthResponseSchema
    change: compatible
  - row: kit-contracts/./routes/health#getHealthRoute
    change: compatible
  - row: kit-cli/./commands/status#healthSchema
    change: compatible
---

## What changed

A tab left open across a deploy now reloads into the new build instead of showing "Something went wrong" when its next page's chunk is gone.

- kit-tools' `buildIdentity()` (`setup/dev-worker`) gives each build one id: the Worker's `__RF_BUILD_ID__` define and `<meta name="rf-build">` in `index.html` (`RF_BUILD_ID` overrides it; `dev` under `vite`).
- kit-core's `appBuildHeader` (`http/middleware/app-build`) adds `X-App-Build` to every `/api/*` answer; `workerBuildId()` reads the id, and `/api/health` answers it as `build` (`healthResponseSchema` gains the optional field).
- kit-ui's new `api/app-version` compares the tab's build with the server's (every API answer, and `/api/health` after a deploy closes the socket or the tab comes back into view) and marks the tab stale.
- While stale, `Layout` shows the new `UpdateBanner` (a thin bar in the brand colour above the top bar: "An update to the app is ready" and a Refresh button) and the next in-app navigation is a full page load (`NavigationBridge`).
- A lazy chunk that will not load reloads the page once (a 10 s session-storage guard stops a loop); `ErrorBoundary` then says "A new version of <app> is available" with a Reload button.
- `KitUiProvider` installs the `vite:preloadError` and `visibilitychange` listeners itself: no change to `main.tsx` or `App.tsx`.

## How to apply

- In `apps/web/vite.config.ts`, import `buildIdentity` from `@rocketflare/kit-tools/setup/dev-worker` and add `buildIdentity({ webDir })` to `plugins`, after `pageIdentityPlugin()`. <!-- applies: absent apps/web/vite.config.ts buildIdentity\( -->
- In `apps/web/src/api/index.ts`, import `appBuildHeader` from `@rocketflare/kit-core/http/middleware/app-build` and add `app.use('/api/*', appBuildHeader)` after the two `tracerMiddleware` lines. <!-- applies: absent apps/web/src/api/index.ts appBuildHeader -->
- In `apps/web/src/api/routes/health.ts`, import `workerBuildId` from `@rocketflare/kit-core/http/middleware/app-build` and add `build: workerBuildId()` to the `/health` answer. <!-- applies: absent apps/web/src/api/routes/health.ts workerBuildId -->
- An app that rebuilt its shell without the kit's `Layout` mounts `UpdateBanner` (`@rocketflare/kit-ui/components/shell/UpdateBanner`) above its top bar. <!-- applies: absent apps/web/src/ui/App.tsx components/shell/Layout -->

## Conflicts to expect

None.

## Verify

- `pnpm --filter @rocketflare/web build`, then the id in `dist/ui/index.html`'s `rf-build` meta appears in `dist/api/worker.js`.
- `curl -sI <app>/api/health` shows `X-App-Build`.
- `pnpm gate` passes.
