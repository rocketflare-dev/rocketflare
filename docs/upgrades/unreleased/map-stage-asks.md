---
breaking: false
migrations: []
areas: [tools]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A `pnpm map start --stage N` build that is not `--unattended` stays in its chart phase until the person has been asked what else the stage must do: `pnpm map next` prints the question to ask, and `pnpm map said "<their answer>"` meets the check. A design's "Done when" never holds every rule a person has, and a stage build used to start building without asking for the rest. The state records the stage (`stage`) and whether a `said` came after the start (`steps.asked`); a build opened before this change is not held.

## How to apply

- Take `packages/kit-tools` as it is.

## Conflicts to expect

None, unless the app edited `packages/kit-tools/src/map/`: keep its edits and add the chart check in `phaseUnmet` and the line in `render`.

## Verify

- `pnpm test --kit kit-tools packages/kit-tools/tests/config/map-lib.test.ts` passes.
