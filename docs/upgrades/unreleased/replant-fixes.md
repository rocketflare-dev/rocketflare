---
breaking: false
migrations: []
areas: [config, api, docs, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./checks#KIT_CHECK_KEYS
    change: compatible
  - row: kit-platform-cloudflare/./database#cloudflareDatabase
    change: compatible
  - row: kit-testkit/./fixtures/plugins#installedPluginTomlIssues
    change: compatible
---

## What changed

An app that never provisions an environment names it in `kit-checks.ts`, `cloudflareDatabase` passes a tracing vendor's `instrument` through, and four tools a replanted copy met read what a copy holds rather than what the kit assumed.

- New kit-checks key `unprovisionedEnvironments` (`production` or `staging`, with the reason): under `REQUIRE_PROVISIONED=1` the wrangler-parity check lets that environment's toml keep its `<PLACEHOLDER>` ids, plugin KV ids included, and still demands every other declaration of it. An entry naming no environment, or whose toml holds no placeholder any more, fails.
- `installedPluginTomlIssues(repoRoot, { requireProvisioned, unprovisioned })` takes the environments to excuse.
- `cloudflareDatabase(env, config, schema, { instrument })`: an optional fourth argument (`CloudflareDatabaseOptions`) hands `instrument` to `openDatabase`, so an app wiring its own tracing vendor's SQL instrumentation keeps the Cloudflare opener and the Hyperdrive URL.
- `pnpm dev:db:up --neon` never takes the test Neon proxy's port: it reads that port from `apps/web/docker-compose.test.yml`, as the test runner does, where it skipped a hard-coded :4433.
- `pnpm plugin convert` reads a 0.x `requires.plugins` entry written as an object, `{ id, minVersion }`, as the plugin it names. It read every such entry as `[object Object]`, so a required peer's tables were reported as an optional read.
- The replant names the 1.x forms of `recordActivity` (`recordActivityAs(db, input, actor)`), `dispatchScheduled` (`runCron` from the test kit) and a hand-built `email.send` payload (`queueEmail`).

## How to apply

- An app that deploys one environment only and runs `REQUIRE_PROVISIONED=1` before a deploy: name the other under `unprovisionedEnvironments` in `apps/web/src/kit-checks.ts` with its reason (`staging: 'production only: no staging is provisioned'`), and delete any test of its own that excused that toml's placeholders. <!-- applies: info -->
- An app that opens its database with `openDatabase(cloudflareDatabaseEnv(env, config), schema, { instrument })` in `src/kit.ts` may write `cloudflareDatabase(env, config, schema, { instrument })` instead. <!-- applies: grep apps/web/src/kit.ts cloudflareDatabaseEnv\( -->

## Conflicts to expect

None.

## Verify

- `pnpm test config wrangler-parity` passes, and with `REQUIRE_PROVISIONED=1` on an app that names an unprovisioned environment.
- `pnpm gate` passes.
