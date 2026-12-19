# @rocketflare/kit-testkit

What tests are written against: the two front doors a test imports (`@testkit/integration`, the
harness over a real database and the real app; `@testkit/unit`, builders for the plugin context
family), the conformance suites an app runs over its own composition, the fixtures the app's own
tests build on, and the files vitest runs around the tests.

**Not here:** the app under test. The test kit never imports the app: the app hands it in through
`provideTestApp` (`apps/web/tests/test-app.ts`), with its kit, its units, its schema and its UI
harness (`apps/web/tests/ui/helpers/renderWithProviders.tsx`, which renders with the app's own
providers). The app's tests themselves stay in `apps/web/tests/`, and a plugin's beside its code.

## Where it sits

Imports: `@rocketflare/kit-agents`, `@rocketflare/kit-ai`, `@rocketflare/kit-cli` (the CLI
fixture, `fixtures/cli`), `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-mcp`, `@rocketflare/kit-platform-cloudflare`,
`@rocketflare/kit-sdk`, `@rocketflare/kit-tools`, `@rocketflare/kit-ui`.

Imported by: `@rocketflare/kit-evals` (the database and the app under test). The app's tests
import it by name, and a plugin's tests through the `@testkit/*` alias, which resolves only this
package's public entries (`integration`, `unit`, `conformance/…`, `fixtures/…`, `setup/…`:
`apps/web/tsconfig.json`, `apps/web/vitest.config.ts`) and is never in the production build's
resolver. `@testkit/internal/…` resolves to nothing, and plugin check refuses it.

Its kit-internal edges, deliberate and the only ones: it imports the Cloudflare package's binding
fakes (`@rocketflare/kit-platform-cloudflare/testing/internal/bindings` and
`…/cloudflare-workers`) and the invocation context (`…/internal/invocation`), each a kit-internal
entry of that package, and re-exports the fakes an app's test needs from `fixtures/bindings`,
`unit` and `integration` (the agent Workflow class builder and its fake step, a direct upload, the
tools a run is offered, the declined-ask error a swapped agent body throws); and it reads the engine internals its public fixtures wrap (the agent run steps and
readers, the model overrides, the knowledge search, the span store, the feature overrides, the
plugin manifest readers). An app's test reaches those only through the fixtures below.

The test kit runs under vitest in Node. Nothing a Worker or a browser bundle loads imports it.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the two front doors a test imports (`integration`, `unit`), the register of real database handles they hand out, and the UI assembly with no app that `integration` offers |
| `conformance/` | the suites an app runs over its own composition: the database driver, the role matrix, the units’ hooks |
| `fixtures/` | what the app’s own tests build on: the app under test and the units it composes, the database, the Worker bindings’ fakes, sign-in, roles, the platform, requests, AI doubles, plugins, MCP, knowledge facts, the fixture agents and events, the UI fixtures |
| `internal/` | what the kit's own tests share and an app's do not: agent runs and their directory stub, the database safety rules, events, OAuth, pins, sweeps, uploads, the WebSocket relay |
| `setup/` | what vitest runs around the tests: the global and per-file setup, which files share a registry, the latency factor, the network guard |

Beside `src/`, `checks/` holds the kit checks: test files every app's gate collects with no file
of its own (the always tier, below), one folder per web project kind (`api/`, `driver/`;
`platform/` only where the app builds its own platform).

Inside `conformance/`, `platform/` holds one suite per platform capability, run over the app's
platform, and `routes/` one suite per route contract, run over the app's routes, with their host.
`database-host.ts` is the database the driver checks hand their suites, and `platform-app.ts` the
platform suites over an app's own platform. The api checks' bodies sit beside them:
`rls-coverage.ts`, `schema-invariants.ts`, `agent-recordings.ts`, the roles suite's host
`roles-host.ts` and the route suites' `routes/app-host.ts`.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder: the front
  doors (`@rocketflare/kit-testkit/integration`, `@rocketflare/kit-testkit/unit`), every
  conformance suite, every fixture (`@rocketflare/kit-testkit/fixtures/db`) and the setup files the
  app's vitest config names (`@rocketflare/kit-testkit/setup/setup`). A plugin imports the front
  doors only, as `@testkit/integration` and `@testkit/unit`.
- **Kit-internal:** listed in `exports` under `internal/`. The kit's own tests import them
  (`@rocketflare/kit-testkit/internal/agent-directory`); an app's tests do not.
- **Private:** not listed: `real-db.ts`, `kit-ui.ts` and `startup-error.ts`, reached through the
  front doors and the setup files.

## How it works

`apps/web/tests/test-app.ts` calls `provideTestApp(loader, { wanted })` once; every fixture that
needs the app reads it through `testApp()` (`fixtures/test-app.ts`): the kit and its platform, the
units, the schema, the entry points. The setup files load it in a `beforeAll`, after a file's
imports and `vi.mock` calls, when a test kit module the file imported reads it or the app's
`wanted` says one of its own modules does (its plugin API, which a plugin's test may import with
no test kit module at all). The app's shared-registry projects load it before each file instead
(`apps/web/tests/shared-setup.ts`). The UI harness is handed in the same way and loaded lazily
(`testAppUi()`), so a test that renders calls `renderWithProviders` in a hook or a test, never at
module scope.

`fixtures/db.ts` creates the checkout's own test database on first use and migrates it; every
handle it gives out is recorded (`real-db.ts`), and `@testkit/unit`'s builders refuse a database
handle the harness did not give out, so a test that touches data runs on real Postgres.
`@testkit/unit` builds its contexts on the app's platform (`testApp().kit.platform`), the same one
`testHost.platform` and `testStorage` use.

A conformance suite is a function of the implementation it proves, wrapped in
`conformance('<id>', title, body)`; the app runs each over its own composition from its config and
api tests.

**Which role matrix a test runs under follows from where it lives.** A kit package's test
(`packages/kit-*/tests/`) runs over the fixture app, whose matrix is the kit's own. A plugin
package's test (`packages/plugin-*/tests/`, collected in the app's projects) runs under the kit's
default cells with no line in the file: `setup/kit-roles.ts`, named last in every web project's
`setupFiles`, swaps kit-core's unit's matrix for `kitRoles` (from kit-core, never the app's
`@/kit`; a role the app adds is copied from its base) and puts it back when the file ends
(`file-roles.ts` does the swap). So a plugin's test answers the same in an app that changed a cell
or added a role. One about the app's own composed matrix opts out with `withAppRoleMatrix()` at
the top (none does today). Any file may still run over a fixture matrix with `withRoleMatrix(m)`,
which wins over the default.

The app's own tests run under the app's matrix. One that acts as "someone who may" or "someone who
may not" asks the matrix in force for that role instead of naming `member` or `admin`:
`roleThatCan(action, subject)` (the highest-ranked tenant role holding it), `roleThatCannot`
(the lowest-ranked lacking it), `roleWhere(ability => …)` for a condition, `roleCan` and
`tenantRoleKeys()`; each returns null when no role fits, and the test skips with its reason.
`withKitDefaultRoles()` in an app test is the rare exception, with the reason beside the call.

**An app may waive one route conformance case** it changed on purpose
(`conformance/waivers.ts`, the case table `conformance/routes/cases.ts`, listed for an app in
[`ROUTE-CASES.md`](ROUTE-CASES.md)). The route kit check (`checks/api/route-conformance.test.ts`)
hands the suites the app's `routeWaivers`, from `apps/web/src/kit-checks.ts`, as the host's
`waive`: a map from `'<contract> <case id>'` to why:

```ts
export default defineKitChecks({
  routeWaivers: {
    'route:documents D3': 'Uploads are versioned in this app, so the same name answers 201 again',
  },
})
```

- The case is skipped, `waived: <reason>` in the output; every other case runs.
- Refused before any test runs: a key that names no case; a reason under 30 characters or five
  words; a `permission` case waived with a bare reason (it takes `{ reason, replacedBy }`, where
  `replacedBy` is the app's own test file that proves the route's new rule and names the case key);
  any `authentication` or `tenant-isolation` case, generated sign-in cases included. The refusal
  says what to do instead: restore the route's behaviour; access across organisations, a public
  route or another credential is a route of the app's own with its own tests, never a change to
  the kit's route.
- A waiver no case matched fails the file after its tests (the case was renamed or removed, or its
  unit is not composed), so a waiver cannot outlive its case.
- Case ids are public names. A renamed case keeps its old key for a release through
  `ROUTE_CASE_ALIASES` (the waiver resolves, with a warning naming the new key).
- Only the route suites take waivers. The platform, driver, roles and unit-hooks suites prove what
  the kit's code relies on: one of theirs that fails is a defect, not a choice.

**The suites run as the app's deployment.** The host ships `mcp`, and with it each
`environmentGated` flag of the app's own named under `routeFeatures` in `apps/web/src/kit-checks.ts`
(flag → why), so a kit route the app mounts behind its own gate (`requireFeature('x')` on the
mount) answers as it does deployed rather than 404 `feature_disabled`
(`conformance/routes/route-features.ts`). An entry naming no flag of the app's, a flag that is not
`environmentGated`, or `mcp` itself is refused before any case runs. Shipping is the deployment's
half only: a flag whose rollout leaves it off (`defaultState: 'off'`) still answers 404 there, as
it does deployed:

```ts
export default defineKitChecks({
  routeFeatures: { 'kit-ai': 'Every deployment ships the AI routes, mounted behind this flag' },
})
```

`tests/config/route-cases.test.ts` keeps the table equal to the suites (every case listed, none
marked weaker than its test shows: a 401 is authentication at least, a 403 a permission) and
`ROUTE-CASES.md` fresh (`ROUTE_CASES_WRITE=1` rewrites it).

**The route suites follow the app's tenancy mode**, never pin one. A contract whose route only
makes sense with several organisations declares `MULTI_TENANT_ONLY`
(`@rocketflare/kit-contracts/routes/contract`: 404 `tenancy_mode_single`, kit-core's
`requireMultiTenant`): `tenant.create`, `tenant.delete`, `auth.select-tenant`,
`admin.external-org`, `admin.delete-tenant` and the flag-override routes. The suites read the
app's mode from its own session answer (`tenancyMode`, `tenancyModeOf(host)`), so in a
`TENANCY_MODE=single` app a case asserts that 404 where it asserts the multi-mode answer
(`closedHere(host, route)`), and a sign-in case accepts it in place of the 401 when the route
checks the mode first. A multi-mode app is held to every multi-mode answer. The driver suite's
identity seam names the mode of each of its tests (multi, and single for the leaver's block), so
it proves both whichever the app runs.

**An app's tests follow the units it composes.** A copy may leave chat or knowledge out, so a test
the app keeps asserts over what the app composes, never over a list of what the kit ships:

- `fixtures/composition` answers which units the app under test composes, from the unit list it
  hands in (`composedUnits()`, `composes(unitId)`; both load the app, so they also work while a
  file is being collected). A misspelt id throws rather than reading as "not composed".
- A suite that belongs to a unit says so once, where it is defined:
  `conformance('route:chat', title, body, { unit: KIT_UNIT_IDS.chat })` runs only over an app that
  composes `kit:chat`. One case that needs a unit the rest of its suite does not wraps itself in
  `whenComposed(unit, () => { it(…) })` (the database suite's retrieval case). The app calls every
  suite unconditionally and keeps no list of which to run.
- A host seed that writes a unit's table asks `composes` first and answers what the suite allows
  without it (route conformance's `answer` rates an agent run when chat is absent; its
  `restrictTo` answers `false` when nothing a group controls is composed).
- A pin of the kit's own makeup (a tool's name, the platform-read tables, a prompt key) belongs in
  the kit repository's own tests, never in a test a copy runs.

**What an app's test drives the kit's engines with.** Each is a fixture, so an app's test never
imports a kit-internal module (the kit-only `test-imports` check holds it to that):

- `fixtures/agent-runs`: a run of a real agent step by step. `startRun` queues and claims it (or
  only queues it, `claim: false`, for a test that drives the app's Workflow class), `continueRun`
  runs the execute step once, `answerRun` answers what a parked run waits on and un-parks it,
  `parkOnAsk` parks a run on an ask without a model, `readRun` reads back the row, events,
  artifacts, asks and decisions, and `recordingVersionProblem` replays a recorded run and says
  whether its agent's version must be bumped. `runAgent` (`integration`) is the one-call form.
- `fixtures/ai`: `scriptChatClient` and `scriptDecisions` answer every chat model and every typed
  decision the code under test resolves, for the rest of the file; `AiError` is what a scripted
  turn throws; `seedChatTrace` stores a finished chat trace.
- `fixtures/auth`: `createTestInvitation` and `setTestFeature` beside the users, organisations,
  sessions and keys.
- `fixtures/knowledge-facts`: `searchOrganisation` (an organisation's full-access search) and
  `useKnowledgeEntityTypes` beside the seeds.
- `fixtures/bindings` and `unit`: every binding fake by name (the Workflow step, the inbound and
  forwardable email, the R2 bucket, the hub, the AI binding) for the platform conformance runners.
- `fixtures/plugins`: `installedPlugins`, `installedPluginVersions` and `installedPluginTomlIssues`
  read what this checkout has installed.
- `fixtures/statements`: `statementRecorder()` hands an opener an `instrument` and reads back
  every statement the handle sent (`statements`, `statementsOn` counts a table's) and when each
  started and settled (`timeline`); `roundTrips(timeline)` is how many the invocation waited for
  one after another, so a test proves reads start together by a count, never a clock.
- `fixtures/ui`: `sessionPermissions` packs a session's rules the way the server does,
  `resetKitUiState` clears the kit UI's stores between tests (the tab's build state included),
  `fakeRealtimeSocket` hands the realtime client a socket, and `markAppStale(serverBuild?)` /
  `resetAppVersion()` mark the tab stale (a newer build serving) and put it back, for a test of
  a shell that mounts `UpdateBanner` or reads `useAppStale` (both also on `integration`).

### Kit checks (the always tier)

`checks/<kind>/*.test.ts` run in the kit and in every app, whatever `pnpm test --kit` (`TEST_KIT_PACKAGES`) asks for:
kit-tools' `gate/test-tiers` lists the folders (`always`), `setup/isolation`'s `testDirs` appends
them to the web projects of the same kind, and the web tsconfig typechecks them everywhere. An
app's config that leaves one out (edited before 1.6) loses nothing: `pnpm test` runs vitest over
`setup/app-vitest.config.ts`, which loads the app's config and adds each missing check to the
project of its kind (`collectAlwaysTier`), printing `⚠ [kit-check] always-tier`. A
check file is thin: it calls a suite here or a scanner in kit-tools and reads the app only through
the test kit (`testApp()`, `composedUnits()`, and `kitChecks()` from `fixtures/kit-checks` for the
app's own inputs, `apps/web/src/kit-checks.ts`, which `apps/web/tests/test-app.ts` hands in as
`checks`).
`pnpm gate --list` prints what the tier collects. An app's edit to a check's code is a warning on
every run, never a failure. `docs/CONCEPTS.md` §13.6.

### Driver conformance

`checks/driver/` runs the database suites (`conformance/database.ts`) over the app's database
through `openDatabase`, under the driver the environment selects (`conformance/database-host.ts`).
`pnpm test` runs the `driver` project under the suite driver, then again under the other where
the app runs two drivers (a toml's `DATABASE_DRIVER` and its tests'; kit-tools' `driverSeam`);
an app on one driver skips that pass with a `⚠ [kit-check] driver-seam` line.

- **Each test states ONE equivalence** and passes **unchanged** under both drivers: the same
  input, the same expected value. Setup may pick what to dial per driver; an expectation may not.
- **A test that fails under one driver means the seam has a hole.** Fix
  `packages/kit-core/src/db/client.ts` (normalise it) or `packages/kit-testkit/checks/config/driver-results.test.ts`
  (ban the pattern). Never weaken the test to match one driver.
- **Probe a plain query and the same thing inside `db.transaction(…)`**: under `neon` they are two
  different clients (neon-http, then the WebSocket pool). Always through `openDatabase`, never the
  pool-only handle scripts and fixtures get.

A test of an app's own driver code goes in a `driver` folder of its own tests, which the `driver`
project collects too. Under `neon` by hand: `pnpm web test:db:up:neon && DATABASE_DRIVER=neon
NEON_LOCAL_PROXY=http://localhost:4433 pnpm web test:driver`.

## Where a new thing goes

- **A helper the app's tests need:** a module in `fixtures/`, exported; re-exported from
  `integration.ts` when a plugin's test needs it too.
- **A helper only the kit's own tests share:** `internal/`.
- **A new contract's suite:** `conformance/` (a platform capability under `platform/`, a route
  contract under `routes/`), declared in the kit's contract list and run by the app.
- **A new kit check:** a thin test file in `checks/<kind>/`, its body a suite here or a scanner in
  kit-tools; an input only the app can give is a key of kit-contracts' `checks`, read through
  `kitCheckInput`.
- **Anything that needs the app's code:** not an import. Add it to what `provideTestApp` takes.

## Rules you must not break

- **Never import the app.** No `apps/web` path, no `@/` alias: the app is handed in.
- **Never in a bundle.** `@testkit` resolves in the test configs only; a `src/` file importing it
  fails the build.
- **Data on real Postgres.** A context builder takes only a database handle the harness gave out.
- **One registry per suite file group.** A setup that resets state does it after each file
  (`setup/api-setup.ts`), and isolation lists which files share a module registry
  (`setup/isolation.ts`).

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (the test database, the front doors) and `tests/config/` (the
conformance marker, the database safety, the latency factor, the network guard, the source
files, the start-up error, the factories, the contributions, the WebSocket relay). Beyond those, every suite is its test, since every test runs on it.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-testkit api config packages/kit-testkit/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- Its own: `pnpm test api config packages/kit-testkit/tests`.
- Everything: `pnpm test`.
- The package alone: `pnpm --filter @rocketflare/kit-testkit typecheck`.
