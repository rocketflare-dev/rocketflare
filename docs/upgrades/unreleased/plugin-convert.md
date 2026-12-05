---
breaking: false
migrations: []
areas: [plugins, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert <id>` turns an installed tree plugin into a plugin package, `packages/plugin-<id>/`, with its scaffold kept at its app paths.

- Run it bare for the plan: where every file goes, the imports it rewrites, the package's dependencies, the new barrel lines and `.rocketflare.json` record, and every import it cannot rewrite, by file, line and kind. `--apply` writes it on a clean tree; undo is `git checkout -- . && git clean -fd`.
- The engine moves to `src/` (`index.ts` → `server.ts`, `db/schema/` → `schema/`, the shared tree → `contracts/`, `worker-exports.ts` → `worker.ts`), its tests to `tests/<project>/`, the manifest to the package root without `paths`, `anchor`, `subdir`, `registries` and `entries`, and with `package`, `uses` and `hashes` by package subpath.
- The package compiles on its own against a generated `src/registry.test-d.ts`, which registers the kit's schema and config under two new public names, `KitSchema` and `KitConfig` in `@rocketflare/kit-sdk/types`.
- `@rocketflare/kit-sdk/knowledge` now also exports `defaultEntityResolver`, `DEFAULT_RESOLVE_MIN_SCORE` and the types `EntityResolver`, `EntityResolveScope` and `EntityTypeRegistration`, so a plugin's knowledge entity types need no kit-internal import.
- `pnpm plugin check` reads a package plugin's server code and contracts from the package.
- The API table records `allTables` from `@/plugins/api/peers` with no hash: its type is every installed unit's tables, so it is compared by name only.

## How to apply

- Take `packages/kit-tools/` (the new `bin/plugin-convert.mjs`, `src/plugins/convert/*.mjs`, `src/repository/specifiers.mjs`, and the changes to `bin/plugin.mjs`, `src/plugins/plugin-sort.mjs` and `src/plugins/internal/surface.mjs`), `packages/kit-sdk/src/types.ts` and `packages/kit-sdk/src/knowledge.ts`, as `kit:upgrade` does for sealed packages.
- Nothing in an app changes until someone runs the command. A plugin you author here can be converted now; a plugin installed from a repository waits for a package release of it.

## Conflicts to expect

None: the files are sealed package files, and `apps/web/src/plugins/KIT.md` and the `rf-plugin` skill gain one paragraph each.

## Verify

- `pnpm plugin convert <id>` for an installed plugin prints its plan and writes nothing (`git status` is unchanged).
- `pnpm plugin check` passes.
