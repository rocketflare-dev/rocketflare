---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

`pnpm map start --stage N` opens a build for a stage of the signed-off design: the stage's title and goal are the destination, each "Done when" check is a numbered rule, the stage's section of `docs/design/04-stages.md` is the request, and the choices in `docs/design/design.json` (tenancy, sign-up, roles, AI) are recorded as decided. `/rf-design` writes each stage as a `## Stage <n>: <title>` heading, a `**Goal**:` line and a `**Done when**:` list, which the command reads.

## How to apply

- Take `packages/kit-tools` and the `rf-design` skill as they are. An app whose `docs/design/04-stages.md` writes its stages another way renames each heading to `## Stage <n>: <title>` and puts its checks under `**Done when**:`, one per line, before running `--stage`. <!-- applies: exists docs/design/04-stages.md -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-tools packages/kit-tools/tests/config/map-lib.test.ts` passes.
