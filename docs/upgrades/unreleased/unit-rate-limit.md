---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A unit route can declare its own rate limit, `rateLimit({ name, limit, window, key? })` from `@rocketflare/kit-sdk/http` (and `@/plugins/api`), in a bucket only that unit uses.

- `window` is in seconds. The bucket is `rl:unit:<unitId>:<name>:<key>`, the unit being the one whose mount answers, so it shares no count with the kit's own limits (`rl:<name>:<ip>`) or another unit's.
- Counted per signed-in person (`user:<id>`), else per client IP (`ip:<ip>`) on a public mount; a route's `key(c)` replaces that. A key over 200 bytes (UTF-8) is counted by its SHA-256 (`sha256:<hex>`), so a long one never reaches KV's 512-byte key limit.
- `rateLimit` throws a `TypeError` where it is written for a `name` that is empty or holds `:` (one segment of the bucket), and for a `limit` or `window` that is not a positive integer.
- Over the limit: 429 `rate_limited` in the kit's error envelope, with `Retry-After`. Without a limiter (no `RATE_LIMIT_KV`: local dev) it does nothing, like every kit limit.
- New public members: `rateLimit` and `UnitRateLimitOptions` in `@rocketflare/kit-sdk/http`; `@/plugins/api` re-exports both.

## How to apply

- Nothing is required. A unit that counted requests itself (a KV read in a handler, or the kit's `rateLimit` from kit-core with a hand-built name) may replace it with `rateLimit({ name, limit, window })` in front of the route.
- In an app whose `apps/web/src/plugins/api/index.ts` was changed, add `rateLimit` and `UnitRateLimitOptions` to its `@rocketflare/kit-sdk/http` re-exports.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts`, where an app changed its `@rocketflare/kit-sdk/http` re-exports: keep both sets.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/unit-rate-limit.test.ts` passes.
- `pnpm gate` passes.
