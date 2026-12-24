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
- `ToolCtx` has a new member: a test or a helper that writes one out by hand needs `asPerson`. Build it with
  `makeToolCtx`
- `SELECT … FOR UPDATE` counts as a write on such a connection
- `makeToolCtx` and `makeAgentToolContext` take `asPerson`, `true` or `'read-only'`, for a unit test
- In chat, and in a unit's own `streamChat`, a call of a tool that writes or may send data out now asks who the person is
  at that moment and builds `tools(ctx)` again for them. Somebody removed, signed out, given another role or switched to
  another organisation while a reply runs is held to it from the next such call
- `apiKeyId` was always `null` for an AI client over MCP, not only for a browser session: `actor.via` tells them apart

Approvals, and which tools reach MCP, are unchanged.

## How to apply

- Check each tool with `sideEffects` or `egress` whose `tools(ctx)` builder keeps something for a turn's later calls, such
  as a list declared inside it: move that outside the builder.
  <!-- applies: grep apps/web/src/** streamChat\( -->

## Conflicts to expect

- `packages/kit-sdk/src/http.ts` → most of `RequestCtx` moved to `person.ts` beside it → take the kit's and re-make the
  app's edit in the file that now holds the member.

## Verify

- `pnpm gate` passes.
