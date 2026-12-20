---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

The test kit's UI fixtures build an agent run and an upload ticket, each parsed through its contract's schema, so a UI test of a page that follows a run or uploads a file no longer guesses the shapes.

- `makeAgentRun(overrides?)`: a run as `GET /api/agents/runs/:id` answers it (`useAgentRun`'s data), with one event, parsed through the app's `agentRunWithEventsSchema`. Its default `agentKey` is the app's first agent; it reads the app's contracts, so call it in a hook or a test.
- `makeUploadTicket(overrides?)`: what `POST /api/uploads` answers (`api.upload`'s ticket), parsed through `createUploadResponseSchema`. `uploadRoutes` now builds its ticket with it.
- Both are exported from `@rocketflare/kit-testkit/fixtures/ui` and `@testkit/integration`, beside `makeUser`; `docs/kit-testkit/` lists them.

## How to apply

- If a UI test of yours builds a run or an upload ticket by hand, you may replace the literal with `makeAgentRun({ … })` or `makeUploadTicket({ … })`; a hand-built one keeps working.

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-testkit ui packages/kit-testkit/tests/ui/ui-fixtures.test.tsx` passes.
