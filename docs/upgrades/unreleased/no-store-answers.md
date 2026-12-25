---
breaking: false
migrations: []
areas: [api, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./http/api-prefixes#apiPrefixes
    change: compatible
  - row: kit-core/./http/middleware/security-headers#CspSourcesUnit
    change: compatible
---

## What changed

API and sign-in answers now carry `Cache-Control: no-store`, so a browser or a phone's web view no longer keeps them on disk after sign-out.

- It covers `/api`, `/auth`, `/oauth`, `/mcp` and a plugin's own API prefixes, errors included. A handler that sets
  `Cache-Control` keeps its own.
- Stored files keep `private, max-age=3600` and their `ETag`. Public sites, static files and the OAuth discovery
  documents are unchanged.

## How to apply

- Where the app's own route relies on an `ETag` or on the browser keeping its answer, set `Cache-Control` on that
  answer (`private, no-cache` to be asked again each time); with none it is now `no-store`.
  <!-- applies: grep apps/web/src/** ['"](ETag|etag|If-None-Match|if-none-match)['"] -->

## Conflicts to expect

None.

## Verify

- `curl -sI <APP_URL>/auth/session` shows `cache-control: no-store`.
- `pnpm gate` passes.
