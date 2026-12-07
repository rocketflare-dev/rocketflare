---
breaking: false
migrations: []
areas: [db, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check` now refuses a plugin table another unit or the kit defines, a route outside the plugin's namespace or over the kit's or another plugin's, and a mis-named event; `pnpm db:generate` refuses two tables with one SQL name.

- Tables are compared by their `pgTable` names across every plugin, domain and kit package, not only by the plugins' `schema.tables` lists; a plugin package's tables under `src/schema/` are now read at all.
- Routes: each `mounts` entry lies under `/api/<id>` or the plugin's own `apiPrefixes`, each `publicMounts` entry under `/api/hooks/<id>`, and no `apiPrefixes` entry touches `/api`, `/auth`, `/ws`, `/mcp`, `/oauth` or another plugin's prefix.
- Events: a name in `plugin.json` `"events"` outside `<id>.`, or under `kit.`, fails again.
- `pnpm db:generate`: drizzle-kit kept one of two tables sharing a name and wrote a `DROP TABLE` for the other; it now stops before writing anything.
- The gate's `tests/config/units.test.ts` reads the same table findings, so two plugins defining one table, or a unit defining a kit table, now fail the gate too.

## How to apply

- Run `pnpm plugin check`. Every plugin published when this shipped passes; a failure names the plugin, the table or path, and the other owner. Rename the table or move the route as the message says.
- If `pnpm db:generate` refuses a duplicate table, run `pnpm plugin check` for the owners, rename one, then generate again.

## Conflicts to expect

None. A copy that edited `packages/kit-tools/bin/plugin.mjs`, `packages/kit-tools/bin/db-generate.ts` or `packages/kit-tools/src/plugins/internal/units.mjs` gets a three-way merge.

## Verify

- `pnpm plugin check` passes.
- `pnpm gate` passes.
