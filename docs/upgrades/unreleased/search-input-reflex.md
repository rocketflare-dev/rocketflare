---
breaking: false
migrations: []
areas: [ui, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm design:lint` asks about a hand-built `<input type="search">` (reflex `hand-built-search`), pointing at kit-ui's `SearchInput`, and `.claude/rules/kit/ui.md` names the kit's controls to use before building one.

## How to apply

- For each `hand-built-search` note, use `SearchInput`, or keep the field with `// ui-allow hand-built-search: <why>` above it.

## Conflicts to expect

None.

## Verify

- `pnpm design:lint` passes.
