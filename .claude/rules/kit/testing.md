---
paths:
  - apps/web/tests/**
  - apps/web/vitest.config.ts
  - apps/web/.env.test
  - apps/web/docker-compose.test.yml
  - apps/web/src/plugins/*/tests/**
  - apps/cli/tests/**
  - apps/cli/vitest.config.ts
  - packages/kit-*/src/testing/**
  - packages/*/tests/**
  - packages/kit-contracts/type-tests/**
  - packages/kit-*/src/registry.test-d.ts
  - packages/kit-testkit/src/**
  - packages/kit-testkit/checks/**
  - packages/kit-tools/src/checks/**
  - packages/kit-evals/src/**
  - apps/evals/tests/**
  - apps/evals/vitest.unit.config.ts
---

# Testing Patterns

Vitest in `apps/web` (the commands below are root scripts delegating there), twelve projects (`apps/web/vitest.config.ts`): `api` + `api-isolated` + `api-fixtures` (Node, **real Postgres** on 5433),
`driver` (the driver kit check, `packages/kit-testkit/checks/driver/`, runs the driver seam's
CONFORMANCE suites, `@testkit/conformance/database`, through `openDatabase`; kit-testkit's
README, "Driver conformance"),
`ui` + `ui-isolated` (jsdom + Testing Library), `config` (Node, no database: wrangler parity, env schema, pure
helpers, the driver guard `driver-results.test.ts`, and every
installed plugin's own `src/plugins/*/tests/config/**`), and `kit-only` + `kit-only-ui` +
`kit-only-ui-isolated` (Node and jsdom, no database: `tests/kit-only/**`, the KIT's own tests,
its scaffold pages' among them — see below) + `kit-only-api` (the
kit's own tests of its routes and schema assembly over the test database, `tests/kit-only/api/`),
and `config-isolated`
beside `config`. Each project collects the same folder kind from five places (`testDirs`,
`packages/kit-testkit/src/setup/isolation.ts`): the app's `tests/<kind>`, each plugin's, each app
domain's `tests/<id>/<kind>`, each collected kit package's `packages/<id>/tests/<kind>`, and the
kit checks of that kind (`packages/kit-testkit/checks/<kind>`, the always tier, below). Each
shared-registry project sets `isolate: false`, so no command line carries
`--no-isolate`. The full web suite is two `vitest run`s (`api`, then the rest).

**Where a test lives.** A test of a kit package lives in it, `packages/<id>/tests/{api,ui,config}`
(kit-cli's in `tests/cli`; kit-evals' in `tests/evals`, run by `apps/evals`' unit config), and
runs over the test kit's **fixture app** (`packages/kit-testkit/kit-app/`: the kit's scaffold with
no domain and no plugin) in the package projects
(`packages/kit-testkit/src/setup/pkg-vitest.config.ts`: `pkg-api`, `pkg-ui`, `pkg-config`,
`pkg-cli`… on `<test db>_kit`), never over the checkout's app. A plugin package's tests run in the
app's projects, under the kit's default role matrix (`setup/kit-roles.ts`; `withAppRoleMatrix()`
for one about the app's matrix). It
reaches its own package by a relative path (its private modules included), another package by
name — a public or `internal/` entry, never a private module and never a relative path out — the
test kit by `@rocketflare/kit-testkit/…`, and the fixture app by `@kit-app/<module>` and
`@kit-app/shared/<module>`, never `@/…` or `@rocketflare/shared/…`. Its package's
`devDependencies` name the kit packages it imports beyond the package's own dependencies. The
app's conformance (its composition held to a kit rule: route and role conformance, RLS coverage,
wrangler parity) is the always tier's kit checks. **An app receives no test of the kit's
scaffold**: the kit's tests of its own pages, routes and assembly are kit-only, so a fresh copy's
`apps/*/tests/` holds only its **examples'** tests (listed in their surfaces) and the harness;
`tests/kit-only/app-tests-scope.test.ts` fails any other test file there. An app that changes a
kit page writes its own test of it in its own `tests/` (the kit's test of that page in the release
is a starting point to copy; `/rf-how-do-i` finds it). An
app's test imports the test kit only through its public entries (`@testkit/integration`,
`@testkit/unit`, the conformance suites, `fixtures/`, `setup/`), never `internal/`: the `@testkit`
alias resolves nothing else. Every placement and its
rule is a row of `scripts/lib/test-homes.json` (kit repository only);
`tests/kit-only/test-imports.test.ts` holds the import rule over every test, and holds every file
under `apps/` (source too) to importing no kit-internal module of any package (a shrinking
baseline, `tests/kit-only/fixtures/app-internal-imports-baseline.json`, names each remaining file
with its reason): an app reaches a package through its public entries, the bindings' fakes through
`@rocketflare/kit-testkit/fixtures/bindings`, an agent run step by step through
`fixtures/agent-runs`, scripted models through `fixtures/ai` (`scriptChatClient`,
`scriptDecisions`). A test whose subject is a package's own behaviour moves to that package; the
app keeps the half about its own files.

**Running a package's tests.** Name the suite and the folder: `pnpm test config
packages/kit-tools/tests/config`, `pnpm test api packages/kit-mcp/tests/api` (the test database
must be up), `pnpm test ui packages/kit-ui/tests/ui`, `pnpm test pkg packages/kit-cli/tests/cli`
(a file under a kit package goes to the package projects alone; `pnpm test pkg` runs them all);
kit-evals' with `pnpm --filter @rocketflare/evals test`. In an app, a package's tests are
collected only when asked: add `--kit <folder>` (`kit-mcp`, `plugin-<id>`) to the same command,
`pnpm test --kit kit-mcp api packages/kit-mcp/tests/api` (below).

**Which packages' tests run.** In the kit repository, every package's. In an app's gate, none: an
edited package's neither (`kit:verify` lists a file edited, added or removed, a Markdown file
aside; the line `pnpm test` prints names each with its command). They ran when the kit released
it. The app's gate runs its own tests, its own plugin packages' and the kit checks.

**An agent editing a kit package** (allowed and supported, though not preferred: prefer the public
API or the scaffold, `docs/CONCEPTS.md` §13.3): run `pnpm test --kit <folder>`, and
judge each failure, the change you meant (the kit's test pinned the old behaviour) or a bug in the
edit. Never weaken the kit's test to pass: pin what the edit changed in the app's own tests
(`apps/web/tests/`), which the gate runs. `kit:upgrade` merges the edit; after it, `/rf-upgrade`
runs the package's tests again and walks each failure with the person. One answer,
`@rocketflare/kit-tools/gate/test-tiers` (`testTiers`), decides for everything that collects tests: `testDirs` (so the web projects and
the isolation contract), the cli's and eval app's vitest configs, and the line `pnpm test`,
`pnpm gate` and `pnpm gate --list` print (`packageTests` in `--json`). Static JSON holds a written
form of the repository's kind: the tsconfig `include`s of `apps/{web,cli,evals}` and of
`apps/web/tsconfig.kit-app.json` (the fixture app and the package tests run over it, a program of
its own so an app's types never reach it; the gate's typecheck step runs it, in an app only once a
kit package is edited) name every package's tests in the kit (one `kit-*` glob
per kind) and none in an app, and in an app Biome's
`files.includes` skips every kit and installed plugin package whole.
`packages/kit-testkit/checks/config/test-tiers.test.ts` holds both equal; `node packages/kit-tools/bin/test-tiers.mjs
--write` rewrites them, and the rename writes the app's form when a copy is born.
`pnpm test --kit <id>[,<id>…]|all` (or `TEST_KIT_PACKAGES`, the same switch) adds packages to one
run (`pnpm test --kit kit-mcp`): never written to a file. Over the fixture app they mean the
same in any app. Nothing an app's or a plugin's test needs lives in a package's `tests/`:
shared helpers are the test kit's.

**The kit checks (the always tier).** `packages/kit-testkit/checks/<kind>/` holds harm checks that
run in the kit and in every app, whatever the tiers collect (`testTiers(root).always`,
`alwaysDirs`) and whatever the app's `vitest.config.ts` includes (`pnpm test` runs vitest over the
test kit's `setup/app-vitest.config.ts`, which adds what a project leaves out:
`collectAlwaysTier`, a `⚠ [kit-check] always-tier` line; run web tests through `pnpm test`): `checks/config/`, `checks/driver/` and `checks/api/` (RLS coverage, the roles and
route suites, the units' API prefixes, the schema invariants, the agents' recorded runs and the
middleware-once rule), plus `checks/platform/` (in the `config` projects) only in
an app whose `src/kit.ts` builds a platform other than `cloudflarePlatform` (`platformOf`); the
kit's own platform suites are kit-only (`tests/kit-only/platform/`). A check file is thin (a suite
or a scanner) and reads the app only through the test kit; the app's inputs live in
`apps/web/src/kit-checks.ts` (`defineKitChecks`, read by `kitChecks()` /
`kitCheckInput(key)` from `@rocketflare/kit-testkit/fixtures/kit-checks`), one key per check, each
entry with its reason; a failure an app may excuse names its key, and an entry nothing uses fails.
A check over the kit's choice (an opinion, not harm) fails in the kit and warns in an app through
the test kit's `kitChoice(id, problems)` (`checkSeverity('kit-choice')`); its scanner, if any, is
kit-tools' `src/checks/`, with its rules tested over fixtures in kit-tools' `tests/config/`. Among
the api checks, the middleware-once rule and `timestamptz`/uuid on the app's own tables (the
schema invariants) are kit choices. The web tsconfig includes `checks/**` in the kit and in every app (a
written form `test-tiers.mjs --write` keeps). `pnpm test`, `pnpm gate` and `pnpm gate --list`
print a `kit checks:` line (the folders, their test counts, the inputs read) and a `⚠` line per
file of a check's code the app edited. CONCEPTS §13.6.

**An app test asserts over what the app composes, never over what the kit ships.** A copy may
remove chat or knowledge (`pnpm examples remove feature-chat|feature-knowledge`), so an app test
reads the units from the app: `composedUnits()` / `composes('kit:knowledge')`
(`@rocketflare/kit-testkit/fixtures/composition`, async, usable while a file is collected), or the
unit list a suite is handed. A conformance suite that belongs to a unit says so where it is
defined (`conformance(id, title, body, { unit: KIT_UNIT_IDS.chat })`) and runs only when the unit
is composed; a case inside a suite that needs one more unit wraps itself in `whenComposed(unit, …)`;
the app's test file calls every suite and keeps no list. A seed that writes a unit's table checks
`composes` first (route conformance's `answer` and `restrictTo`). A pin of the kit's own makeup (a
tool by name, the platform-read tables, a core prompt) is a kit-only test: when you loosen an app
test, keep the kit's exact default pinned there (`tests/kit-only/app-tests-composition.test.ts`).
The same holds for a default the app is meant to adjust (theme CSS, fonts, brand, nav labels and
order, roles, copy, example code): an app test checks that the app's pieces AGREE (the toggle and
the CSS name the same themes, a token is declared, a nav item's label is read from `ui/nav.ts`),
never that they still hold the kit's values, and skips with a reason when the app removed the
piece; the exact default is kit-only (`tests/kit-only/kit-look-pins.test.ts`,
`app-config-defaults.test.ts`).

**A package test reads only the test fixture app; a claim about a checkout is kit-only.** Over
the fixture app a package test may pin the kit's defaults (the fixture is the kit's scaffold); it
reads no file outside its package and the test kit, so a test of the checkout's routes, tomls,
ports or tree is a `kit-only` test (`tests/kit-only/package-tests-scope.test.ts` holds the rule). A kit check that fails an app over a number the kit chose or a
default the app changed is a kit defect: fix the check (warn in an app, or move the pin to
`tests/kit-only/`), never the app's number or look (`docs/CONCEPTS.md` §13.6).

**`pnpm test` is the one full test run** (`packages/kit-tools/bin/test.mjs`, the plan in
`packages/kit-tools/src/gate/internal/test-plan.mjs`, unit-tested in `packages/kit-tools/tests/config/gate.test.ts`), and the `test` step of
`pnpm gate`. It prints its target first. On a **local** target (the default) it starts the compose
test Postgres and Neon proxy itself, runs the other packages' suites and the web suite (with the
collected kit packages' tests) under `postgres`, then the `driver` project again under `neon` through the proxy, where the app runs
two drivers (`driverSeam` in `test-tiers.mjs`: each toml's `DATABASE_DRIVER` and the suite's; the
kit always); an app on one skips that pass with a `⚠ [kit-check] driver-seam` note. On a **remote** target
(`TEST_DATABASE_BRANCH` set — see below) it runs the whole web suite under `neon` on that branch,
with no Docker, and says the postgres conformance half was skipped. `GATE_SUITE_DRIVER=neon` runs
the local suite under `neon` instead (kit.yml's backstop; a way to chase a seam hole).

A test of anything the APP ships (its config, its composition: plugins well-formed, the MCP
seam, wrangler parity; its code's pure halves) stays in `config`; the copy's gate is where it earns its keep. Such a test never judges the checkout's own state (tomls, version, provisioning): a
copy's differ by design. Build a fixture
(`packages/kit-tools/tests/config/fixtures/`: the toml snapshots feed the patcher's tests), and put the claim about
THIS checkout in `kit-only`. A package's test (`packages/<id>/tests/`) runs in any app that
asks for it (`pnpm test --kit`) over the fixture app, so it asserts nothing about the checkout —
its look included: a test of the kit's
colours or fonts reads `packages/kit-tools/tests/config/fixtures/kit-look/`, which a `kit-only`
test holds to the kit's own files; such a claim is a `kit-only` test. A test reading a kit file names it by key, `<package>/<subpath>`
(`kitFile`, `readKitFile`, `kitFiles` in `packages/kit-tools/src/repository/kit-files.mjs`), never a computed path.

**The security audit's runner** (`.claude/skills/rf-security/tools/`, `docs/SECURITY-AUDIT.md`) is
tested in `kit-only` by `tests/kit-only/rf-security/`: child-process runs of `audit.mjs` and
`guard-hook.mjs` over a synthetic run in the OS temp directory (`fixture.ts` plays the agents';
`RF_SECURITY_RUNS` points the runs root there), never a real run's files. A confirmed audit
finding, once fixed, lands as a permanent regression test in the `tests/api/security/` folder of
the package it fixes (`packages/kit-core/tests/api/security/`, …), named for the behaviour rather
than the attack.

## Tests run under Node, against the real Hono app

- `app.request(req, env, ctx)` with `env = createTestEnv(overrides)` from kit-platform-cloudflare's `testing/internal/bindings.ts`:
  `DATABASE_URL` from `apps/web/.env.test`, `MemoryKV` as `RATE_LIMIT_KV`, a `RecordingQueue` as
  `JOBS_QUEUE`, a `MemoryR2Bucket` as `FILES`, a `RecordingDurableObjectNamespace` as
  `NOTIFICATIONS_HUB`, a `RecordingAi` as `AI` (deterministic 1024-dim vectors; `respond` overridable),
  no `EMAIL` (as the shipped tomls: `createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: new
  RecordingSendEmail() })` — `sent[]` records, `failWith` rejects),
  a `RecordingWorkflow` as `AGENT_RUN_WORKFLOW` (records `create({ id, params })` and `sendEvent`,
  `setStatus(id, …)` drives `instance.status()`, `terminated[]` records a forced cancel, `get()` of
  an unknown id throws `instance.not_found`, and `failSendEvent` simulates the instance a park
  outlived — retention expired, or `pnpm dev` restarted), and the database for the driver
  `.env.test` selects — under `postgres` (the default) a `HYPERDRIVE` stub whose `connectionString`
  is the test URL, under `neon` NO `HYPERDRIVE` (a deployed `neon` Worker has none) plus
  `DATABASE_DRIVER` / `NEON_LOCAL_PROXY`; `ctx = createExecutionContext()` collects `waitUntil`
  promises so a test can `await waitOnExecutionContext(ctx)` before asserting side effects
- Reach the stubs through **`stubs(env)`** → `{ kv, queue, files, hub, ai, workflow }`: `queue.messages`
  (what a route enqueued — `[{ body, options }]`), `files.objects` (key → stored bytes/metadata),
  `hub.broadcasts` (`[{ tenantId, args: [method, ...args] }]` — every RPC call on any stub, e.g.
  `['broadcast', event]`; the stub's `fetch` answers 501), `kv.store`, `ai.runs` (`[{ model, inputs }]`),
  `workflow.created` (`[{ id, params }]`) + `workflow.setStatus(id, { status })`. `createTestEnv({
  JOBS_QUEUE: undefined })` / `{ FILES: undefined }` / `{ NOTIFICATIONS_HUB: undefined }` /
  `{ AGENT_RUN_WORKFLOW: undefined }` / `{ AI: undefined }` exercise the missing-binding branches
  (throws / 503 / no-op / 503 `agent_runs_not_configured` / next embeddings tier)
- **Flags in a test.** `createTestEnv()` ships NO feature (it does not read `FEATURES_ENABLED`
  from `.env.test`, and `request()` with no `env` uses a fresh one), so every route behind an
  `environmentGated` flag is a 404 `feature_disabled` by default — the dark deployment, which is
  what a test of the gate wants. To ship it, pass the env: `request(path, init, { env:
  createTestEnv({ FEATURES_ENABLED: 'accounts' }) })`, both from `@testkit/integration` (as the
  kit's `mcpTestEnv()` does for `mcp`); a file whose routes all need it holds one `const env = ()
  => createTestEnv({ FEATURES_ENABLED: '…' })` and passes it everywhere. Layer 1 wins outright, so
  no override can stand in for it. A flag that is NOT environment-gated (or one already shipped)
  is turned on or off for one organisation with `setTestFeature(db, key, tenantId, enabled,
  byUserId)` (`@rocketflare/kit-testkit/fixtures/auth`), the global admin's override. A role the
  app runs ahead of rollout (`aheadOfRollout`, CONCEPTS §15) sees an `off` flag: a package test
  that expects one absent for a role asks `runsAheadOfRolloutIn(contracts.roles, role)` first
  (a route suite asks `runsAheadOfRollout(host, role)`, and shows a flag off to the cohort
  through the organisation's override, which outranks it)
- `cloudflare:workers` is aliased to kit-platform-cloudflare's `testing/internal/cloudflare-workers.ts` (stub `DurableObject`,
  `WorkflowEntrypoint`, plus `createFakeWorkflowStep(options)` → `{ step, calls, waits, names }` —
  runs each `step.do` callback inline and records `{ name, config? }`; `waitForEvent` is a RECORDER,
  not a throw, with an `events[]` payload queue, an `onWait` hook (the stand-in for a person clicking
  Approve: it must flip the row BEFORE the wait resolves) and a `FakeWorkflowTimeoutError`
  for the expiry path. `names` is every step name in order, because the one property no fake can
  check is that they are DISTINCT per round) so worker modules import under Node
- `packages/kit-testkit/src/fixtures/request.ts` `request()` / `json()` drive the app through every middleware with a
  per-file random client IP (rate-limit isolation); `packages/kit-testkit/src/fixtures/auth.ts` factories
  (`createTestUser`, `createTestTenant`, `linkUserToTenant`, `createTestTenantWithUser`,
  `createTestSession` → cookie value, `createTestApiKey` → plaintext) use `uniqueId()` suffixes —
  slug-safe (`[a-z0-9]+-[a-z0-9]+`), so a factory tenant's slug passes `SLUG_RE` in a request;
  `inject('seed')` gives the run's seeded owner/tenant/API key/session (`TestSeed`)
- No `@cloudflare/vitest-pool-workers`: it cannot reach a real Postgres through Hyperdrive

## Database discipline

- **Each checkout has its own test database** on the shared :5433 server:
  `<.env.test's database>_<8 hex of SHA-256(realpath of the checkout)>`, chosen in
  `vitest.config.ts` (`packages/kit-tools/src/gate/test-db.mjs`) and created by global setup on first use, so a
  worktree's run never truncates another checkout's tables. Never hard-code `rocketflare_test` in
  a test: read `DATABASE_URL`. `pnpm test:db:prune` drops the databases of removed checkouts.
  A copy that moved its test server may take the port from the environment in both files
  (`${TEST_DB_PORT:-5435}` in `docker-compose.test.yml` and in `.env.test`'s `DATABASE_URL`):
  the runner's readers expand it as Compose and dotenv do (`expandVars`, `envTestDatabaseUrl`)
- `packages/kit-testkit/src/setup/setup.ts` (globalSetup, memoised on `globalThis` because two projects share it):
  this checkout's database (created if new) → roles → migrate → grants → **truncate once** → seed one user/tenant/API key exposed via `provide()`/`inject()`.
  A failure there (no `.env.test` loaded, a migration Postgres refuses) is printed as itself by
  `packages/kit-testkit/src/startup-error.ts`, not as Vite's `code.charCodeAt is not a function`
- Tests never truncate per file. Create what you need with unique data and let it stay; the schema
  is designed for parallel files. If a test genuinely needs an empty table, it is `// @vitest-isolate`
- A cross-tenant cron task under test (a prune, a sweep) also acts on OTHER files' rows. Assert only
  on your own rows; and where the outcome depends on the caller's stubs (`runSweepLostRuns` asks the
  file's own Workflow stub), hold `itSweeps`/`withSweepLock` (`packages/kit-testkit/src/internal/sweeps.ts`) from the
  backdate to the last assertion
- `packages/kit-testkit/src/fixtures/db.ts` `safetyCheck()` refuses to run unless `NODE_ENV=test` and `DATABASE_URL`'s
  host is local, and a local `DATABASE_URL` / `APP_DATABASE_URL` names a test database (`test`,
  `…_test` or a checkout's `…_test_<8 hex>`: the dev database is local too). Never point tests at Neon, except `pnpm test` on a throwaway gate branch, which
  needs `TEST_DATABASE_BRANCH=gate-<short>-<attempt>` and `TEST_DATABASE_ENDPOINT` = the URL's
  `ep-…` id (rules and reasons: `packages/kit-testkit/src/internal/db-safety.ts`, unit-tested in
  `packages/kit-testkit/tests/config/db-safety.test.ts`). The runner sets `TEST_DATABASE_EPHEMERAL=1` for that target;
  it runs 2 forks, and a test needing TCP or a superuser skips itself with
  `isEphemeralTestRun(process.env)` and a stated reason (`db-roles.test.ts`)
- **Time limits scale with the target, never per test.** `vitest.config.ts` multiplies the base
  limits (`BASE_TEST_TIMEOUT_MS` 20 s, `BASE_HOOK_TIMEOUT_MS` 30 s, `BASE_TEARDOWN_TIMEOUT_MS` 10 s, and `BASE_ASYNC_UTIL_TIMEOUT_MS` 5 s for Testing Library's `findBy…`/`waitFor`,
  room for a busy machine, not a tripwire: a test taking over 1 s alone on an idle machine is
  waiting on something, and that is the defect) by one latency factor
  (`packages/kit-testkit/src/setup/latency.ts`): 1 locally under `postgres`, 4 under `neon` through
  the proxy, 12 on a real Neon branch. `TEST_LATENCY_FACTOR` raises it (never lowers it) on a slow
  machine (a sandbox running a test by hand); anything but a positive number throws. No test carries a numeric budget of its own: a test that is slow only on a slow link is
  walking to a limit query by query, so it LOWERS that limit — `runStreamBody`'s injectable
  `maxMs` and `idleCapMs`, `AgentRunWorkflow.maxInterruptRounds`, `waitForDatabase`'s
  `retryDelayMs` — and asserts the behaviour at it. A loop of independent requests or reads (a
  matrix over roles and rows) sends them together and asserts after; one insert per table seeds
  many rows. The one
  project-level exception is `config` and `kit-only` (`PROCESS_TEST_TIMEOUT`, 60 s × the factor, hooks too):
  they drive the kit's tooling end to end through child processes, which slow with CPU load, not
  with a database link. This is a guide, not a law: a test whose cost grows with the size of the
  APP, not the link (a CLI walk over the whole checkout: `plugin-lib.test.ts`'s
  `WHOLE_CHECKOUT_TIMEOUT`), may carry one named budget, with its measured reason beside it and
  still raised by `TEST_LATENCY_FACTOR`. A scan that reads every source file (the config guards:
  `node-apis`, `unscoped-allowlist`, `shared-imports`…) takes `scanTimeout(<files read>, process.env)`
  from `@rocketflare/kit-testkit/setup/latency`: a fixed part plus a part per file, times the
  factor, so a large app or a slow runner never fails on time. Prefer making the walk once (share
  its result) to raising the budget
- Per-file `packages/kit-testkit/src/setup/api-setup.ts` closes clients after each file (connection budget: forks × pools)
  and installs the **network guard** (`packages/kit-testkit/src/setup/network-guard.ts`): an api test never reaches
  the internet — a request to anything but loopback / `localhost` / `*.localtest.me` rejects AT ONCE
  with `OutboundNetworkError` naming the URL. A test that needs a provider's answer runs a local
  `node:http` server on 127.0.0.1 (`security/ai-config-stored-credential.test.ts`) or injects
  `fetch`. A row on a vendor's DEFAULT endpoint is a real call: give it a local `baseUrl`. A test
  that takes seconds is waiting on something — a timeout, a retry backoff, a lock — not slow
- **Both drivers, one seam.** `.env.test` sets `DATABASE_DRIVER=postgres`, so the narrow
  scripts and the suite run postgres.js; `pnpm test` then runs the `driver` project under `neon`
  through the proxy on :4433 (compose profile `neon`) where the app runs both drivers. App code does not branch on the driver, so
  the conformance pass proves the deployed path (`packages/kit-core/src/db/README.md`). Fixture
  handles (`setupTestDatabase` → `getScriptDatabase(url, env, schema)`) follow the same var and
  use the WebSocket pool under `neon`; the request path is neon-http, as deployed. A raw result is
  read with `rows()` / `affected()` in tests too

## The `// @vitest-isolate` marker

`api` shares one module registry per worker; `api-isolated` gives each file a fresh one. A file
that evaluates a module under a fake (`vi.mock`, `vi.doMock`) or drops the registry
(`vi.resetModules`) must carry the marker on its FIRST line, **exactly**, with nothing after it;
the reason goes on line 2:

```ts
// @vitest-isolate
// Mocks the plugin barrels, so this file needs its own module registry.
```

A file that runs the fixture agents (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) carries
`// @vitest-fixture-agents` on its first line instead, and mocks nothing: it runs in
`api-fixtures`, a shared registry whose setup (`tests/api-fixtures-setup.ts`) installs the fixture
plugin into the real barrels once per worker, before `tests/test-app.ts` (first in every project's
setup, as the shell's: the test kit imports nothing of the app's, `provideTestApp` hands it in) — `agentKeySchema` accepts the
keys `AGENT_KEYS` held at import, so the fixture must be there first.

Spies and stubs need no marker. Vitest restores every `vi.spyOn` spy (on `globalThis.fetch`
included) after each file even in a shared registry, and the per-file setups (`packages/kit-testkit/src/setup/api-setup.ts`,
`tests/ui/setup.ts`, `tests/config/setup.ts`) run `vi.unstubAllGlobals()` and `vi.unstubAllEnvs()`.
Prefer a seam to a module mock — in ui tests too: `overrideHardNavigateForTests` (`@rocketflare/kit-ui/navigation/navigation`, restored by `tests/ui/setup.ts`) records full-page navigations, and `SettingsLayout` takes a `plugins` prop for fixture tabs. `overrideResolveChatForTests` (a fake chat client) is reset by
`api-setup.ts` after each file, so a file using it shares the registry.

`isMarkedIsolated` (`packages/kit-testkit/src/setup/isolation.ts`) compares the trimmed first line to
`// @vitest-isolate` — `// @vitest-isolate — mocks a module` does NOT match, and `vitest.config.ts`
then places the file in the shared `api` project. Forgetting it does not fail in your file; it hands
the fake to whatever runs next in that worker. `packages/kit-testkit/checks/config/isolation-contract.test.ts`
walks the same directories as `vitest.config.ts` (`testDirs`: `tests/api` and every installed
plugin's `src/plugins/<id>/tests/api`) and catches a missing or malformed marker when its heuristic
(`vi.mock|doMock|resetModules`) matches the file. What it cannot see is module-level state a test
mutates: a registry entry added (`FEATURE_FLAGS`, `AGENTS`), a fake factory left set. Restore it in
`afterAll` (`feature-flags.test.ts`, `seed-features.test.ts`), or mark the file.

**`ui` is split the same way, but by the heuristic itself.** `ui` shares a registry
(`isolate: false` in its project config); a ui file goes to `ui-isolated` when it carries the
marker OR the heuristic matches it (`uiNeedsIsolation`). No marker is needed, because a plugin's ui
tests live in its package (`packages/plugin-<id>/tests/ui`), which the plugin's author writes, and a
host must not break the day a plugin ships an unmarked one. Under the shared registry the app's module-level state outlives a file, so
`tests/ui/setup.ts` resets the singletons after each test (`queryClient`, the toast and websocket
stores) and unstubs globals after each file. A new module-level store gets a reset line there.
`config` and `config-isolated` split the same way. A file may import a plugin's own module first:
a plugin imports kit packages only, never the app's barrels.
The shared projects (`api`, `api-fixtures`, `config`) load the app in a setup file before each
file's imports (`tests/shared-setup.ts`; none of their files mocks a module); in an isolated
project a file that imports a plugin's module has the app loaded after its imports
(`tests/test-app.ts`).

## Background work, API tests and plugin tests

Testing the queue consumer, cron, workflows, agent runs, producers and uploads, and what every API
test file includes: `.claude/rules/kit/testing-api.md`, loaded with any api test. What a plugin
tests and how it reaches the harness (`@testkit`): `.claude/rules/kit/testing-plugins.md`, loaded
with a plugin's tests and the host's plugin suite.

## UI tests

`apps/web/tests/ui/setup.ts` (jest-dom). `renderWithProviders()` gives QueryClient + Auth + Ability + Router.
The `ui` project resolves with Vite's `defaultClientConditions`, as the browser bundle does: without them `react-router` loads as CommonJS and an ESM importer (`react-router-dom`, which plugins still use) gets a second copy with its own context — the kit's `router-instance` test holds it.
Shallow component tests; mock `fetch` where needed, no MSW. The `contrast` kit check (`packages/kit-testkit/checks/config/`) checks the design tokens (a pair below its floor warns in an app; strict kit-only).
Polling hooks (`agents-page`, `run-page`, `documents-page`): test the pure decision
(`runPollInterval(status)` over `runOwesAnswer`, so a parked run polls NEVER), not `refetchInterval`
with fake timers; `run-page` mounts inside `WebSocketProvider` with the `FakeSocket` to prove an
`entity.changed { entity: 'agent-run' }` nudge refetches — and that it does NOT wipe
`['agent-run-agui']`, which the stream owns. `run-stream` covers the read-stream client. Streaming (`chat-page.test.tsx`, `sse.test.ts`): `@rocketflare/kit-testkit/fixtures/sse` builds fake
`text/event-stream` `Response`s in the server's AG-UI framing — `data:` only, no `event:` line —
(`aguiRun({ text, tools, unterminated })` for a whole turn, `sseResponse(frames)`,
`streamResponse` for arbitrary chunk boundaries, `hangingSseResponse` for the Stop button); assert with `waitFor`, not `findBy` — bubbles
remount when the optimistic id becomes the persisted one. Pure parsers (`chunking.test.ts`,
`permissions.test.ts` — the compile over the app's roles; which role tests an app runs is
`docs/ROLES.md` §8) live in the `config` project, as do every installed plugin's own
`tests/config/**` — the analytics plugin's `all-templates.test.ts` is the pattern: a pure structural
check over a registry, with no database, that would otherwise only fail at runtime in somebody's
tenant.

## Evals are not tests

Quality of real model output is measured by `pnpm eval` in `apps/evals` (vitest-evals on vitest 4,
`docs/EVALS.md`), never by these suites: a test asserts behaviour with a `FakeChatClient` and must
be deterministic, and an eval scores a real model and is allowed to vary. The eval KIT's own pure
parts (scorers, transcripts, datasets, the compare) are unit-tested in `apps/evals/tests` and do
run in `pnpm test`. `packages/kit-agents/tests/api/feedback.test.ts` covers the thumbs and the export (tenant-scoped,
admin+) and that `withEvalScope` tags spans.

## Commands

`pnpm test` (every package; it starts the test database itself — see above), or `pnpm gate` for the
whole pre-commit gate. The inner loop is `pnpm test <suite…> [file…]`: `api`, `ui`, `config`,
`driver`, `pkg` (the kit packages' tests over the fixture app) and (the kit only) `kit-only`. Each suite is its shared and isolated projects together, run
under `postgres` with the database expected up (`pnpm test:db:up`, or any earlier `pnpm test`),
and a file path or a name filter narrows it (`pnpm test api tests/api/agent-runs.test.ts`: a path is from `apps/web`).
`pnpm test web` is the full web plan without the other packages. The `apps/web` `test:*` scripts
(`pnpm web test:api` and the rest) are one-line aliases for these.

**After a failure, re-run only what failed.** A full `pnpm test` (and `pnpm test web`) records the
failed test files of each step in `.test-results/last-failed.json` (git-ignored, this checkout's
own, replaced by every full run). `pnpm test --failed` runs exactly those files, each in its own
step's projects and driver, with the recorded `TEST_KIT_PACKAGES`; a step that failed outside
any file (a crash) or that the run never reached runs whole; nothing failed, it runs nothing.
It records in turn, so repeat it until it passes, then run the full gate before a push.
`pnpm gate --failed` is the gate with its test step as `pnpm test --failed`. The inner loop and
`--changed` leave the record alone. The record's logic: `packages/kit-tools/src/gate/test-record.mjs`.

**Each step's fixed cost is said.** A full run ends with each step's time split three ways:
`startup` (vitest and its config, evaluated once per project), `setup` (global setup, the
workers, the first imports) and `files`. A startup of more than a second or two means the config
does work per evaluation: `testDirs` reads the tiers without the app's edits (`testTiers(root,
{ edits: false })`) because hashing every package file there cost an app ~17 s a step.

**A full run over a list.** `TEST_FILES_FROM=<file> pnpm test` (or `… pnpm gate`) runs the other
packages, then only the web test files the file names, one repo-relative path or glob a line
(`#` comments allowed), each in its own project, the database started only when one needs it. A
line that matches no collected test fails the run.

**One heavy run at a time.** Every checkout on a machine shares the test Postgres and Neon proxy
on the same ports, and two full runs at once push each other into hook and test time limits.
`pnpm test` takes a lock (a file in the OS temp folder, keyed by the test Postgres port, holding
the pid and checkout) before a run that starts the servers or runs a whole suite; a second run
waits, naming the holder, and takes over a lock whose pid is dead. A run narrowed to files does
not wait. `--no-wait` fails instead of waiting; `RF_TEST_LOCK=off` runs alongside. A holder's own
children (the gate's `pnpm test`) pass through (`packages/kit-tools/src/gate/test-lock.mjs`). The project lists live in
`packages/kit-tools/src/gate/internal/test-plan.mjs` (`SUITES`), never in a `package.json`, so a new project changes no
script. `pnpm test:coverage`. `REQUIRE_PROVISIONED=1 pnpm --filter @rocketflare/web test:config` is what CI runs
before a deploy.

## CLI tests (`apps/cli/tests`)

Plain vitest, Node, no database. Test commands in-process through their exported functions with a
`CommandContext` carrying a fake `fetch`, a no-op `open`, a memory output and a temp `ROCKETFLARE_CONFIG_DIR`;
never touch the real `~/.rocketflare`. Assert `CliError.exitCode` and `--json` output shape (parsed with the
`@rocketflare/shared` schema), never chalk-coloured text (`.claude/rules/kit/cli.md`).

## Kit tests beside plugins and examples

- **A structural check must read comment-free code, or it validates prose.** The rule is for anyone
  writing one, because the failure mode is invisible — a green check that proves nothing (a class
  named only in a comment once satisfied `workerExports`). `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`'s checks
  parse with the TypeScript AST (`typescript6`, never `typescript`) and require a real DECLARATION
  (`declaresProperty`) rather than a mention; the regex checks run `stripComments` first; a new
  check should parse
- **A kit test must not borrow a plugin's keys.** `packages/kit-core/tests/config/features.test.ts` and
  `packages/kit-core/tests/api/feature-flags.test.ts` register their own fixture flag now: the kit ships none,
  `feature_flags.key` is platform state with `tenant_feature_overrides` cascading off it, and two
  files resetting one key delete each other's rows across tenants. The API one adds the key in
  `beforeAll` and removes it in `afterAll`, so it can share the registry. For the same reason an
  assertion that
  pinned the exact agent-tool list is a PREFIX assertion — a plugin's tools are appended after the
  kit's three
- **A core test must not borrow an EXAMPLE agent either** (`summarize-text`, `research-topic`,
  `triage-research` — `kind: "example"` surfaces an app deletes). It uses the fixture agents in
  `packages/kit-testkit/src/fixtures/fixture-agents.ts` (`FIXTURE_AGENT` takes `{ text }`, `FIXTURE_AGENT_B`
  `{ topic }`), registered through the plugin seam: an api file starts with
  `// @vitest-fixture-agents` and runs in `api-fixtures`, whose setup puts them in the barrels; a
  UI test mocks the shared barrel (`withFixtureShared`), and a test storing a key as an opaque
  string needs neither. The core route and runtime tests (`agent-run-routes`, `agent-run-runtime`)
  run on the fixture agent; the example's own files test only what is the example's. A test of an example's own behaviour is listed in that surface's
  `paths`; `tests/kit-only/example-surfaces.test.ts` fails a test outside the surface that names
  the key or imports one of its files. `packages/kit-testkit/src/setup/api-setup.ts` imports `@rocketflare/kit-core/db/client` inside its hook
  for this reason: a static import there evaluates the barrels before the test's `vi.mock` exists
- **A fixture server plugin without a mock.** `withServerPlugins(fixtures, { replace? })`
  (`packages/kit-testkit/src/fixtures/server-plugins.ts`) splices fixtures into the real `serverPlugins` for one file
  and restores it after, so the file shares the `api` registry (`plugin-tools`, `mcp-plugin-tools`,
  `plugin-tenant-status-hook`, kit-ai's `packages/kit-ai/tests/api/security/chat-approval-gates.test.ts`). Only consumers that read the barrel
  at CALL time see a fixture — the tool builder, the MCP listing, the tenant hooks, job and cron
  dispatch; a read at app build (mounts) or memoised (agents) needs the mock
