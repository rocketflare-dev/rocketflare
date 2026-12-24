---
breaking: false
migrations: []
areas: [mcp, agents, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./chat/chat-turn#PreparedChatTurn
    change: compatible
  - row: kit-ai/./chat/chat-turn#chatToolsFor
    change: compatible
  - row: kit-ai/./chat/chat-turn#streamChatTurn
    change: compatible
  - row: kit-contracts/./errors#ERROR_CODES
    change: compatible
  - row: kit-contracts/./plugins/api#ERROR_CODES
    change: compatible
  - row: kit-sdk/./ai#ToolCtx
    change: compatible
  - row: kit-sdk/./http#RequestCtx
    change: compatible
  - row: kit-testkit/./unit#ToolCtxOptions
    change: compatible
---

## What changed

A tool can call the service a page's route calls, as the person asking, in chat, after an approval and over MCP.

- `ToolCtx.asPerson()` gives a `PersonCtx`: a route's `RequestCtx` without the request, with the person's rights as they
  are now, the job queue, live refresh, agent starts and the error helpers. `RequestCtx` now extends it and is unchanged
- A service typed `PersonCtx` serves both. One that needs the request itself does not type-check from a tool
- An agent run has nobody to act as, even one a person started: 403 `tool_needs_person`. A role confined to its own
  paths, every external one included, is 403 `role_confined`
- Over an MCP connection without `mcp:write`, or in an organisation that exposes read-only tools, whatever goes through
  `asPerson()` may only read, even when the tool wrongly says that it reads: 403 `read_only_connection`. Postgres itself
  refuses the writes. A tool's own `ctx.db`, `ctx.env` and `fetch` are held only by what the tool declares, as before
- `makeToolCtx` and `makeAgentToolContext` take `asPerson`, `true` or `'read-only'`, for a unit test

Tools that do not call it, approvals, and which tools reach MCP are unchanged.

## How to apply

Nothing to do.

## Conflicts to expect

- `packages/kit-sdk/src/http.ts` → most of `RequestCtx` moved to `person.ts` beside it → take the kit's and re-make the
  app's edit in the file that now holds the member.

## Verify

- `pnpm gate` passes.
