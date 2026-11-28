---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm kit:upgrade --apply` now regenerates `apps/web/src/units/public-functions.json` from the copy's own domains after a clean apply, so the file no longer arrives naming the kit's examples.

- After a clean `--apply`, and on `--continue`, `scripts/upgrade.mjs` runs `node scripts/unit-doors.mjs` when the copy has it, and stages what it writes (`regenerated <file>` in the output).
- If the generator cannot run yet (its parser, `oxc-parser`, arrives with this release's `pnpm install`), the run warns and the "Verify" line becomes `pnpm install && node scripts/unit-doors.mjs && pnpm gate`.

## How to apply

- Take `scripts/upgrade.mjs` as it is. The upgrade that brings it is planned and applied by the target release's own upgrader, so this upgrade already regenerates the file.
- If the run printed a `node scripts/unit-doors.mjs` warning, run the Verify line it printed, then `git add apps/web/src/units/public-functions.json`.

## Conflicts to expect

None.

## Verify

- `apps/web/src/units/public-functions.json` lists your own domains, and `node scripts/unit-doors.mjs --check` exits 0.
- `pnpm gate` passes.
