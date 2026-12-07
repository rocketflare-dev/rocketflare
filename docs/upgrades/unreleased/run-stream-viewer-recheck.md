---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./runs/run-stream#runStreamBody
    change: compatible
---

## What changed

An open run stream (`GET /api/agents/runs/:id/agui/stream`) re-checks its viewer every 30 seconds and closes once they may no longer read the run.

- The check resolves the request's credential again (`reauthenticate`, kit-core's auth middleware: a signed-out session, a revoked key, a blocked account or a suspended organisation answer no), requires the same tenant, then asks `requireRun` with today's context (ability, visibility, an ask's assignee).
- A failed check closes the stream with no terminal event, as the idle and duration caps do; the client's reconnect is then refused as JSON.
- `runStreamBody` takes an optional `viewerMayRead` and a `recheckMs` dependency (`RUN_STREAM_RECHECK_MS`); without `viewerMayRead` it closes at the first re-check.

## How to apply

- Take `packages/kit-core` and `packages/kit-agents` (the packages carry the change).
- Code that calls `runStreamBody` itself passes `viewerMayRead`, or accepts that its stream closes after one interval.

## Conflicts to expect

None.

## Verify

- `TEST_KIT_PACKAGES=kit-agents pnpm test api packages/kit-agents/tests/api/security/run-stream-viewer-recheck.test.ts packages/kit-agents/tests/api/agent-run-stream.test.ts` passes.
- `pnpm gate` passes.
