---
breaking: false
migrations: []
areas: [api, ui, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./governance/audit#recordApprovedToolCall
    change: compatible
  - row: kit-agents/./governance/inventory#governanceFindings
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ToolMcpOptions
    change: compatible
  - row: kit-contracts/./ai/governance#InventoryTool
    change: compatible
  - row: kit-contracts/./ai/governance#InventoryUnit
    change: compatible
  - row: kit-contracts/./ai/governance#unitInventoryResponseSchema
    change: compatible
  - row: kit-contracts/./mcp#McpToolListing
    change: compatible
  - row: kit-contracts/./mcp#mcpToolListResponseSchema
    change: compatible
  - row: kit-contracts/./routes/agents#agentInventoryRoute
    change: compatible
  - row: kit-contracts/./routes/mcp#listMcpToolsRoute
    change: compatible
  - row: kit-sdk/./ai#ToolMcpOptions
    change: compatible
  - row: kit-tools/./dev/tool-egress#toolEgressReport
    change: compatible
  - row: kit-ui/./hooks/useMcp#mcpToolsQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useMcp#useMcpTools
    change: compatible
  - row: kit-ui/./hooks/useUnitInventory#useUnitInventory
    change: compatible
---

## What changed

A tool that asks for approval can now be offered over MCP, where the kit asks nobody, if its author writes why.

- **The standing rule changes.** Until now no tool with `requiresApproval` or `requiresApprovalWhen` reached an MCP
  client. Now one does when it declares `mcp: { withoutApproval: '<why>' }`; without it, nothing changes, and chat and
  agent runs ask as before. No tool the kit ships declares it. A plugin's later release might
- Such a tool runs on the connected app's own question to its person, if that app asks one. It follows the ordinary MCP
  rules: MCP on, who may connect, the exposure, `mcp:write`, the person's own permissions. An organisation on "Enable
  all" offers it without a new choice; under "Selected" an admin ticks it; "Read only" never offers it. A tick made before the tool asked for approval counts
  again: it was given for a tool that ran over MCP with nobody asked, which is what this one does
- It always lists as a write, and as destructive whatever its annotations say. The gate and `pnpm plugin check` fail a
  reason that is blank or that contradicts the tool. An organisation's autonomy limit on the unit, `approve` or
  `suggest`, refuses it on MCP
- Settings → MCP server marks it and shows the author's reason. Each call writes a `tool.called` audit row before it
  runs, with `surface: 'mcp'` and no approval
- Every handler is told where its call came from: `call.surface` is `chat`, `agents` or `mcp`

## How to apply

- An app or a plugin whose tool should be offered this way adds `mcp.withoutApproval`. Read "The answers" in
  `.claude/rules/kit/tools.md` first: a handler that compares `call.approvedState` must not do so when `call.surface`
  is `mcp`, where there is none
- An app whose tests compare a handler's second argument exactly adds `surface` to what they expect

## Conflicts to expect

- `apps/web/src/ui/pages/settings/Mcp.tsx` → a tool's row can carry the author's reason → take the kit's and re-make the
  app's edit.
- `apps/web/src/ui/pages/settings/UnitInventory.tsx` → the approval column can say "Not over MCP" → take the kit's and
  re-make the app's edit.

## Verify

- `pnpm gate` passes.
