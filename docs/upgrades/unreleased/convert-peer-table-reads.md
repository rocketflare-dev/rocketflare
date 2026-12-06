---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin convert` now treats a read of another plugin's tables (through `allTables` or the schema barrel) as a peer, as it already did an import of that plugin's entries.

- A plugin the converted one requires (`requires.plugins`) and whose tables it reads becomes a `workspace:*` dependency (a devDependency when only its tests read them), and its `./schema` and contract unit join the package's `src/registry.test-d.ts`, so `allTables(db).<table>` types.
- A read of a plugin it does not require is left as a new `optional-peer-table` item naming the table, with the optional form.
- `.claude/skills/rf-plugin/reference.md` documents the optional-peer form: a type-only import of the peer's `./schema` (a devDependency) and `allTables(db) as { t?: typeof t }`.

## How to apply

- Take `packages/kit-tools` and `.claude/skills/rf-plugin/`.
- Convert plugins in dependency order (a plugin after those it requires), so each peer is already a package when its readers convert.
- A package converted before this release that reads a required peer's tables and fails to typecheck (`TS2339` on `allTables(db).<table>`): add the peer to its `package.json` and its `src/registry.test-d.ts` by hand, as a converted peer import is.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
- `pnpm gate` passes.
