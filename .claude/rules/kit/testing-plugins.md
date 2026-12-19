---
paths:
  - apps/web/src/plugins/*/tests/**
  - packages/plugin-*/tests/**
  - packages/kit-testkit/src/**
  - packages/kit-testkit/checks/config/plugins.test.ts
  - packages/kit-testkit/checks/config/testkit-alias.test.ts
  - packages/kit-testkit/checks/config/shared-imports.test.ts
---

# Plugin tests

What a plugin tests, where its tests live and how they reach the harness; and the host's structural
suite over every installed plugin. The projects and the database discipline are
`.claude/rules/kit/testing.md`; an api test's background work is `.claude/rules/kit/testing-api.md`.

**A plugin tests its behaviour; the host tests that it is a well-formed plugin.** That division is
the whole rule, and it is why neither half duplicates the other.

- **A plugin's tests live inside it** — the engine's in `packages/plugin-<id>/tests/{api,ui,config}`,
  the scaffold's in `src/plugins/<id>/tests/{…}` — so installing or removing one moves its tests
  with it and never touches `tests/`. A package's tests are collected on every run for a plugin
  the app wrote, and for an installed one only when asked (`pnpm test --kit plugin-<id>`, the
  package's folder name: the bare id throws), an edited one's included; like a kit package's, they assert the checkout's facts, never the kit's. `vitest.config.ts` discovers all
  three: the `config` project by glob, the ui ones through `uiTestFiles()`, and the api ones through the same `apiTestFiles()`
  walk the kit's use, so **the `// @vitest-isolate` marker decides which api project a plugin file
  lands in exactly as it does for a kit file** (first line, exact match, reason on line 2)
- **A plugin reaches the harness through `@testkit`, never a relative climb into `tests/`.** Two
  entries, split by what a test needs: `@testkit/integration` is the harness (`setupTestDatabase`,
  `request` / `json`, `createTestEnv` / `stubs` (`createTestEnv({ FEATURES_ENABLED: '<key>' })`
  passed as `request`'s `env` ships an environment-gated flag: the default env ships none,
  `testing.md`), the auth factories, `renderWithProviders`,
  `directUpload` and its steps, `runAgent`, and the agent Workflow to drive with a swapped body:
  `createAgentRunWorkflow`, `createFakeWorkflowStep`, `InterruptDeclinedError`) and
  `@testkit/unit` the context builders (`makeRequestCtx`, `makeJobCtx`, `makeCronCtx`,
  `makeEmailCtx`, `makeWorkflowCtx`, `makeToolCtx`; `makeJobCtx({ db, unit }).units` is the
  app's units, what `extensions(ctx, key)` reads; `makeAgentToolContext` is `makeToolCtx`'s context
  before the adapter, what `tools(ctx)` and `buildAgentTools` (also here: the tools a run is
  offered) take, with `overrides` for any field — never a hand-written literal; `makeRequestCtx({
  unitId })` carries the unit's run door, `answerAgentRun` / `cancelAgentRun`, and answers
  `settleAgentRun` only from its `settleAgentRun` option: `request(...)` proves the real one). The three background builders record every
  `ctx.startAgentRun` call in `startedRuns` (`{ input, result?, error? }`), run the REAL starter
  by default (a row on the test database, an instance on `stubs(env).workflow`) and take a
  `startAgentRun` option to answer without one. Both are re-exports, so a plugin and a kit test run the same
  code. The alias is in `tsconfig.json` and `vitest.config.ts` and **deliberately not in
  `vite.config.ts`**, so a `src/ui` file importing it fails the client build rather than shipping the
  harness into a browser bundle — `packages/kit-testkit/checks/config/testkit-alias.test.ts` pins all three halves and
  scans `src/` directly, because a scan says WHICH file is wrong where a failed build says only that
  one is. **The Worker build does not protect the other side**: it resolves the import, so a
  stray one there is bundled rather than refused (measured at +214 KB), and the source scan in
  `packages/kit-testkit/checks/config/plugins.test.ts` is the only thing standing between it and production
- **The builders refuse a `db` nobody handed out** — they require a handle blessed by
  `setupTestDatabase`, tracked in a `WeakSet` rather than by shape, because `{ execute: vi.fn() }`
  passes a shape check and is exactly the object the rule exists to refuse. Injection is what makes
  it easy to write a test that LOOKS like an isolation proof and proves nothing: a stub answering
  `[]` satisfies "tenant B sees no rows" whatever the query said. So a fake context may test
  branching, guards and response shape; **anything touching data is on real Postgres by
  construction**, and the isolation case drives the real mount through `request(...)` as a second
  tenant. Accepted cost, stated rather than discovered: there is no fast, database-free test of a
  data-touching handler
- **A plugin's api test MUST carry a tenant-isolation case.** Its tables are tenant-scoped like any
  other and the kit's own suites cannot see them:
  `src/plugins/example-feature/tests/api/routes/notes.test.ts` is the template — tenant B can
  neither list, read nor delete tenant A's notes — beside the 404 feature gate, CRUD, ownership
  and the enqueue (its hooks and tool, engine tests, are in the package: `packages/plugin-example-feature/tests/api/example-feature.test.ts`)
- **The host's structural suite is `packages/kit-testkit/checks/config/plugins.test.ts`**: ids are namespaces and never
  contain the kit's name, query-key roots carry `<id>:`, nothing reaches INTO a plugin except
  through its package's `exports`, and a plugin's `ui.ts` imports only from the allowlist and
  reaches its pages only through `load: () => import(...)` or `lazy(() => import(...))`. Every check is a pure function over
  strings, exercised with FIXTURES as well as over whatever is installed — which is what keeps it
  meaningful in a kit with no plugins. The `expectTypeOf` block at the end is checked by
  `pnpm typecheck`, not at run time
- `packages/kit-testkit/checks/config/shared-imports.test.ts` carries the leaf rule: `packages/shared/src/plugins/**`
  (and a domain's `packages/shared/src/<domain>/**`) never imports one of the five composers (`ai/agents.ts`, `jobs.ts`, `permissions.ts`,
  `features.ts`, `realtime.ts`) **at runtime** — a whole-declaration `import type` is fine,
  `import { type X } from` is not — because those five read the plugin barrel and two zod modules
  in a cycle crash at module evaluation rather than failing to compile. All three spellings are
  checked. `rls-coverage.test.ts` and `unscoped-allowlist.test.ts` union in each unit's own
  entries (a plugin's or a domain's), so a plugin table still has to prove its policy
- **Two of the analytics plugin's tests are worth copying:**
  - **Cube isolation (MANDATORY)**: seed two tenants with different members and `activity_events`,
    then for EVERY cube in `allCubes()` run the same `POST /cubejs-api/v1/load` as tenant A and as
    tenant B and assert each sees exactly its own rows — and that B's ids never appear anywhere in
    A's payload. The `cases` table is compared to the whole registry, **contributed cubes included**,
    so adding a cube without a case fails the suite. drizzle-cube adds no second line of defence, so
    this file is the only enforcement of tenant scoping in the cube layer.
  - **A visibility matrix per restrictable resource**: the kit's `access-visibility.test.ts` walks a
    restricted DOCUMENT past every read path; the plugin's `dashboard-visibility.test.ts` does the
    same for its own rows, including the two shapes that matter most — an EMPTY grant list is
    private rather than public, and a hidden row answers the SAME 404 as a missing one.
