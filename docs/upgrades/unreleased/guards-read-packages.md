---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Every source guard now also reads `packages/kit-*` and `packages/plugin-*`, a package file importing the app's `@/` alias fails the build and the tests, and each package typechecks on its own.

- One list says where source lives: `packages/kit-tools/src/repository/source-roots.mjs` (`sourceRoots()`, `listPackages()`, the package prefixes). The guards read it instead of spelling `apps/web/src`.
- `packages/kit-testkit/src/fixtures/source-files.ts` lists each workspace package's `src/` beside the app's, so the driver seam (`driver-results`), the tenant-query scan (`unscoped-allowlist`) and the `@testkit` scan (`testkit-alias`) read package code. `shared-imports` holds a `packages/kit-contracts` to the same allow-list as `packages/shared`.
- `vite.config.ts` and `vitest.config.ts` install `packageBoundaryPlugin` first: a file under `packages/kit-*` or `packages/plugin-*` importing `@/`, `@testkit` or a path outside its package fails with the file and line.
- `packages/kit-tools/tests/config/package-typecheck.test.ts`: a `packages/kit-*` or `packages/plugin-*` package must have a `typecheck` script of `tsc --noEmit` and its own tsconfig with no `paths`, no `baseUrl` and an explicit `types`, so the gate's `pnpm -r typecheck` reaches it alone.
- `pnpm design:lint` with no path reads `packages/kit-ui/src/**` and a plugin package's `src/ui/**`; the edit guard refuses an edit to `packages/kit-*/**` (the package tier: pauses the first edit once with a note); `.rocketflare.json` lists `packages/kit-*/**` under `core`; the installed-plugin check counts a `packages/plugin-<id>/`; the plugin surface parser and `pnpm plugin check` resolve `@rocketflare/kit-*` and `@rocketflare/plugin-*` names.
- An app with no such package scans exactly what it did before: nothing changes in its checks' results.

## How to apply

- Take `packages/kit-tools/src/repository/source-roots.mjs` and `source-roots.d.mts` (new), and the changes to `scripts/lib/{surface,units,ui-lint,kit-guard-rules}.mjs` with their `.d.mts`, `packages/kit-tools/bin/design-lint.mjs` and the new `packages/kit-tools/bin/design-lint.d.mts`.
- Take `apps/web/vite.config.ts` and `apps/web/vitest.config.ts` (the import and the first entry of `plugins`).
- Take `apps/web/tests/helpers/{source-files,plugins}.ts`, the changed `apps/web/tests/config/` files (`driver-results`, `unscoped-allowlist`, `testkit-alias`, `shared-imports`, `source-files`, `plugins`, `kit-manifest`, `kit-guard-lib`, `ui-lint-lib`) and the new `package-boundary.test.ts` and `package-typecheck.test.ts`.
- Add `"packages/kit-*/**"` to `core` in `.rocketflare.json`.

## Conflicts to expect

- `vite.config.ts` / `vitest.config.ts` → the copy's own plugins → keep them, put `packageBoundaryPlugin(...)` first.
- `unscoped-allowlist.test.ts` → a copy's own allow-list entries → keep them; take only the `root` parameter and the fixture block.
- `.rocketflare.json` → a copy's own `core` edits → add the one line.

## Verify

- `pnpm test config` passes, `package-boundary.test.ts` and `package-typecheck.test.ts` included.
- `pnpm design:lint` reports the same file count as before when the app has no package.
- `pnpm typecheck` and `pnpm build` pass.
