---
breaking: false
migrations:
  - "agent_runs.committed (jsonb, nullable): what a run recorded it had durably done (0052_kit-agent-runs-committed)"
areas: [agents, api, ui, docs, database]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./definition#AgentContext
    change: compatible
  - row: kit-agents/./schema#agentRuns
    change: compatible
  - row: kit-contracts/./routes/agents#agentRunTimelineRoute
    change: compatible
  - row: kit-contracts/./routes/agents#cancelAgentRunRoute
    change: compatible
  - row: kit-contracts/./routes/agents#getAgentRunRoute
    change: compatible
  - row: kit-contracts/./routes/agents#getAgentRunRowRoute
    change: compatible
  - row: kit-contracts/./routes/agents#listAgentRunsRoute
    change: compatible
  - row: kit-contracts/./routes/agents#startAgentRunBatchRoute
    change: compatible
  - row: kit-contracts/./routes/agents#startAgentRunRoute
    change: compatible
  - row: kit-sdk/./ai#AgentContext
    change: compatible
  - row: kit-sdk/./schema-symbols#agentRuns
    change: compatible
  - row: kit-sdk/./ui-runs#useAgentRun
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#readRun
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#startRun
    change: compatible
  - row: kit-testkit/./integration#runAgent
    change: compatible
  - row: kit-ui/./hooks/useAgents#agentRunQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAgents#agentRunRowQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAgents#agentRunsQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useAgents#useAgentRun
    change: compatible
  - row: kit-ui/./hooks/useAgents#useAgentRunRow
    change: compatible
  - row: kit-ui/./hooks/useAgents#useAgentRunTimeline
    change: compatible
  - row: kit-ui/./hooks/useAgents#useAgentRuns
    change: compatible
  - row: kit-ui/./hooks/useAgents#useCancelAgentRun
    change: compatible
  - row: kit-ui/./hooks/useAgents#useCreateAgentRun
    change: compatible
---

## What changed

An agent run records what it has durably done with `ctx.committed(value)`, and a failed or cancelled run carries it as `run.committed`, so a page can say what was saved before the run stopped.

- `AgentCtx.committed(value)` (`@rocketflare/kit-sdk/ai`, and kit-agents' `AgentContext`) stores one value on the run's row, `agent_runs.committed`. Each call replaces it, so a retried or resumed attempt that records it again keeps one value; no settle clears it, and a settled row is never rewritten. A replay writes nothing.
- The run contract (`agentRunSchema`, `GET /api/agents/runs/:id`, `useAgentRun`'s data) gains `committed: unknown | null`: null when the run recorded nothing, and for an older server's response.
- The kit's run page shows "Saved before it failed" (or "…was cancelled") with the value summarised as short lines: `RunCommitted` and `summariseCommitted` (`@rocketflare/kit-ui/components/agents/RunCommitted`, re-exported from `@rocketflare/kit-sdk/ui-runs`).
- The migration `0052_kit-agent-runs-committed` adds the column.
- `.claude/rules/kit/agents.md` and the `rf-how-do-i` slice guide: call `ctx.committed` after the point of no return and read `run.committed` on a failed run, in place of checking whether the record exists.

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`: the upgrade generates the `agent_runs.committed` column into the app's journal.
- Find each agent that saves a record and then does more that can fail (indexing, a notification, a second write): after the `ctx.once` that saved, add `await ctx.committed({ <recordName>Id })` with the ids a page needs. <!-- applies: info -->
- Find each page that follows such a run and, on `status === 'failed'`, queries whether the record exists before saying "nothing was saved": read `run.committed` instead (null means nothing was kept), name what was kept in the page's own words, and delete the extra query. `RunCommitted` from `@rocketflare/kit-sdk/ui-runs` renders it plainly if the page has no wording of its own. <!-- applies: info -->
- A test or fixture that builds a whole `agent_runs` row or an `AgentContext` by hand gains `committed: null` and a `committed` method (`async () => {}`). <!-- applies: grep **/*.ts* inputFromRequester: (?:true|false) -->

## Conflicts to expect

- An app that edited `apps/web/src/ui/pages/agents/RunPage.tsx`: the `RunCommitted` line is added below `RunErrorAlert`; keep it beside your own failure panel.

## Verify

- `pnpm test --kit kit-agents api packages/kit-agents/tests/api/agent-run-committed.test.ts` passes.
- `pnpm test --kit kit-ui ui packages/kit-ui/tests/ui/run-committed.test.tsx` passes.
