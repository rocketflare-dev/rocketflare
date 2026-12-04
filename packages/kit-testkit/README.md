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
entry of that package, and re-exports the fakes an app's test needs from `fixtures/bindings` and
`unit`; and it reads the engine internals its public fixtures wrap (the agent run steps and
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

Inside `conformance/`, `platform/` holds one suite per platform capability, run over the app's
platform, and `routes/` one suite per route contract, run over the app's routes, with their host.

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
  the kit repository's own tests (`apps/web/tests/kit-only/`), never in a test a copy runs.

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
- `fixtures/ui`: `sessionPermissions` packs a session's rules the way the server does,
  `resetKitUiState` clears the kit UI's stores between tests, and `fakeRealtimeSocket` hands the
  realtime client a socket.

## Where a new thing goes

- **A helper the app's tests need:** a module in `fixtures/`, exported; re-exported from
  `integration.ts` when a plugin's test needs it too.
- **A helper only the kit's own tests share:** `internal/`.
- **A new contract's suite:** `conformance/` (a platform capability under `platform/`, a route
  contract under `routes/`), declared in the kit's contract list and run by the app.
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

The package's tests live in it, under `tests/<project>/`, and run in the web app's vitest
projects (`api`, `ui`, `config`): the app is their host. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the app's shell by `@/…`. `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository,
`apps/web/tests/kit-only/kit-package-manifests.test.ts` holds that list and
`apps/web/tests/kit-only/test-imports.test.ts` the import rule. The API tests need the test
database (`pnpm test` starts it).

`tests/api/` (the test database, the front doors) and `tests/config/` (the
conformance marker, the database safety, the latency factor, the network guard, the source
files, the start-up error, the factories, the contributions, the WebSocket relay). Beyond those, every suite is its test, since every test runs on it.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app, a
sealed package's tests are not collected: they ran when the kit released it. They join the
app's gate once the app patches or ejects the package (`.rocketflare.json` `ownership`,
`docs/CONCEPTS.md` §13). To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-testkit pnpm test api config packages/kit-testkit/tests` (`all` names every
package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- Its own: `pnpm test api config packages/kit-testkit/tests`.
- Everything: `pnpm test`.
- The package alone: `pnpm --filter @rocketflare/kit-testkit typecheck`.
