---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's `range-kept` rule no longer closes a lint, format or type-check tool whose 1.0 range sits below the app's floor.

- A rehearsal on a copy with app-owned plugins closed `@biomejs/biome` as the app's `^2.6.6` against 1.0's `^2.6.4`. The app suppressed a rule only 2.6.6 has; under 2.6.4 the suppression was unused and the gate's lint failed at `finish`.
- `scripts/replant/carry-config.mjs` names the tools (`LINT_TOOLS`: Biome, TypeScript, typescript-eslint, ESLint and its plugins, Prettier, oxlint, dprint, Stylelint). The config carry's version item for one says why it stays open: raise the range to the app's (then `pnpm install` and commit `pnpm-lock.yaml`), or remove what only the newer version knows.
- `scripts/replant/auto-close.mjs` leaves such an item open. 1.0's range at or above the app's floor still closes by rule, as does any other dependency.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
