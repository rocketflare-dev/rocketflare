---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A request to a mount's own path, such as `GET /api/members`, now runs auth, the unit door, the feature gate and a public mount's rate limit once instead of twice.

- Hono's `/x/*` also matches `/x`. `apps/web/src/api/index.ts` registered each mount's middleware on both `prefix` and `${prefix}/*`, so a list route resolved the session (and an API key) twice, and wrote its touches twice. It now registers each on `${prefix}/*` only, and `/mcp`'s body limit and tracer on `/mcp/*` only.
- A public mount's rate limit (`mountPublicRoutes`, `apps/web/src/api/middleware/public-mounts.ts`) and the OAuth consent limit (`/oauth/consent`, `apps/web/src/api/routes/oauth.ts`) counted one request to the bare path as two. They now count it once.
- `tests/api/mount-middleware-once.test.ts` asks the router, for every path the app registers a middleware under, whether any middleware matches twice.

## How to apply

- In the copy's `apps/web/src/api/index.ts`, in the mounts loop, drop each `app.use(prefix, …)` line and keep its `app.use(`${prefix}/*`, …)` twin; drop `app.use('/mcp', jsonBodyLimit)` and `app.use('/mcp', tracerMiddleware)`.
- In `apps/web/src/api/middleware/public-mounts.ts`, drop `app.use(prefix, guard)` and `app.use(prefix, stamp)`; in `apps/web/src/api/routes/oauth.ts`, drop `oauthRouter.use('/consent', authRateLimit)`. Each keeps its `/*` twin.
- Take the kit's `apps/web/tests/api/mount-middleware-once.test.ts` and the new case in `apps/web/tests/config/public-mounts.test.ts`.

## Conflicts to expect

A copy that added middleware to the mounts loop: register it on `${prefix}/*` alone.

## Verify

- `pnpm test api tests/api/mount-middleware-once.test.ts` passes.
