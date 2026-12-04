---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Rate limits and operation locks now go through the platform's `rateLimiter` and `locks`, so only `packages/kit-platform-cloudflare/src/internal/rate-limits.ts` touches `RATE_LIMIT_KV`; the limits, keys, TTLs and answers are unchanged.

- New `packages/kit-platform-cloudflare/src/internal/rate-limits.ts`: the KV sliding window (`kvRateLimiter`) and the `op_lock:<key>` locks (`kvLocks`), moved from `middleware/rate-limit.ts` unchanged, and `cloudflareRateLimiter(env)` / `cloudflareLocks(env)`, `null` without the binding. `cloudflarePlatform` fills `rateLimiter` and `locks` from them.
- `middleware/rate-limit.ts` keeps the policy and names no KV: `rateLimit` reads `platformOf(c).rateLimiter`; `operationLock(locks: Locks | null, key, fn, ttl?)` takes the lock store; new `enforceRateLimit(limiter, key, options)` throws the same 429 from a service. `checkRateLimit` and `RateLimitKv` are gone from it.
- Services take the one capability they use, as a REQUIRED field (`null` = none bound, the old "no KV" behaviour): `createTenantAs` / `deleteCurrentTenant` / `deleteTenantConfirmed` / `deleteTenantAsAdmin` `locks: Locks | null` (was `kv`; `OperationLockKv` is gone); `requestEmailSignIn` `rateLimiter` (was `rateLimitKv`); `recipientMailAllowed(limiter, email)`; `McpServerContext.rateLimiter` (was `kv`).
- `POST /api/ai/config/test`'s limit (10 a minute per IP, `rl:ai-test:<ip>`) moved from route middleware into `testAiConfigAs`, which takes `rateLimiter` and `clientIp`, so a rewritten route cannot drop it. It still answers 429 before the 403; a body that fails validation now gets its 400 without spending the window.
- Tests: `@testkit/unit` adds `MemoryRateLimiter` and `MemoryLocks`; `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts` adds `testLocks(kv)` and `testRateLimiter(kv)`. KV read-modify-write is still not atomic (`docs/CONCEPTS.md` §2 known gaps).

## How to apply

- Take the kit's `packages/kit-platform-cloudflare/src/internal/rate-limits.ts`, `platform/cloudflare/platform.ts`, `api/middleware/rate-limit.ts`, `api/auth/magic-link-sign-in.ts`, `api/services/tenant-admin.ts`, `api/services/admin-console.ts`, `api/services/mcp/server.ts`, `api/services/ai/configs.ts`, and the routes `oauth.ts`, `mcp.ts`, `ai-config.ts`, `auth/magic-link.ts`, `tenant.ts`, `tenants.ts`, `admin.ts`.
- In the copy's own code, replace `kv: c.env.RATE_LIMIT_KV` with `locks: platformOf(c).locks` (import `platformOf` from `api/middleware/platform`), `checkRateLimit(kv, key, o)` with `platformOf(c).rateLimiter?.check(key, o)` or `enforceRateLimit(limiter, key, o)`, and `operationLock(kv, …)` with `operationLock(locks, …)`.
- A bare router that uses `rateLimit()` outside `api/index.ts` needs `platformMiddleware` in front of it, or nothing is limited.
- In tests, pass `locks: testLocks(kv)` where a `kv: MemoryKV` went, `operationLock(null, …)` for "no KV", and `testRateLimiter(kv).check(key, o)` for `checkRateLimit(kv, key, o)`.

## Conflicts to expect

- `packages/kit-platform-cloudflare/src/platform.ts` → one import and two members → keep any other members the copy filled.
- A service of the copy's own typed `OperationLockKv` or `RateLimitKv` → fails to compile → type it `Locks | null` or `RateLimiter | null` from `platform/types`.
- `routes/ai-config.ts` rewritten by the copy → `testAiConfigAs` now requires `rateLimiter` and `clientIp` → pass `platformOf(c).rateLimiter` and `clientIp({ get: n => c.req.header(n) })`, and drop the route's `ai-test` middleware.

## Verify

- `pnpm test config packages/kit-platform-cloudflare/tests/config/platform-rate-limits.test.ts packages/kit-core/tests/config/public-mounts.test.ts` and `pnpm test api packages/kit-core/tests/api/rate-limit.test.ts packages/kit-ai/tests/api/ai-config-test-limit.test.ts packages/kit-core/tests/api/org-admin-rules.test.ts` pass.
- `grep -rn RATE_LIMIT_KV apps/web/src` lists only the platform folder, `services/public-site-switch.ts` and comments.
- `pnpm gate` passes.
