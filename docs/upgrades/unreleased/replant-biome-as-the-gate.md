---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant runs Biome with the gate's lint flags, so a warning it passes no longer fails the gate at `finish`.

- The plugins step's Biome pass over each converted plugin package ran without `--error-on-warnings`. On a copy with app-owned plugins it passed a package with an unused suppression, a warning, which the gate's lint then failed.
- `scripts/replant/common.mjs` adds `gateBiomeFlags(wt)` and `gateBiomeArgs(wt, paths)`. The flags come from the worktree's root `lint` script (the gate's lint step runs `pnpm lint`), or else from the step the gate lists, plus the gate's `--changed` flags for unmatched and unknown files. The plugins step and `done` (one item, or `--batch`) both use them.
- The `plugin-lint` item's text and `loop.md` say that a warning fails too.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-plugins.test.ts` passes.
