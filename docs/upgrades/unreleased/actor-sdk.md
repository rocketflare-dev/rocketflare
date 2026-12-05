---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin's tools now receive who they act for as `ToolCtx.actor`, `Actor` is exported from `@/plugins/api`, and `pnpm plugin check` warns about every deprecated plugin-API form a plugin uses.

- `AgentToolContext.actor` (`packages/kit-ai/src/tool-loop/internal/context.ts`, optional): set by every context the kit builds for tools that run (chat and a plugin's `streamChat`: the request's person; MCP: the client's person; an agent run and its replay: `runActor`, the requester while their grant holds, else the run's unit; the inventory: the admin). The egress check's stub, whose tools never run, carries none.
- `toolCtx(ctx)` passes it on as `ToolCtx.actor`: optional and `@deprecated No replacement`, required with the plugin majors, like `PluginContext.actor`. A context assembled with no actor gives tools the public actor (`actor-on-every-context`).
- `Actor` is exported from `@/plugins/api` (`./types`), so a plugin's own function can take one and pass it on.
- `SearchKnowledgeContext` and `searchKnowledgeWith` pick `'actor'` from `PluginContext` (optional): every call compiles as before.
- Readers and helpers whose scope picked only `'ability'` now pick `'actor'` too (`MemberListScope`, `InboxScope`, `usageSummaryAs`, `exportEvalCaseAs`, `FeedbackScope` and `listFeedbackAs`, `TraceReader`, `InventoryContextBase` and `tenantInventory`, `RunStreamParams`, `EmitterContext`, `buildConversationStats`' `invocation`): a route passing its `auth` is unchanged.
- `pnpm plugin check` and `pnpm plugin add` warn, by name, about each deprecated row a plugin uses, whether or not its manifest recorded hashes, naming the replacement. Never a failure; it needs the kit's plugin ledger, so it fires in the kit and in a plugin host built from it, not in a copy.

| Deprecated plugin-API form | Replacement | What the old form records |
|---|---|---|
| `recordActivity(db, input)` | `recordActivityAs(db, input, ctx.actor)` | the row with no actor: `actorKind`, `actorUnit`, `actorVia` null, `userId` as given |

The context-taking SDK functions keep their forms: `ingestDocument`, `ingestDocumentFile`, `deleteIngestedDocument`, `memberCan`, `provisionFor`, `searchKnowledge`, `agentCtx`, `eventCtx` and `toolCtx` read the actor from the context they are handed.

## How to apply

- Take the kit's files named above, and `packages/kit-testkit/src/unit.ts` (`makeToolCtx` and `makeAgentToolContext` carry an actor only when given one).
- A copy's own builder of an `AgentToolContext` (a tool list built outside the kit's chat, MCP and agent runtime): set `actor` to the caller's (`auth.actor` in a route, `ctx.actor` in a job).
- A copy's own tool that records activity: `recordActivityAs(db, input, toolCtx(ctx).actor ?? null)`.
- A copy's own service scope typed `Pick<AuthContext, 'ability'>` beside a `tenantId`: add `'actor'`.

## Conflicts to expect

- `apps/web/src/plugins/api/index.ts` and `types.ts` → `Actor` joins the type exports → keep the copy's own members, take the kit's lines.
- `packages/kit-agents/src/governance/inventory.ts` and `apps/web/src/api/routes/agents.ts` → the inventory takes `actor` → take the kit's lines.

## Verify

- `pnpm test api packages/kit-ai/tests/api/tool-actor.test.ts` passes (chat, MCP and agent-run tools see their actor).
- `pnpm test config packages/kit-core/tests/config/tool-ctx.test.ts` passes.
- `pnpm gate` passes.
