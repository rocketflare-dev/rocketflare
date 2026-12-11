---
breaking: false
migrations: []
areas: [tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The replant's guidance and tests steps sign their commits with a `Replant-Phase` trailer, so `finish`'s report no longer lists a step's commit as a hand fix the gate asked for.

- `guidance` and `tests` commit with `Replant-Phase: guidance` / `Replant-Phase: tests`, beside the `Replant-Item` trailers of the items they finish.
- A step that finished no item used to commit with no trailer at all; `finish` read it as unattributed.
- `finish` also recognises such a step's commit on a branch an earlier workbench wrote, by its subject.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-sort.test.ts apps/web/tests/kit-only/replant-loop.test.ts` passes in the kit repository.
