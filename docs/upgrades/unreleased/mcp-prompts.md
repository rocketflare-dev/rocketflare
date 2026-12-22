---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
---

## What changed

A domain or a plugin can give MCP clients slash commands (`mcpPrompts`) and a line of the server's instructions (`mcpInstructions`), offered only while the unit is open to the person.

- `ServerPlugin.mcpPrompts` takes `McpPromptDef`s (`@rocketflare/kit-sdk/plugin-types`): `/mcp` serves `prompts/list` and `prompts/get`, each prompt rendering one user message from the typed arguments, with an optional ability `guard`.
- `ServerPlugin.mcpInstructions` is appended to the instructions a client reads on connecting.
- The `prompts` capability is declared on every handshake (`listChanged: false`): a caller with no prompt gets an empty list.
- `createApp` calls `assertMcpPrompts(units)`: a prompt name two units share, or one outside `^[A-Za-z0-9_-]{1,64}$`, stops the app's build.

## How to apply

- In `apps/web/src/api/index.ts`, import `assertMcpPrompts` from `@rocketflare/kit-mcp/mcp-router` and call `assertMcpPrompts(units)` in `createApp`, after `assertNoReservedPluginPaths(units)`. <!-- applies: edited apps/web/src/api/index.ts; done: apps/web/src/api/index.ts assertMcpPrompts\(units\) -->
- Give a unit MCP slash commands with `mcpPrompts` and a starting hint with `mcpInstructions` in its `defineDomain` or `ServerPlugin`; the rules are in `.claude/rules/kit/tools.md`, "MCP prompts and instructions". <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/api/index.ts` → one import and one `assertMcpPrompts(units)` line in `createApp` → keep the app's edits and add both.

## Verify

- `pnpm test --kit kit-mcp` passes.
- `pnpm gate` passes.
