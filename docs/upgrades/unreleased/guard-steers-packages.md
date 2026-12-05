---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The guard no longer refuses an edit to a kit or plugin package file: the first edit to a path in a session is paused once with a note, and the retry goes through.

- The note says to prefer the public API or the scaffold (with the seam that usually fits), that `pnpm kit:upgrade` merges the edit, and names `TEST_KIT_PACKAGES=<id> pnpm test` for the package's own tests.
- At `Stop`, package files changed through Bash are a notice, said once, never a hold; an `ownership` record with a thin reason still holds the turn once.
- The session-start text no longer calls the packages sealed.
- An installed plugin's `packages/plugin-<id>/release.json` is a generated file: refused, naming `pnpm plugin upgrade <id>`.
- `scripts/**` is no longer steered: the rename deletes the kit's `scripts/`, so a script there is the app's own.

## How to apply

- Nothing is required.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/kit-guard-lib.test.ts packages/kit-tools/tests/config/kit-guard-hook.test.ts` passes.
