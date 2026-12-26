---
breaking: false
migrations: []
areas: [api, database, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The first page of agent runs, documents, activity, notifications and other newest-first lists is read from its index, not by sorting every row the organisation has, and a signed-in request no longer scans the access requests.

- On 300,000 agent runs in one organisation, the query for a page of 25 took 83 ms and takes 0.1 ms. Its total is still counted in full.
- The session query and the other lookups of an access request by email use the index on it. Addresses were always stored in lower case.
- New in `@rocketflare/kit-sdk/db`: `newestFirst(column)`, for a list sorted by a column whose index is declared with `.desc()`.

## How to apply

- Replace `desc(column)` with `newestFirst(column)` in the app's own newest-first lists over `agent_runs`, `documents`, `activity_events`, `notifications`, `ai_usage`, `ai_spans`, `ai_feedback`, `agent_run_artifacts`, `agent_run_decisions` or `mcp_tool_calls`, and over any table of the app's whose index declares the column with `.desc()`. <!-- applies: grep apps/web/src/** orderBy\(\s*desc\( -->
- If the app writes `access_requests` rows itself or imported them, run `UPDATE access_requests SET email = lower(email) WHERE email <> lower(email)`. <!-- applies: grep apps/web/src/** insert\(accessRequests\) -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
