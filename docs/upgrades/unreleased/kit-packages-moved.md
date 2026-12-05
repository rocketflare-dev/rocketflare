---
breaking: true
migrations: []
areas: [api, ui, shared, cli, db, plugins, scripts, config, tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

The kit's code moved out of the app's tree into nine sealed workspace packages: `packages/kit-contracts`, `kit-core`, `kit-ai`, `kit-agents`, `kit-mcp`, `kit-platform-cloudflare`, `kit-ui`, `kit-sdk` and `kit-cli` (kit-tools, kit-testkit and kit-evals followed, twelve in all). 712 files moved, each to the place the signed-off layout gives it (`docs/plans/hybrid-kit-1-0-phase-b1-tree.md` in the kit). The app imports a kit module by its package name (`@rocketflare/kit-core/db/client`); each package's `exports` lists exactly its public and kit-internal modules, and nothing else is importable.

- Every import of a moved file was rewritten to the package name or, inside a package, to a relative path. Stylesheets too: `ui/index.css` imports `@rocketflare/kit-ui/styles.css`, and kit-ui's stylesheet scans its own package. The emitted CSS is byte for byte the same.
- Each package has its own `package.json` (`exports` generated from the package map and held to it), `tsconfig.json`, and, where it needs one alone, `src/registry.test-d.ts`, which registers a schema and a config so `pnpm -r typecheck` compiles the package with no app. kit-platform-cloudflare carries `worker-runtime.d.ts`, the Workers runtime types from `wrangler types --include-env=false`, excluded from lint.
- Public modules a published plugin imports by their old path keep a stub there: one `export *` line from the package module, 82 of them (77 kit-contracts contract modules under `packages/shared/src`, plus `plugins/types.ts`, `plugins/api/ui-wiring.ts`, `db/schema/kit.ts`, and the CLI's `plugins/api.ts` and `plugins/types.ts`). The stubs go when each plugin has its package major. The vendored `example-feature` still imports the old paths.
- No behaviour changes. The Worker is the same code under longer module paths (9 empty lazy-init wrappers are gone), and the CSS is identical. The UI splits differently, because kit-ui declares `sideEffects`: start-up JS is 189.2 kB gzip (was 195.8), and Home beyond start-up is 25.8 kB (was 23.6, ceiling raised to the measured value).
- Tooling follows the files. kit-files has no in-place table any more (`scripts/lib/kit-files-in-place.json` is deleted); the test runners alias `cloudflare:workers` to kit-platform-cloudflare's stand-in by its kit key; the boundary lint does not count a type test as a binding read; the plugin barrel writer orders a package import before the plugin lines, as Biome does; the core guard's route list drops the five protocol routers that moved.
- The plugin-entry ledger drops the 55 rows of eight `@rocketflare/shared` modules that are now kit-internal or private and keep no stub: `ai/decisions`, `ai/models`, `ai/traces`, `gate`, `idp`, `kit/name`, `linked-providers`, `paths`. No published plugin imports one. `example-feature`'s manifest drops five `ai/decisions` hashes to match.

## How to apply

A copy on 0.x does not port this: 1.0 is the replant release. Replant onto 1.0 and move the app's own code across, importing kit modules by their package names.

## Conflicts to expect

None for a replanted copy. A local edit to a kit file under `apps/web/src`, `apps/cli/src` or `packages/shared/src` has no file to land on: the file now lives in its package. Re-make it there, or through a seam.

## Verify

- `pnpm gate` passes.
- `pnpm kit:ledger --check`, `pnpm kit:boundaries`, `pnpm kit:thin-pages` and `node packages/kit-tools/bin/plugin-api-doc.mjs --check` pass (kit repository).
- `pnpm plugin check example-feature` passes.
