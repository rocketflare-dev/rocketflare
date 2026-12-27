---
breaking: false
migrations:
  - integration_mcp_connection_tool_choices.approval also takes 'allow' (a check constraint)
areas: [api, db, shared, ui]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-contracts/./integrations#integrationDeclaredToolsSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpMyToolSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpMyToolsResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpPersonalApprovalSchema
    change: compatible
  - row: kit-contracts/./integrations#updateIntegrationMcpMyToolsRequestSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#resetIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-integrations/./schema#integrationMcpToolExposures
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-ui/./display/mcp#MY_TOOLS_HELP
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMcpServerTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMyMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useRefreshMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useResetMyMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMyMcpTools
    change: compatible
---

## What changed

A person chooses how agents use the tools of an account they connected, looser as well as stricter than their organisation chose, and does so for an integration such as Google as for an AI tool connection.

- What an admin sets to Always allow or Needs approval is where a tool starts. In My connections a person sets any of the three for themselves. What an admin turns Off stays off, and "every tool asks first" still makes every tool ask. Letting a tool that changes things run unasked is confirmed first.
- An integration the code declares lists its tools in My connections once a person connected their account (`PUT /api/integrations/:integrationId/my-tools`). `declaredTools` in the overview is answered to them too, with their own choice in `mine`.
- `Tool.ownChoice` says which tool a call to a person's own account is, and `alwaysAllowOwnTool` keeps "always" as their choice (both from `@rocketflare/kit-sdk`, the function under `/integrations`): for an app whose approval card offers it.

## How to apply

- Generate and apply the migration: it replaces one check constraint and changes no row. <!-- applies: always -->
- An organisation that relied on Needs approval binding everyone: set AI tool connections to "every tool asks first", or the tool to Off. Nobody's stored choice becomes looser by upgrading. <!-- applies: always -->

## Conflicts to expect

None.

## Verify

- My connections → a connected service with a tool on Needs approval: Always allow can be chosen, and the next use does not ask.
