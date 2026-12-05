---
breaking: true
migrations: []
areas: [tests, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

The kit's tests moved out of `apps/` into the packages they test, and the app keeps only the tests about the app.

- 449 files moved (`scripts/lib/test-homes.json` in the kit repository lists each with its rule and reason): 408 test files to `packages/<id>/tests/{api,ui,config}` (kit-core 120, kit-ai 78, kit-tools 61, kit-ui 51, kit-agents 46, kit-platform-cloudflare 15, kit-mcp 11, kit-testkit 11, kit-sdk 10, kit-contracts 5), the CLI's 16 to `packages/kit-cli/tests/cli`, the eval kit's 6 to `packages/kit-evals/tests/evals`, and the helpers and pin files they use.
- The app keeps 129: its conformance tests (route and role conformance, RLS coverage, wrangler parity, the platform conformance runners, the driver suite), its scaffold tests (its pages, assembly, registries, recordings, datasets) and its examples' tests.
- Package tests join the app's existing vitest projects: `testDirs` (`packages/kit-testkit/src/setup/isolation.ts`) lists `packages/kit-*/tests/<kind>` after the app's, the plugins' and the domains'. `apps/cli` collects `packages/kit-cli/tests/cli`; `apps/evals`' unit config collects `packages/kit-evals/tests/evals`. The web, CLI and evals tsconfigs include them, so each test is in one typecheck program.
- A package test reaches its own package by a relative path, another package by its public or kit-internal (`internal/`) entries, the test kit by `@rocketflare/kit-testkit/…` and the app by `@/…`. 47 modules became kit-internal entries for that (each moved to its area's `internal/` folder; the old subpath is gone). Nine of them later became private once no other package reached them: kit-core's `event-deliver`, `otlp-fetch`, `tenant-purge` and `unit-hooks`, kit-agents' `keys`, kit-ui's `inputSummary` and `expiry`, kit-tools' `patch-toml`, kit-evals' `dataset`. An app's test reaches the test kit through its public entries only. A package's `devDependencies` name the kit packages its tests import beyond its dependencies.
- New test kit entries: `fixtures/sse`, `fixtures/upload-routes` (public) and `internal/agent-keys`. `internal/startup-error` is private now.
- The kit-only project gains a jsdom twin, `kit-only-ui` (`apps/web/tests/kit-only/ui/`), registered only while `tests/kit-only` exists. 47 kit-only tests of tooling a copy runs (the gate, the bootstrap, provisioning, the plugin tool, the dev helpers) are kit-tools' own now and ship.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. Replant onto 1.0. An app test that imported a kit module by a relative path into `packages/*/src/` imports it by its package name, and a moved kit-internal module by its `internal/` subpath (`@rocketflare/kit-mcp/internal/caller`, was `@rocketflare/kit-mcp/caller`). An app test that imported `@rocketflare/kit-testkit/internal/*` uses a public entry (`fixtures/`, `integration`, `unit`).

## Conflicts to expect

None for a replanted copy. A local edit to a kit test under `apps/web/tests/` has no file to land on: the test is in its package now (`scripts/lib/test-homes.json` in the kit repository maps old path to new).

## Verify

- `pnpm gate` passes.
- `pnpm test api config packages/kit-mcp/tests` runs one package's tests.
- `pnpm test kit-only apps/web/tests/kit-only/test-imports.test.ts` passes (kit repository).
