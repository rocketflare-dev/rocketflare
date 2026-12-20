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
- The root `KIT.md` opens with "How to build", a loop for any request: chart a map (destination, decisions, not yet clear, out of scope) in a scratch file, make tickets of what can be stated precisely, run the unblocked ones together as subagents, record and re-chart, stop when the map is empty and the gate is green. A table names who takes each kind of ticket, what it reads and which model. `.claude/skills/rf-how-do-i/build-map.md` holds the map file, sizing, what a brief contains and the maps that recur. The loop says to read nothing past it until the map file exists, and that the first tickets are usually Haiku questions about the kit, one per feature. `rf-start` says what to do with nobody to ask (setup and brand as one subagent ticket, the request as the design), and its hand-over makes Stage 1's "Done when" the map's destination. The `KIT.md` index block lists the SDK only; the test kit is found by grep. The full command list moved to `SETUP.md` §1.9; `slice.md`'s order points at the method.
- `ui.md` and `home-sections.ts`: a domain's Home card is its `homeCards`, never an entry in `home-sections.ts`. `testing-api.md`: an app test gets the host as `testHost`, never `@/kit`. `domains.md`: run the unit check right after wiring a domain. `agents.md`: a retry finishes the steps after a saved record. `slice.md`: check the record exists before a failed run says nothing was saved; "Chat that uses your records".
- `.claude/rules/kit/domains.md` names one example file per need ("One example file per need"); the guides point there instead of at whole example folders.
- `pnpm preflight` prints a `checkout` line: the dev port, the dev database and its compose project, and the test database.
- `rename.mjs` prints totals instead of the per-file table and counts kit-only files by folder; `--verbose` prints everything. `pnpm examples remove` counts the edits per file; `--verbose` lists them.
- `packages/shared/src/ai/example-agents.ts` reads as the app's own no-domain agents, so an empty list after removing the examples is intentional.

## How to apply

- If you rewrote `KIT.md`, take its "How to build" section into your own `CLAUDE.md` if your team builds the same way.
- If a test imports `@/kit`, use `testHost` from `@rocketflare/kit-testkit/fixtures/entry-points`; if a domain added an entry to `apps/web/src/ui/pages/home-sections.ts`, move it to the domain's `homeCards`.
- If your root `package.json` description still calls the app "the kit for agentic business applications", write your own.
- Where a page shows `run.error` to a person, or an agent reports a failed model read as "nothing found", change it as `.claude/rules/kit/agents.md` says.
- Where an agent builds a `PluginContext` from its run to call `ingestDocument`, call `ctx.ingestDocument` with the same input minus `tenantId`, still inside `ctx.once`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `pnpm test --kit kit-sdk packages/kit-sdk/tests/api/agent-ingest.test.ts` passes.
