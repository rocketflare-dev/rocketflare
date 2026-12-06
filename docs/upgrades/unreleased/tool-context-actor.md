---
breaking: true
migrations: []
areas: [api, ai, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./knowledge/tools#AgentToolContext
    change: breaking
  - row: kit-sdk/./ai#AgentToolContext
    change: breaking
  - row: kit-sdk/./ai#ToolCtx
    change: breaking
  - row: kit-sdk/./ai#AgentCtx
    change: breaking
  - row: kit-sdk/./types#PluginContext
    change: breaking
  - row: kit-agents/./governance/inventory#tenantInventory
    change: compatible
---

## What changed

Every plugin context and tool context names who it acts for: `actor` is required on `PluginContext` and `AgentToolContext`, beside the `contracts`, `platform` and `units` they already required.

- A context the kit builds always carried one; a context built by hand (a plugin's test) must now pass one.
- `tenantInventory` takes an optional `actor` of any kind; its tools are built and never run, so none stands in as the public actor.

## How to apply

- Where the app or a plugin test builds an `AgentToolContext` or a plugin context by hand, pass `actor`: the person's (`personActor(...)`), a unit's system actor, or `PUBLIC_ACTOR` for one that names nobody.

## Conflicts to expect

None.

## Verify

- `pnpm typecheck` passes.
