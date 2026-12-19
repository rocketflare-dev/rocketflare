---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/chat-turn#prepareChatTurn
    change: compatible
---

## What changed

A chat turn, an agent run's step, an `/mcp` message, `ctx.ai.structured`, a knowledge search and a facts read start their independent reads together and judge them in the old order, so each waits for fewer database round trips.

- Chat (`prepareChatTurn`, `/api/agui/run`, kit-sdk's `streamChat`): the caps, the resolve, the prompt and the history start together; the AG-UI route also starts its thread and replay lookups and no longer re-reads the transcript for `MESSAGES_SNAPSHOT` (`PreparedChatTurn.transcript`). Refusals keep their order: the conversation's 403 and 404, then 429, then 503, and nothing is written before them.
- `prepareChatTurn` takes the conversation as a row or a promise (the app's chat route hands `conversationForTurnAs(…)` unawaited), `resolved` and `userMessage` as values or promises, and an optional `conversationId`.
- `assertChatBudget` reads the organisation's and the person's spend together.
- The tool list: the units' builders and the knowledge tools' reads run together; `toolsFor('chat' | 'mcp')` reads the unit autonomy limits alongside the build when a unit contributes tools. `unitAutonomyLimits` is remembered per invocation (`forgetUnitAutonomyLimits`; the limit writes forget it).
- An agent run's execute step: after the run's row, its gates (the event sequence, the tenant, the unit, the cancel poll) start together, then the rest (the model, the requester, the asks, the budget chain, the run tree's spend, the autonomy limit) with the version check: three round trips before the agent runs, and still no model resolved for a suspended organisation.
- `/mcp`: the member's row and their access are read together, with the unit limits for `tools/list` and `tools/call`; `initialize`, its notifications, `ping` and `server/discover` resolve the caller but build no tool list.
- `ctx.ai.structured`: the unit, the organisation, both caps and the resolve start together; the prompt follows the organisation's name.
- Knowledge search starts the embeddings and reranker configs, the lexical leg and its terms check alongside the query embedding; facts reads name every domain row of a type in one `IN (…)` read (`domainLabels`), with the staging and promoted names.
- kit-core `db/internal/in-order.ts` (new): `inOrder` (start together, throw the first rejection in list order) and `started`.
- Test kit: `fixtures/statements` adds `timeline` and `roundTrips(timeline)`, the reads waited for one after another, counted rather than timed.

## How to apply

- Nothing to do for code that calls the kit's chat, agents, MCP, `ctx.ai` or knowledge entry points: the parallel reads come with the release. <!-- applies: info -->
- Where the app's own chat route awaits `conversationForTurnAs` before `prepareChatTurn`, hand it the promise instead (`prepareChatTurn(c, conversationForTurnAs(…), content)`) so the conversation is read with the rest; awaiting it still works. <!-- applies: grep apps/web/src/** await conversationForTurnAs\( -->
- Where the app's own code writes `autonomy_limits` other than through `setAutonomyLimitAs` / `removeAutonomyLimitAs`, and builds a chat or MCP tool list in the same invocation, call `forgetUnitAutonomyLimits(db, tenantId)` after the write. <!-- applies: grep apps/web/src/** (insert|update|delete)\(autonomyLimits\) -->

## Conflicts to expect

- `apps/web/src/api/routes/chat.ts`, in an app that edited it: keep the app's change and take the unawaited `conversationForTurnAs`.
- `packages/kit-agents/src/runtime/internal/runtime.ts`, `packages/kit-ai/src/chat/chat-turn.ts` and `packages/kit-mcp/src/mcp-router.ts`, in an app that edited them: keep the app's change and take the kit's started reads.

## Verify

- `pnpm test --kit kit-ai,kit-agents,kit-mcp api packages/kit-ai/tests/api/chat-turn-reads.test.ts packages/kit-agents/tests/api/agent-run-invocation-cache.test.ts packages/kit-mcp/tests/api/mcp-reads-per-method.test.ts` passes.
- `pnpm gate` passes.
