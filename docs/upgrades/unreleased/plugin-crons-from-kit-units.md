---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade` and `pnpm plugin remove` decide which of a plugin's crons to take out of the tomls against the kit's own crons as the kit units in THIS checkout declare them (`kitCronsIn`: every `scheduledTasks` key under `packages/kit-*/src/`, a patched unit's included), always together with the list the kit shipped (`KIT_CRONS`), so a key the reader cannot see (a constant, a variable holding the object) never lets a kit cron be stripped. A copy that moved the agent-run sweep off `16 * * * *` keeps its own expression when a plugin sharing it is removed. A key with an escaped quote is read correctly.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade).

## Conflicts to expect

- None: the change is inside the sealed kit-tools package.

## Verify

- `pnpm test config packages/kit-tools/tests/config/kit-crons.test.ts` passes.
