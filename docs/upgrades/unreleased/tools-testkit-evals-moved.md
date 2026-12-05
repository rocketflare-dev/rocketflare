---
breaking: true
migrations: []
areas: [scripts, tests, config, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

The kit's tooling, test kit and eval kit moved into three workspace packages, `packages/kit-tools`, `packages/kit-testkit` and `packages/kit-evals`, and every pnpm script keeps its name.

- 241 files moved: kit-tools 146 (from `scripts/` and `apps/web/scripts/`), kit-testkit 77 (from `apps/web/tests/kit/`, `apps/web/tests/helpers/`, `packages/kit-testkit/src/setup/setup.ts` and `packages/kit-testkit/src/setup/api-setup.ts`), kit-evals 18 (from `apps/evals/kit/`). Each package has a `package.json` with an `exports` map, a `tsconfig.json`, a `README.md` and a `CLAUDE.md`.
- kit-tools has one command per file at a fixed path, `packages/kit-tools/bin/<name>`, and its libraries under `src/<concern>/`. Every root and `apps/web` script runs the same command as before from there (`pnpm gate` is `node packages/kit-tools/bin/gate.mjs`). The migrator and the roles step get their own commands, `bin/migrate.ts` and `bin/db-roles.ts`.
- The Claude Code hooks run `packages/kit-tools/bin/guard.mjs` and `packages/kit-tools/bin/update-check.mjs` (was `scripts/kit-guard.mjs` and `packages/kit-tools/bin/update-check.mjs`). `install.sh` runs `packages/kit-tools/bin/bootstrap.sh`.
- kit-testkit's helpers the app's tests import are public under `fixtures/` (`@rocketflare/kit-testkit/fixtures/db`); the rest are under `internal/`. The `@testkit/*` alias keeps its name and now resolves into the test kit's public entries only (`integration`, `unit`, `conformance/…`, `fixtures/…`, `setup/…`), so a plugin's `@testkit/integration` and `@testkit/unit` imports are unchanged. The test kit never imports the app: `apps/web/tests/test-app.ts` hands it the app, its platform and its UI harness through `provideTestApp`, and `@testkit/unit` builds its contexts on that platform.
- kit-evals is the eval suites' front door, `@rocketflare/kit-evals`; the suites, datasets and baselines stay in `apps/evals/`.
- `scripts/` keeps only the kit repository's own tooling, all kit-only: a copy made from 1.0 has no `scripts/` folder. It includes the 0.x upgrader's refuser, `scripts/upgrade.mjs` over `scripts/lib/replant.mjs`, which 0.x copies reach at the kit's tag.
- The plugin CI workflow finds the plugin tool at `packages/kit-tools/bin/plugin.mjs`, or at `packages/kit-tools/bin/plugin.mjs` in a 0.x kit tag.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. Replant onto 1.0 and carry the app's own scripts, tests and eval suites across. Import test helpers from `@rocketflare/kit-testkit/fixtures/<name>` (was `tests/helpers/<name>`), tooling from `@rocketflare/kit-tools/<concern>/<module>`, and the eval kit from `@rocketflare/kit-evals` (was `apps/evals/kit`).

## Conflicts to expect

None for a replanted copy. A local edit to a file under `scripts/`, `apps/web/scripts/lib/`, `apps/web/tests/helpers/` or `apps/evals/kit/` has no file to land on: re-make it in the package, or through `provideTestApp` for anything that needs the app.

## Verify

- `pnpm gate` passes.
- `pnpm preflight` passes.
- `pnpm plugin check example-feature` passes.
- `pnpm test kit-only apps/web/tests/kit-only/package-readmes.test.ts` passes (kit repository).
