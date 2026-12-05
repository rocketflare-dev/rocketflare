---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The app and its units can add response headers without editing the kit, and `NO_INDEX` sends `X-Robots-Tag: noindex, nofollow` on every Worker response, set `true` in staging.

- New middleware `responseHeaders(units, app)` (`@rocketflare/kit-core/http/middleware/response-headers`), mounted right after `securityHeaders` in `apps/web/src/api/index.ts` with the app's `APP_RESPONSE_HEADERS` (empty by default). It adds a header only where the response lacks the name, never on a 101 or a public site's response.
- `ServerPlugin.responseHeaders` and the same on `defineDomain`: a unit's own headers.
- At start, a kit-owned name (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Set-Cookie`, `Cache-Control`, body and framing headers, any `Access-Control-*`), a malformed name, a line break in a value, or a name two sources set throws an error naming the header.
- `NO_INDEX` (`optionalBoolean`, default `false`) in kit-core's config slice; `wrangler.toml` declares `"false"`, `wrangler.staging.toml` `"true"`. `NO_INDEX_ROBOTS` is exported from `security-headers`. When true it overrides a unit's `X-Robots-Tag`.
- Static assets and the SPA shell are answered by the asset layer before the Worker runs: their headers belong in a `_headers` file in `apps/web/src/ui/public/`. The kit's `robots.txt` (`Disallow: /`) is unchanged.

## How to apply

- Take the kit packages (`packages/kit-core`, `packages/kit-sdk`).
- Add `NO_INDEX = "false"` to `[vars]` in `apps/web/wrangler.toml` and `NO_INDEX = "true"` in `apps/web/wrangler.staging.toml` (the parity test needs both), then `pnpm --filter @rocketflare/web types`.
- In `apps/web/src/api/index.ts`: import `responseHeaders`, declare `const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {}` and add `app.use('*', responseHeaders(units, APP_RESPONSE_HEADERS))` right after `app.use('*', securityHeaders)`.
- A copy that edited `security-headers.ts` to add a header: release the edit and move the header to `APP_RESPONSE_HEADERS` or the unit's `responseHeaders`; a noindex becomes `NO_INDEX = "true"`. A copy that wants staging indexed sets `NO_INDEX = "false"` there.

## Conflicts to expect

- `apps/web/src/api/index.ts` → one import, one constant and one `app.use` line near the security headers → keep the copy's own middleware, add the kit's lines in that place.
- `apps/web/wrangler*.toml` → one `[vars]` key → keep the copy's own vars.

## Verify

- `pnpm test config packages/kit-core/tests/config/response-headers.test.ts` and `pnpm test api packages/kit-core/tests/api/no-index.test.ts` pass.
- `pnpm gate` passes.
