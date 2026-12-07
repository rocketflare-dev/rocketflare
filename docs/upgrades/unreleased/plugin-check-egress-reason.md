---
breaking: false
migrations: []
areas: [plugins, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

When `pnpm plugin check` cannot run the egress value check, its note now says why: the spawn error, the last lines of the script's stderr, or what was wrong with its output.

- Before, the note named only the command (`pnpm --dir apps/web exec tsx scripts/tool-egress.ts`) and gave no cause.

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-tools pnpm test config packages/kit-tools/tests/config/plugin-lib.test.ts` passes.
