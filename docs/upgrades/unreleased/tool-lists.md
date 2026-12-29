---
breaking: false
migrations: [mcp-tools-cache]
areas: [api, db, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#ToolLoopEvent
    change: compatible
  - row: kit-contracts/./registry/agents#AGENT_RUN_EVENT_DATA
    change: compatible
  - row: kit-contracts/./registry/agents#agentToolEndEventDataSchema
    change: compatible
  - row: kit-ui/./components/agents/timeline/timelineModel#RunWorkStats
    change: compatible
  - row: kit-ai/./knowledge/tools#AgentToolContext
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runApprovedToolCall
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpPolicySchema
    change: compatible
  - row: kit-contracts/./integrations#updateIntegrationMcpPolicyRequestSchema
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./registry/jobs#CORE_JOB_VARIANTS
    change: compatible
  - row: kit-contracts/./registry/jobs#buildJobSchemas
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationMcpPolicyRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationMcpPolicyRoute
    change: compatible
  - row: kit-integrations/./client/client#createIntegrationClient
    change: compatible
  - row: kit-integrations/./define#IntegrationRequestInit
    change: compatible
  - row: kit-integrations/./health#HealthEnv
    change: compatible
  - row: kit-integrations/./mcp#probeMcpConnection
    change: compatible
  - row: kit-integrations/./mcp#withFreshMcpTools
    change: compatible
  - row: kit-integrations/./schema#integrationOrgSettings
    change: compatible
  - row: kit-integrations/./unit#kitIntegrationsUnit
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./integrations#IntegrationRequestInit
    change: compatible
  - row: kit-ui/./hooks/useManageableMcpServers#useManageableMcpServers
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMcpPolicy
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMcpPolicy
    change: compatible
---

## What changed

Lists of tools from MCP servers are kept for as long as the organisation chooses and fetched in the background, so an answer no longer waits for them, and a failed tool call is an error in traces.

- An answer uses the kept list of tools at any age. An old one is fetched once, by the new job `integrations.list-tools` or the hourly check. Only a server never listed before is waited for.
- Settings → Integrations → MCP servers has "How long to keep each service’s list of tools": 15 minutes, 1 hour (the start), 6 hours or 24 hours. It replaces each server's own caching time.
- Calls that share a client read the credential once and refresh it once. The hourly check opens one session for a connection instead of listing every product's tools.
- A connection's state is settled for the whole organisation in one query, and a change of state is logged as `integration connection changed state`.
- Spans: `integration.fetch <id>` names the product (`rocketflare.integration.product`) and ends as an error at 400 or above; a tool whose service failed ends as an error with a type (`Tool.failureType`); a tool the caller holds is marked `rocketflare.tool.held`; a tool called over the app's own MCP server is the active span while it runs, so what it does nests under it; the hourly check has a trace. A call that never ran has a span too, with why: `unknown_tool`, `invalid_input`, `refused` or `call_limit`. `load_tools` says which tools it loaded (`rocketflare.tools.loaded`).
- A run's Usage tab says how many calls of each tool failed, a failed service included, and which tools were loaded and never used.
- The rules for a unit's server code say what is traced for you and what a new job, step or tool must trace and log itself (`.claude/rules/kit/plugin-server.md`, "Traces and logs").
- With content off (`OBSERVABILITY_CAPTURE_CONTENT`, or `content: false` on a trace), a failed tool's span keeps the kind of failure and no longer its words, which are its output.

## How to apply

- Take the migration: it adds `mcp_tools_cache_minutes` to `integration_org_settings`, 60 for every organisation.
- Where the app filters what its telemetry may send, let the new names out: `integration.fetch`, `rocketflare.integration.product` and `rocketflare.tool.held`. <!-- applies: grep "gen_ai.tool.name" apps/web/src -->

## Conflicts to expect

- `packages/kit-testkit/migrations/`, in an app that changed a kit table: take the kit's files, then run `node scripts/codemod/kit-app-fixture.mjs`.

## Verify

- `pnpm gate` passes.
