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

## How to apply

- Where an agent builds a `PluginContext` from its run to call `ingestDocument`, call `ctx.ingestDocument` with the same input minus `tenantId`, still inside `ctx.once`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
- `pnpm test --kit kit-sdk packages/kit-sdk/tests/api/agent-ingest.test.ts` passes.
