---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant names the 1.0 forms of `allTables` and `extensions` instead of calling them gone.

- The import rewrite said "`allTables` / `extensions` is not exported anywhere in 1.0". Both are: `allTables(db)` from `@rocketflare/kit-sdk/db`, and `extensions(ctx, key)` from `@rocketflare/kit-sdk/units` over `ctx.units` (in a test, `makeJobCtx({ db, unit }).units` from `@rocketflare/kit-testkit/unit`). They are now public forms in `scripts/replant/public-forms.mjs`, and an import item for either names its form and candidates.
- A name the symbol map finds at no 1.0 home of its 0.x module is called "not exported anywhere" only when no 1.0 entry exports it. When one does, the item names those entries.
- A `plugin-convert-left` item for an import of `@/plugins/api/peers` lists those forms as candidates.
- A `self-path` item (a path built from `import.meta.dirname` and similar) says to re-count `../` for the package's depth. For each relative path, it names the target the old path resolved to and the path that names that target from the new place.
- `loop.md` says the same.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
