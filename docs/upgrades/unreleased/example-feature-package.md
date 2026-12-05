---
breaking: true
migrations: []
areas: [plugins, docs]
touches_surfaces: [example-feature]
requires_surfaces: [example-feature]
manual: true
---

## What changed

The reference plugin `example-feature` is a sealed plugin package, `packages/plugin-example-feature/`, with its scaffold at its app paths, shipped and upgraded with the kit at the kit's version.

- The engine (services, jobs, events, agent, tool, knowledge type, table, query keys and hooks) and the shared contracts moved to `packages/plugin-example-feature/src/` (`@rocketflare/plugin-example-feature`, exports `./server`, `./public`, `./ui`, `./ui/public`, `./contracts`, `./schema`); its engine tests to `packages/plugin-example-feature/tests/`. `packages/shared/src/plugins/example-feature/` is gone: the shared barrel imports `@rocketflare/plugin-example-feature/contracts`, and the schema barrel re-exports `…/schema`.
- The scaffold stays where it was: `apps/web/src/plugins/example-feature/` (`server.ts`, `ui.ts`, `api/`, `ui/pages/`, `tests/{api,ui}/routes/`) and `apps/cli/src/plugins/example-feature/`, now importing the package. A copy of it sits under the package's `scaffold/`.
- The plugin's `CLAUDE.md` became the package's `README.md`. The surface's `anchor` is the package's `plugin.json`, with `package` set; the kit's own release manifest lists the package, so `kit:verify`, `kit:own plugin-example-feature …` and the test tiers treat it as a kit package. `plugin upgrade example-feature` defers to `kit:upgrade`.
- `pnpm kit:release` stamps every package its release manifest lists at the kit's version, the example's `plugin.json` and its surface's `source.version` included.
- `pnpm plugin check`, the units and boundary checks, the dev-server reader and the binding reads read a plugin package's manifest at its package root, beside the tree plugins'.

## How to apply

Copies take this through the 1.0 replant, not `kit:upgrade`. A copy that removed the example has nothing to do. A copy that kept it unedited takes the package and the scaffold whole: delete `packages/shared/src/plugins/example-feature/` and the engine files under `apps/web/src/plugins/example-feature/` (everything but `server.ts`, `ui.ts`, `api/`, `ui/pages/` and `tests/*/routes/`), copy `packages/plugin-example-feature/`, add `"@rocketflare/plugin-example-feature": "workspace:*"` to `apps/web`, `apps/cli` and `packages/shared`, take the kit's barrel lines and surface record, then `pnpm install`. No migration: the table is unchanged. A copy that edited the example's engine keeps those edits as an app domain (`docs/CONCEPTS.md` §20) or as `pnpm kit:own plugin-example-feature patch`.

## Conflicts to expect

The barrel lines in `packages/shared/src/plugins/index.ts` and `apps/web/src/plugins/schema.ts`, and the scaffold files a copy edited (their imports changed from relative paths to the package's subpaths).

## Verify

`pnpm kit:verify` is clean, `pnpm plugin check example-feature` exits 0, and `pnpm test api apps/web/src/plugins/example-feature/tests` passes.
