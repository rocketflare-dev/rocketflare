---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In development, a browser on an `http://<name>.localhost:<port>` host passes the kit's CORS and CSRF origin check, so a second local host, such as a public site's, works while `APP_URL` stays `http://localhost:<port>`.

- `allowedOrigins` (`packages/kit-core/src/http/middleware/cors.ts`) adds the request URL's own origin when `APP_ENV` is `development`, the scheme is `http:` and the host ends in `.localhost`. An incoming `Origin` header is never trusted for it; staging and production are unchanged.

## How to apply

- An app that allowed another local wildcard host in `packages/kit-core/src/http/middleware/cors.ts` (for example `*.lvh.me`) can drop its edit and use `http://<name>.localhost:<port>`, which browsers resolve to this machine without DNS. <!-- applies: grep packages/kit-core/src/http/middleware/cors.ts lvh -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/cors.ts` → `allowedOrigins` gains a development-only `*.localhost` branch → keep the kit's and re-add only an app edit it does not cover.

## Verify

- `pnpm test --kit kit-core packages/kit-core/tests/api/http-envelope.test.ts` passes.
- With `pnpm dev` running, `curl -s http://crm.localhost:3000/api/health` answers `{"status":"ok",…}`.
