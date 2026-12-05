---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin upgrade` and `pnpm plugin remove` decide which of a plugin's crons to take out of the tomls against the kit's own crons as the kit units in THIS checkout declare them (`kitCronsIn`: every `scheduledTasks` key under `packages/kit-*/src/`, a patched unit's included), not against the list the kit shipped (`KIT_CRONS`, now only the fallback for a checkout with no kit packages). A copy that moved the agent-run sweep off `16 * * * *` keeps its own expression when a plugin sharing it is removed, and the shipped one is no longer kept for ever.

## How to apply

- Take the kit's `packages/kit-tools` (it arrives with the kit upgrade).

## Conflicts to expect

- None: the change is inside the sealed kit-tools package.

## Verify

- `pnpm test config packages/kit-tools/tests/config/kit-crons.test.ts` passes.
