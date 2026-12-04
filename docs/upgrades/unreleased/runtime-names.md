---
breaking: false
migrations: []
areas: [api, cli, config, rename, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The server derives its jobs queue and API-key prefix from a new `APP_SLUG` (the app's `src/brand.ts` `slug`), the CLI takes its names from `cli.ts`, and the rename keeps the kit's own names.

- `APP_SLUG` is a new core config key with no kit default: `src/config.ts` passes `BRAND.slug` to `coreConfig`, beside `APP_NAME` and `EMAIL_FROM`, which now default from `BRAND.name`. It must be lowercase letters, digits and hyphens.
- `packages/kit-core/src/jobs/internal/producer.ts`: `JOBS_QUEUE_NAME_PREFIX` is gone; `jobsQueuePrefix(cfg)` is `<APP_SLUG>-jobs` and `isJobsQueue(name, cfg)` takes the config.
- `packages/kit-core/src/crypto/internal/hash.ts`: `API_KEY_PREFIX` and `API_KEY_PREFIX_LENGTH` are gone; `apiKeyPrefix(cfg)` is `<snake APP_SLUG>_`, `generateApiKey(prefix)` takes it, and the stored handle is that prefix and `API_KEY_HANDLE_CHARS` (8) more. `mintApiKey(db, cfg, input)`, `createApiKeyAs` and `confirmCliLogin` take `cfg`. Existing keys keep working: a key is verified by its hash.
- `apps/cli`: `ENV_PREFIX`, `CONFIG_DIR_NAME`, `ENV`, `REDACTED_KEY_CHARS`, `BIN_NAME` and `src/utils/brand.ts` are gone. `src/cli-names.ts` declares `CliNames` and `envNames`; `cli.ts` holds the app's `NAMES` literal and passes it to `createContext({ names, … })`, and every `CommandContext` carries `names`. `createConfigStore`, `resolveConfigDir`, `redactKey` and `redactConfig` take the names, `createApiClient` takes `bin` and an optional `urlEnv`, and `startCallbackServer` takes `bin`. `requireClient` and `publicClient` read `ctx.binName`, so a context a plugin's test builds by hand without `names` still gets a client. A key is shown as the prefix and 4 more.
- `packages/kit-tools/src/setup/internal/rename-lib.mjs`: `KIT.fixed` adds the kit's name (`KIT_NAME`, new in `@rocketflare/shared/kit/name`), the signed-state HKDF label, the eval targets, the skill eval's opening sentence and the tooling switches; `KIT.fixedPatterns` keeps the `rocketflare.<x>` span attributes and Symbols. The rename writes `slug` into `src/brand.ts` and its careful row (a) checks the CLI's `NAMES` instead of rewriting the two handle constants.
- The RLS role, the test-database stamp and the demo seed's salt are still renamed with the app. The test env's fallback name and database are neutral (`Test App`, `app_test`).

## How to apply

- Add `slug: '<slug>',` as the first field of `BRAND` in `apps/web/src/brand.ts` (the slug the copy was renamed to, as in `.rocketflare.json` `app.slug`), and pass `APP_SLUG: BRAND.slug, APP_NAME: BRAND.name, EMAIL_FROM: \`${BRAND.name} <noreply@example.com>\`` to `coreConfig` in `src/config.ts`.
- Check that both tomls' `JOBS_QUEUE` producer and consumer queue names start `<slug>-jobs`; they do in every copy the rename made.
- Take the kit's `services/jobs.ts`, `utils/core/hash.ts`, `auth/api-keys.ts`, `auth/cli-login.ts`, `services/api-keys.ts`, `routes/keys.ts`, `routes/auth/cli.ts`, `platform/cloudflare/queue.ts`, `kit-config/core.ts` and `packages/kit-tools/src/seed/seed.ts`, and pass `appSlug: BRAND.slug` from `scripts/seed.ts`.
- Take the kit's `apps/cli/src` changes, then set the `NAMES` literal in `apps/cli/src/cli.ts` to the copy's names: `bin` the `package.json` `bin` key, `envPrefix` the copy's env prefix (`MY_APP`), `configDir` its config directory (`.my-app`), `apiKeyPrefix` `<snake>_`. Copy them from the `ENV_PREFIX` and `CONFIG_DIR_NAME` the copy's `src/config.ts` held, so an existing login and exported variables keep working.
- Where the copy's own code called `generateApiKey()`, `isJobsQueue(name)` or `mintApiKey(db, input)`, pass the prefix or the config; where it called `createApiClient`, pass `bin` (and `urlEnv`); where it read `ctx.binName` it still can. A `CommandContext` or `ContextOptions` the copy builds itself gains `names`.
- A copy made before this release keeps its translated span attributes (`<slug>.*`), signed-state label (`<slug>:signed-state:v1`) and eval target names until it replants; leave them, and the kit's `rename-lib` changes, alone in a copy.

## Conflicts to expect

- `apps/web/src/brand.ts` → the kit adds `slug: 'rocketflare'` → keep the copy's values and set `slug` to the copy's slug.
- `apps/cli/src/cli.ts` → the kit adds the `NAMES` literal with the kit's names → the translated diff carries the copy's names already; keep them.
- `packages/kit-core/src/observability/otlp-fetch.ts`, `packages/shared/src/plugins/types.ts` → the kit reads `KIT_NAME`, a fixed name → in a copy not yet replanted, keep the copy's literal (`'<slug>'`) until the replant.

## Verify

- `pnpm test config apps/web/tests/config/runtime-names.test.ts` passes: the queue names match the slug, and keys start `<snake>_`.
- `pnpm test` for `apps/cli` passes, and `pnpm cli --help` names the copy's command and env variables.
- `pnpm gate` passes.
