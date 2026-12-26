---
breaking: false
migrations: ["question and question_resume columns on chat_tool_approvals", "account_domain column on integration_connections"]
areas: [api, shared, ui, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-agents/./governance/audit#recordApprovedToolCall
    change: compatible
  - row: kit-agents/./governance/audit#recordToolCall
    change: compatible
  - row: kit-agents/./interrupts/chat-approvals#AnswerChatApprovalDeps
    change: compatible
  - row: kit-ai/./chat/schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./schema#chatToolApprovals
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ChatApprovalAsk
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#ToolCallInfo
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#runApprovedToolCall
    change: compatible
  - row: kit-contracts/./ai/chat#answerChatApprovalRequestSchema
    change: compatible
  - row: kit-contracts/./ai/chat#chatApprovalSchema
    change: compatible
  - row: kit-contracts/./routes/chat#answerChatApprovalRoute
    change: compatible
  - row: kit-contracts/./routes/chat#getChatApprovalRoute
    change: compatible
  - row: kit-sdk/./ai#ToolCallInfo
    change: compatible
  - row: kit-contracts/./integrations#integrationInstallationSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationPolicySchema
    change: compatible
  - row: kit-contracts/./integrations#updateIntegrationInstallationRequestSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationOverviewRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationInstallationRoute
    change: compatible
  - row: kit-integrations/./connections#assertMayConnect
    change: compatible
  - row: kit-integrations/./mcp#ensureMcpInstallation
    change: compatible
  - row: kit-integrations/./schema#integrationInstallations
    change: compatible
  - row: kit-sdk/./schema-symbols#integrationInstallations
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useIntegrationOverview
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useUpdateIntegrationInstallation
    change: compatible
  - row: kit-integrations/./callback#CALLBACK_ERROR_CODES
    change: compatible
  - row: kit-contracts/./integrations#integrationConnectionSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationDescriptorSchema
    change: compatible
  - row: kit-contracts/./integrations#startIntegrationConnectionResponseSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#disconnectIntegrationConnectionRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationConnectionsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#startIntegrationConnectionRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#startIntegrationMcpConnectionRoute
    change: compatible
  - row: kit-integrations/./client/acting#ActingRequest
    change: compatible
  - row: kit-integrations/./connect#ConnectState
    change: compatible
  - row: kit-integrations/./connections#listConnectionsAs
    change: compatible
  - row: kit-integrations/./define#IntegrationDefinition
    change: compatible
  - row: kit-integrations/./define#McpIntegrationDeclaration
    change: compatible
  - row: kit-integrations/./define#McpIntegrationSpec
    change: compatible
  - row: kit-integrations/./schema#integrationConnections
    change: compatible
  - row: kit-sdk/./integrations#IntegrationDefinition
    change: compatible
  - row: kit-sdk/./integrations#McpIntegrationDeclaration
    change: compatible
  - row: kit-sdk/./schema-symbols#integrationConnections
    change: compatible
  - row: kit-ui/./display/integrations#ownerOf
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useTurnOffIntegrationConnection
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMcpServerConnections
    change: compatible
  - row: kit-integrations/./define#McpIntegrationTool
    change: compatible
  - row: kit-sdk/./integrations#McpIntegrationTool
    change: compatible
---

## What changed

Chat knows what day it is for the person, an approved tool call that failed is shown as failed with the reason, and Connect works on an integration nobody has set up before.

- Every chat turn tells the model today's date and the person's time zone: the browser's, else the organisation's setting. It gives the day, not the time, so the prompt cache holds. A plugin's own `streamChat` prompt is unchanged.
- A tool call a person approved in chat counts as failed when the tool answers `{ error }`, not only when it throws. A tool that says so another way sets `isFailure`.
- A remote MCP server that refuses a call is said to have refused it, and the model reads the server's reason, marked as untrusted. Before, every refusal read "did not answer". The reason is never logged.
- A remote MCP server that asks the person something before it acts (MCP form elicitation, as Google's servers do before a write) has its question shown on the approval card in chat, with its own choices; the same call is then sent again with the answer. It holds for declared MCP integrations and AI tool connections alike, whatever the server. A tool set to run without asking shows only the server's question; one that asks shows the kit's card first, then the server's.
- A question the app cannot show (free text, several fields, a page to open), and any question in an agent run, fails with that reason, and the model is told not to try again.
- An admin chooses Always allow, Needs approval or Off for each tool of a declared MCP integration, on its card in Settings → Integrations, as for an AI tool connection. The `approval` its code sets is where each tool starts. The choices are kept in the installation's `policy.tools`, and a change is in the activity log.
- In chat the model is told how each tool that acts runs now (allowed, or needs approval), after its description. It went by earlier replies before, and could say a change waited for an approval nobody was asked for once an admin had set the tool to Always allow. A tool must set `sideEffects: true` to be told of as allowed.
- Connecting again after a disconnect works. The old connection's row stays and held the only slot, so the sign-in ended in "Something went wrong"; a fresh connect now renews that row.
- A remote MCP server's description of a tool is kept whole. The model is still sent its first 2,000 characters, now told when there is more, and reads the rest with `mcp_tool_instructions`, offered only when something was cut. Before, a long one was cut without a word.
- A declared MCP integration can hold several of a vendor's servers, one per product, behind one sign-in: `servers` instead of `url` and `tools`. An admin turns each product on or off, a sign-in asks only for the permissions of those that are on, and a product that fails, or that a person gave no permission for, leaves the others working. An integration with one server is as it was. A tool may be declared with `reads: true`, so Settings shows it as one that only reads before anyone has connected; what runs without asking still goes by the server's own word. The Settings page of an integration with tools is in tabs, Products (when it has several), Tools and Configuration, with the tab in `?view=`.
- An integration can name the account from the sign-in's `id_token` (`account`). An admin may then limit it to accounts of the organisation's domains: another is refused at the sign-in, and one connected earlier stops being used.
- The admin's card of an integration only people connect says On or Turned off, and has Turn on. It said "Not connected" before, with nothing there to connect.
- The chat's Connect card offers Reconnect for an account that must be connected again. It said the account was connected before.
- A failing `onConnected` after a sign-in is logged. Before, it left no trace.
- Connect in Settings → Integrations turns on an integration that has never been set up. Before, it was refused as turned off until an admin turned it off and on.
- A new `.gitattributes` has GitHub collapse Drizzle's schema snapshots in a pull request.

## How to apply

- A tool of the app's own that answers `{ error }` for something that is not a failure, and asks for approval: set `isFailure: () => false` on it. <!-- applies: info -->

- A declared MCP integration whose server asks the person itself: give its write tools `approval: 'never'` and `surfaces: ['chat']`, so only the server's question shows, and no agent run makes the change with nobody asked. A change the server does not question then runs at once.
- Generate and run the migration: two nullable columns on `chat_tool_approvals`, one on `integration_connections`.

## Conflicts to expect

- A `.gitattributes` of the app's own: keep it, and add the kit's one line.

## Verify

- In chat, ask "what is the date today?": the answer is today's date.
