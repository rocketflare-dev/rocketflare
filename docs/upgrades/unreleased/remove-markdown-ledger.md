---
breaking: false
migrations: []
areas: [plugins, docs, scripts]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`docs/plugin-surface.json` is now the only plugin surface: `docs/plugin-api.md` no longer ends with the `## Surface ledger` block, and `readLedger` no longer falls back to it.

- `scripts/plugin-api-doc.mjs` writes `docs/plugin-api.md` without the ledger block; the page keeps the entries table and what a manifest writes outside a plugin's roots.
- `scripts/lib/surface.mjs`: `readMarkdownLedger` is gone, `readLedger` reads only the JSON (null when it is absent or malformed), and a ledger member carries no `signature` field.
- `moduleImports` / `staticImports` / `usesOf` parse with `oxc-parser` instead of `typescript6`, with the same results; `typescript6` stays a dev dependency for the `tests/config` source guards and `plugin check`.
- Plugin authors: a `surface.mjs` vendored into a plugin repository must read `docs/plugin-surface.json`. One vendored from kit 0.47.0 or later does; an older one finds no ledger in a 0.48 host and its compatibility check stops.

## How to apply

- Run `node scripts/plugin-api-doc.mjs` and commit `docs/plugin-api.md`.
- If you maintain a plugin repository whose vendored `scripts/lib/surface.mjs` predates kit 0.47.0, re-vendor it from this release. The readers (`readLedger`, `missingFrom`) need no dependency; `usesOf` and `moduleImports` now load `oxc-parser` rather than `typescript6` on first use.

## Conflicts to expect

None, unless you edited the generated `docs/plugin-api.md`: regenerate it instead.

## Verify

- `node scripts/plugin-api-doc.mjs --check` passes.
- `pnpm plugin check` passes for every installed plugin.
- `pnpm gate` passes.
