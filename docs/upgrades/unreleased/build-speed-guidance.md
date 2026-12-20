---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./ai#AgentCtx
    change: compatible
  - row: kit-sdk/./knowledge#ingestDocument
    change: compatible
---

## What changed

An agent run indexes text with `ctx.ingestDocument`, bound to its organisation, and the slice guide covers an upload an agent reads and points only at templates that survive removing the examples.

- `AgentCtx.ingestDocument(input)`: `ingestDocument` without `tenantId`, acting as the run's actor.
- `ingestDocument` takes only the context members it reads, so an agent run's context fits.
- `rf-how-do-i` `slice.md`: "An upload an agent reads", and splitting the server and the UI between two agents once the contract and schema are green.
- The agent-run test template is `packages/kit-agents/tests/api/agent-run-runtime.test.ts`, which a copy keeps.
- `slice.md`'s order to build in makes the hand-off to two agents a numbered step, with the fallback when there is no `Agent` tool.
- `agents.md` and `slice.md`: a failed model read is a failed run, never "nothing found", and a page shows its own words, never `run.error`.
- The rename describes the copy in its root `package.json` instead of keeping the kit's description.
- `.claude/rules/kit/domains.md` names one example file per need ("One example file per need"); the guides point there instead of at whole example folders.
- `pnpm preflight` prints a `checkout` line: the dev port, the dev database and its compose project, and the test database.
- `rename.mjs` prints totals instead of the per-file table and counts kit-only files by folder; `--verbose` prints everything. `pnpm examples remove` counts the edits per file; `--verbose` lists them.
- `packages/shared/src/ai/example-agents.ts` reads as the app's own no-domain agents, so an empty list after removing the examples is intentional.

## How to apply

- If your root `package.json` description still calls the app "the kit for agentic business applications", write your own.
- Where a page shows `run.error` to a person, or an agent reports a failed model read as "nothing found", change it as `.claude/rules/kit/agents.md` says.
- Where an agent builds a `PluginContext` from its run to call `ingestDocument`, call `ctx.ingestDocument` with the same input minus `tenantId`, still inside `ctx.once`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `pnpm test --kit kit-sdk packages/kit-sdk/tests/api/agent-ingest.test.ts` passes.
