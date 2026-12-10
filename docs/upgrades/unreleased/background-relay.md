---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
exports:
  - row: kit-core/./platform/types#Platform
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-platform-cloudflare/./platform#CloudflareBindings
    change: compatible
---

## What changed

The queue consumer and the cron entry now relay each message and each tick to the Worker's own `fetch` over a `SELF` service binding, so background work runs where requests are placed, near the database (#389).

- kit-core: `runJob(envelope, attempts, deps)` runs one message and answers a verdict (`{ ack: true }` or `{ retry: true, delaySeconds }`); `processJobsBatch` runs a batch's messages at once, each through `platform.dispatch` when the platform has one, else in-process, and applies the verdicts. A relay that fails is a retry with the usual backoff.
- kit-core: `Platform` gains an optional `dispatch` (`Dispatcher`: `job`, `cron`); `relayScheduled` is the cron entry's half. A platform with none runs everything in-process, as before.
- kit-platform-cloudflare: `dispatch.ts` (public). `cloudflareDispatch` is the platform's `dispatch`, a `POST /__internal/dispatch` over `SELF`, `null` without the binding or the secret. `withInternalDispatch(host, fetch)` answers that path before the Hono app, admitting only the `INTERNAL_DISPATCH_SECRET` header (constant-time compare) on a request with no `request.cf`; anything else gets the app's answer to an unknown path.
- Config: `INTERNAL_DISPATCH_SECRET` (secret, optional, ≥ 32 characters). `pnpm provision secrets` generates and puts it; the bootstrap writes one into `.dev.vars`.
- `docs/DEPLOY.md` ("Topology", "Data residency", "Secrets model"), `docs/CONCEPTS.md` §5 and the jobs README describe it: it rests on observed placement (the #389 probe), not a documented guarantee, and under Smart Placement before it decides it gains nothing.

## How to apply

- Take the release.
- In `apps/web/src/worker.ts`, import `withInternalDispatch` from `@rocketflare/kit-platform-cloudflare/dispatch` and export `fetch: withInternalDispatch(kit, app.fetch)` in place of `fetch: app.fetch`.
- Add to BOTH tomls, each with its own Worker `name` (production `apps/web/wrangler.toml`: `service = "<app>"`; `apps/web/wrangler.staging.toml`: `service = "<app>-staging"`):

  ```toml
  [[services]]
  binding = "SELF"
  service = "<this toml's name>"
  ```

  Never add an `entrypoint`: placement ignores a named one. Then `pnpm types` and commit `apps/web/worker-configuration.d.ts`.
- Add `INTERNAL_DISPATCH_SECRET=` to `apps/web/.dev.vars.example` (beside `OAUTH_ENCRYPTION_KEY`) and run `pnpm bootstrap` (or put `openssl rand -hex 32` in `apps/web/.dev.vars` by hand).
- Put the secret on each deployed Worker: `pnpm provision secrets staging` and `pnpm provision secrets production` generate and put it. Until a Worker has it, its jobs run in the consumer as before.
- If the tomls still say `[placement] mode = "smart"`, write the region hint (`region = "aws:<region>"`, the previous release's note): under an undecided Smart Placement the relay gains nothing.
- A cron task that needs more than a request's CPU (`[limits] cpu_ms`, 30 s by default) fans its work out through `JOBS_QUEUE`: a relayed tick runs as a request.

## Conflicts to expect

- `apps/web/src/worker.ts`, if the app edited its `fetch` export: wrap whatever it exports in `withInternalDispatch(kit, …)`.

## Verify

- `pnpm test config apps/web/tests/config/wrangler-parity.test.ts apps/web/tests/config/runtime-names.test.ts` passes.
- `TEST_KIT_PACKAGES=kit-platform-cloudflare pnpm test api packages/kit-platform-cloudflare/tests/api/dispatch.test.ts` passes.
- Under `pnpm dev`, a job enqueued by the app (an invitation) logs `jobs: done` from the `dispatch` handler.
- `pnpm gate` passes.
