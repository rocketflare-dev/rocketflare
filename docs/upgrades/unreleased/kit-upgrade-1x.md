---
breaking: true
migrations: []
areas: [scripts, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
replant: true
---

## What changed

`pnpm kit:upgrade` is the 1.x upgrader: it replaces sealed packages, re-applies patches and replaces untouched scaffold files with no merge, and git alone undoes it.

- `kit:upgrade` runs `packages/kit-tools/bin/upgrade.mjs`: `[--to X.Y.Z] [--apply] [--no-gate] [--no-fetch]`, a plan by default, every check before the first write, the target release's own upgrader deciding (`KIT_UPGRADE_ROOT`), the report in `.upgrade/<version>/report.{md,json}`.
- A patch that does not apply to the new release refuses the whole upgrade, naming the hunks; a hunk that only moved still applies.
- `scripts/upgrade.mjs` and `scripts/lib/replant.{mjs,d.mts}` are kit-only: a copy made from 1.0 has neither.
- The lock's scaffold half leaves out the generated files (`GENERATED_FILES`) and `CHANGELOG.md`, and hashes the root `package.json` with its version read as `0.0.0`.
- `pnpm kit:release` refuses an uncommitted file under `packages/kit-*` and checks the release commit with `upgrade.mjs --verify-release .` before the tag.

## How to apply

- A copy on 0.x does not port this: 1.0 is the replant release. A replanted app's `kit:upgrade` is the 1.x upgrader from its first commit.

## Conflicts to expect

None for a replanted copy.

## Verify

- `pnpm kit:upgrade` in a copy on the newest release prints `Already on <version>` and exits 0.
- `pnpm gate` passes.
