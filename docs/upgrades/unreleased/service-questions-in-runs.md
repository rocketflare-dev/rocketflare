---
breaking: false
migrations: ["question_resume column on agent_run_interrupts"]
areas: [api, shared, ui, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-agents/./governance/audit#ToolAuditDeps
    change: compatible
  - row: kit-agents/./schema#agentRunInterrupts
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#InterruptRequest
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ToolLoopJournal
    change: compatible
  - row: kit-contracts/./ai/agui#kitCustomPayloadSchema
    change: compatible
  - row: kit-contracts/./ai/interrupts#AgentInterruptSpec
    change: compatible
  - row: kit-contracts/./ai/interrupts#agentRunInterruptSchema
    change: compatible
  - row: kit-contracts/./ai/interrupts#interruptInboxItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationDeclaredToolsSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewResponseSchema
    change: compatible
  - row: kit-contracts/./registry/agents#buildAgentContracts
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./routes/agents#getAgentRunRoute
    change: compatible
  - row: kit-contracts/./routes/agents#listInterruptsRoute
    change: compatible
  - row: kit-contracts/./routes/agents#resolveInterruptRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationOverviewRoute
    change: compatible
  - row: kit-integrations/./define#McpIntegrationTool
    change: compatible
  - row: kit-sdk/./ai#InterruptRequest
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./integrations#McpIntegrationTool
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#answerRun
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#parkOnAsk
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#readRun
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useIntegrationOverview
    change: compatible
---

## What changed

An agent run can now put a remote server's own question to a person, as chat does: the run waits, and the same call goes out again with the answer.

- A remote MCP server that asks before it acts (MCP form elicitation, as Google's servers do) no longer fails in an agent run. Its question is an ask of the run, of kind `choice`, with the server's words and choices, on the run page and in the inbox.
- Whoever may approve that agent's calls answers it: `approvers`, else the organisation's admins. Nothing new decides who.
- An agent needs no change if its loop is given `ctx.journal` (`agentCtx(ctx).toolLoop` gives it). Several questions in one turn are one wait, and calls beside them run once.
- A `choice` ask may carry `tool` (the call it is about) and `rejectLabel`. A screen of the app's own that draws asks should show both.
- A tool of a declared MCP integration may set `approvalInRuns: 'ask'` beside `approval: 'never'`: it runs without our approval in chat, where the server asks, and asks in an agent run, until an admin chooses Always allow for it in Settings.

## How to apply

- Generate and run the migration: one nullable column, `question_resume`, on `agent_run_interrupts`.
- A declared MCP integration whose write tools are `approval: 'never'` with `surfaces: ['chat']` because their server asks: to offer them to agents too, drop `surfaces` and set `approvalInRuns: 'ask'`. <!-- applies: grep apps/web/src/**/*.ts surfaces:\s*\['chat'\] -->
- A screen of the app's own that answers a run's asks: draw a `choice` ask's options and send the chosen `value`, since a server's question comes as one. <!-- applies: grep apps/web/src/**/*.ts* answerAgentRun -->

## Conflicts to expect

None.

## Verify

- `pnpm db:generate --check` applies cleanly.
