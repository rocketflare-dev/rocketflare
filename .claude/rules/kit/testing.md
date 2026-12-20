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

Vitest over a real Postgres (:5433). The projects are in `apps/web/vitest.config.ts`; how the runner,
the tiers and the kit checks work: `docs/CONCEPTS.md` §4 and §13.6. The fixtures and the
conformance suites: `packages/kit-testkit/README.md`.

## Commands

- `pnpm test <suite…> [file…]` is the inner loop: `api`, `ui`, `config`, `driver`, `pkg` (kit
  packages) and, in the kit, `kit-only`. The database must be up (`pnpm test:db:up`, or any earlier
  `pnpm test`). An `apps/web` path is from `apps/web`: `pnpm test api tests/api/agent-runs.test.ts`
- A kit package's: `pnpm test api packages/kit-mcp/tests/api`. In an app add `--kit <folder>`
  (`pnpm test --kit kit-mcp …`): the app's gate never runs a kit package's tests
- After a full run fails, `pnpm test --failed` re-runs only the failed files; repeat until it
  passes, then run the full gate before a push
- Run web tests through `pnpm test`, not `vitest` directly: it adds the kit checks and the database
  URL. One heavy run at a time on a machine; a second one waits on a lock

## Where a test lives

| What it is about | Where |
|---|---|
| a kit package's behaviour | `packages/<id>/tests/{api,ui,config}`, over the fixture app |
| the app's own code | `apps/web/tests/`, a domain's in `tests/<id>/<kind>` |
| a plugin | in the plugin (`.claude/rules/kit/testing-plugins.md`) |
| harm any app could do (isolation, parity…) | a kit check, `packages/kit-testkit/checks/<kind>/` |

- **An app receives no test of the kit's scaffold.** An app that changes a kit page or route writes
  its own test of it
- **A package test reads only its package, the test kit and the fixture app**: its own package by a
  relative path, another package by name (public or `internal/`), the test kit by
  `@rocketflare/kit-testkit/…`, the fixture app by `@kit-app/<module>`. Never `@/…`,
  `@rocketflare/shared/…` or the checkout's tomls, ports or tree
- **An app test imports only public entries**: `@testkit/integration`, `@testkit/unit`, the
  conformance suites, `fixtures/`, `setup/`. Never an `internal/` module of any package
- **An app test asserts over what the app composes, never over what the kit ships**: an app may
  remove chat, knowledge or an example, and change its theme, roles, copy and nav. Ask
  `composes('kit:knowledge')` (`@rocketflare/kit-testkit/fixtures/composition`) and
  `roleThatCan(action, subject)`; check that the app's pieces agree, never that they hold the kit's
  values.
- A kit check that fails an app over a number or a look the app chose is a kit defect: fix the
  check, never the app's choice. Its inputs and exemptions are `apps/web/src/kit-checks.ts`, each
  with a reason
- A fixed audit finding lands as a regression test in its package's `tests/api/security/`, named for
  the behaviour, not the attack

## Driving the app

- `request(path, init, { env })` and `json()` (`@testkit/integration`) go through every middleware.
  `createTestEnv(overrides)` is the env, `stubs(env)` reads what the fakes recorded (queue, files,
  hub, AI, workflow), and `await waitOnExecutionContext(ctx)` comes before asserting a side effect
- Test a missing binding by overriding it: `createTestEnv({ JOBS_QUEUE: undefined })`
- **`createTestEnv()` ships no feature flag**, so a route behind an `environmentGated` flag answers
  404 `feature_disabled`. Pass `createTestEnv({ FEATURES_ENABLED: '<key>' })`; no override stands in
  for it. Any other flag: `setTestFeature(db, key, tenantId, enabled, byUserId)`
- No `@cloudflare/vitest-pool-workers`: it cannot reach Postgres through Hyperdrive

## Database discipline

- **Never truncate, never assume an empty table.** Files run in parallel on one database: create
  rows with the factories (`uniqueId()` suffixes), leave them, and assert only on your own
- Never hard-code the database name: each checkout has its own. Read `DATABASE_URL`
- A cross-tenant cron task acts on other files' rows too. Where the outcome depends on your stubs,
  hold `withSweepLock` (`packages/kit-testkit/src/internal/sweeps.ts`) from the backdate to the last
  assertion
- `safetyCheck()` refuses a database that is not a local test one. The one exception is a Neon gate
  branch (`packages/kit-testkit/src/internal/db-safety.ts`); a test needing TCP or a superuser skips
  there with `isEphemeralTestRun(process.env)` and a reason
- Read a raw result with `rows()` / `affected()`: app code and tests never branch on the driver

## Time and network

- **No per-test time limit.** Limits scale with the target (`packages/kit-testkit/src/setup/latency.ts`).
  A test slow only on a slow link lowers the limit it walks to (`maxMs`, `maxInterruptRounds`,
  `retryDelayMs`) and asserts the behaviour there. Independent requests go together
- A test over 1 s alone on an idle machine is waiting on something (a timeout, a backoff, a lock):
  that is the defect
- The exceptions carry a named budget with its reason: a scan of every source file takes
  `scanTimeout(<files read>, process.env)` (`@rocketflare/kit-testkit/setup/latency`)
- **An api test never reaches the internet**: the guard rejects with `OutboundNetworkError`. Use a
  `node:http` server on 127.0.0.1 or inject `fetch`. An AI row on a vendor's default endpoint is a
  real call: give it a local `baseUrl`

## Module isolation

`api` and `config` files share a module registry. A file that uses `vi.mock`, `vi.doMock` or
`vi.resetModules` puts the marker on line 1, **exactly**, and the reason on line 2:

```ts
// @vitest-isolate
// Mocks the plugin barrels, so this file needs its own module registry.
```

- Anything after the marker on line 1 and it does not match: the fake then leaks into whatever file
  runs next, and yours still passes
- `ui` needs no marker: a file that mocks is isolated by itself. A new module-level store gets a
  reset line in `apps/web/tests/ui/setup.ts`
- Spies, stubbed globals and stubbed envs are undone after each file. Module-level state you mutate
  (a registry entry, a fake factory) is not: restore it in `afterAll`, or mark the file
- Prefer a seam to a mock: `overrideResolveChatForTests`, `overrideHardNavigateForTests`,
  `SettingsLayout`'s `plugins` prop, and `withServerPlugins(fixtures)` for a server plugin read at
  call time (mounts and agents are read earlier, and need the mock)
- A file that runs the fixture agents starts with `// @vitest-fixture-agents` instead, and mocks
  nothing

## UI tests

- `renderWithProviders()`; stub `fetch`, no MSW. Assert with `waitFor`, not `findBy`, on chat
  bubbles: they remount when the optimistic id becomes the persisted one
- Polling: test the pure decision (`runPollInterval(status)`), not `refetchInterval` under fake timers
- Streams: `@rocketflare/kit-testkit/fixtures/sse` builds AG-UI responses (`aguiRun`, `sseResponse`,
  `hangingSseResponse`)

## Writing a check or a kit test

- **A structural check reads comment-free code, or it validates prose**: parse it (`typescript6`,
  never `typescript`) and require a declaration, or run `stripComments` first
- **Never borrow a plugin's, an example's or another file's keys**: an app deletes them, and two files
  resetting one flag delete each other's rows. Use the fixture agents
  (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) or register your own key
- A test that reads a kit file names it by key (`kitFile`, `readKitFile` in
  `packages/kit-tools/src/repository/kit-files.mjs`), never a computed path

## Elsewhere

The queue, cron, workflows, AI fakes and uploads: `.claude/rules/kit/testing-api.md`. The CLI:
`.claude/rules/kit/cli.md`. Real-model quality is an eval, never a test (`docs/EVALS.md`).
