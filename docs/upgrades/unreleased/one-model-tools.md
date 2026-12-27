---
breaking: false
migrations:
  - "integration_mcp_servers.share_organisation_account (boolean, default false): agents may use the organisation's connection for a person with none of their own"
  - "integration_installations.policy: shareOrganisationAccount set to true on every row but AI tool connections' own (custom SQL, see the steps)"
areas: [api, db, ui, shared, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-contracts/./integrations#addIntegrationMcpServerRequestSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationDeclaredToolsSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationInstallationSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpExposureChangedSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpMyToolsResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpServerListResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpServerSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationMcpServerToolsResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewItemSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationOverviewResponseSchema
    change: compatible
  - row: kit-contracts/./integrations#integrationPolicySchema
    change: compatible
  - row: kit-contracts/./integrations#updateIntegrationInstallationRequestSchema
    change: compatible
  - row: kit-contracts/./integrations#updateIntegrationMcpServerRequestSchema
    change: compatible
  - row: kit-contracts/./routes/integrations#addIntegrationMcpServerRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#getIntegrationOverviewRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationMcpServersRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#listIntegrationMcpToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#refreshIntegrationMcpToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#resetIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationInstallationRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationMcpMyToolsRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationMcpServerRoute
    change: compatible
  - row: kit-contracts/./routes/integrations#updateIntegrationMcpToolsRoute
    change: compatible
  - row: kit-integrations/./client/acting#ActingRequest
    change: compatible
  - row: kit-integrations/./client/client#ActingParty
    change: compatible
  - row: kit-integrations/./connections#IntegrationsScope
    change: compatible
  - row: kit-integrations/./connections#assertMayConnect
    change: compatible
  - row: kit-integrations/./define#IntegrationDefinition
    change: compatible
  - row: kit-integrations/./define#McpIntegrationDeclaration
    change: compatible
  - row: kit-integrations/./define#McpIntegrationTool
    change: compatible
  - row: kit-integrations/./mcp#ensureMcpInstallation
    change: compatible
  - row: kit-integrations/./mcp#withFreshMcpTools
    change: compatible
  - row: kit-integrations/./schema#integrationInstallations
    change: compatible
  - row: kit-integrations/./schema#integrationMcpServers
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-sdk/./integrations#IntegrationDefinition
    change: compatible
  - row: kit-sdk/./integrations#McpIntegrationDeclaration
    change: compatible
  - row: kit-sdk/./integrations#McpIntegrationTool
    change: compatible
  - row: kit-sdk/./schema-symbols#integrationInstallations
    change: compatible
  - row: kit-testkit/./integrations#ConnectOptions
    change: compatible
  - row: kit-ui/./display/mcp#allowWritesWords
    change: compatible
  - row: kit-ui/./display/mcp#policyOverrideNote
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useIntegrationOverview
    change: compatible
  - row: kit-ui/./hooks/useIntegrations#useUpdateIntegrationInstallation
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useAddMcpServer
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useIntegrationMcpServers
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMcpServerTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useMyMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useRefreshMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useResetMyMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMcpServer
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMcpTools
    change: compatible
  - row: kit-ui/./hooks/useMcpServers#useUpdateMyMcpTools
    change: compatible
---

## What changed

Admins choose Always allow, Needs approval or Off for every integration's tools, turn its products on or off, and decide whether agents may use the organisation's account for people without their own.

- An integration with ordinary tools (`defineIntegration({ tools })`) has the Tools tab an MCP one has: an admin's choice for each tool, and in My connections a person's own for the account they connected, looser included, except one an admin turned Off. With no choice made a tool is what its code says. A choice holds from the next call
- A tool set to Needs approval is not offered on the app's own `/mcp`, where nobody can be asked
- `defineIntegration({ products })` gives an ordinary integration products behind one sign-in, as `servers` does for MCP: `packages/kit-integrations/README.md`
- **Access**: an integration, or an AI tool connection, that takes either kind of account no longer lends the organisation's to a person who has not connected theirs. An admin shares it with a switch, off for a new one. Existing ones are marked shared by the migration, so nothing stops working
- A person with no account to use for an integration is asked to connect at once, before any approval and before a tool's `approvalCard` is worked out: for ordinary tools, products, declared MCP and AI tool connections alike. Before, they could approve a call that then said "not connected". A tool used right after connecting, in the same answer, is refused once and never run unasked; the next message has it with its own approval
- The database reads that build a chat turn's integration tools no longer grow with the number of integrations
- `client.fetch(url, { countsForHealth: false })`: a 5xx, a timeout or a rate limit of that call does not mark the connection as failing, for one product of several behind a sign-in. A refused sign-in always counts. The kit's own calls to the servers of a declared MCP integration with `servers` do this
- A sign-in the vendor stopped until its administrator approves says so (`consent_required`, or Microsoft's AADSTS65001, 90094 and 90095), where it said the connection was cancelled
- `alwaysAllowWarning` on an integration's tool, or on a declared MCP tool: a sentence shown under the kit's own words before an admin or a person chooses Always allow for it, a tool that only reads included. `Tool.ownChoice.warning` carries it to an approval
- An integration's page in Settings says when AI tool connections are off for the organisation, which leaves everyone without its tools, and has the button that turns them on for whoever may
- `ctx.integrations.client` and `ctx.integrations.mcp`, called by the app's own code, are unchanged, as is work nobody asked for (an event, a schedule)
- A person's looser choice no longer counts while their account needs reconnecting
- `pnpm cli integrations tools | products | share`
- `connectAs` in the test kit takes `shared`

## How to apply

- After generating this release's migration and before running it, keep existing integrations lending the organisation's account: run `pnpm db:generate --custom --name share-existing-accounts`, put the SQL below in the file it makes, then run `pnpm db:migrate`. Without it agents ask people to connect their own account where they used the organisation's.

    ```sql
    UPDATE "integration_installations"
    SET "policy" = "policy" || '{"shareOrganisationAccount": true}'::jsonb
    WHERE "integration_id" <> 'mcp' AND NOT ("policy" ? 'shareOrganisationAccount');--> statement-breakpoint
    UPDATE "integration_mcp_servers" SET "share_organisation_account" = true WHERE "ownership" = 'both';
    ```

    <!-- applies: always; done: apps/web/migrations/*.sql shareOrganisationAccount -->

- Tell each organisation's admin to review "Share the organisation's account with everyone" on every integration that takes both kinds of account: on, anyone who may use it can ask an agent to read whatever that account can. <!-- applies: info -->
- In a test that connects an integration of `ownership: 'both'` with `connectAs(..., { owner: 'org' })` and calls its tools as a person, add `shared: true`, or expect `not_connected`. <!-- applies: grep apps/**/*.ts owner: 'org' -->
- A test that builds an integration's tools as a person and expects `requiresApproval`, `egress` or an approval card must connect an account first (`connectAs`), and build the tools again after connecting. <!-- applies: grep apps/**/*.ts integrationTools -->
- An integration whose tools use several products of one vendor: pass `countsForHealth: false` on the calls whose failure says nothing about the sign-in, never on the one `health` makes. <!-- applies: info -->
- An app whose own approval card offers "Always allow" (`alwaysAllowOwnTool`): show `ownChoice.warning` before taking that answer. <!-- applies: grep apps/**/*.ts* alwaysAllowOwnTool -->
- Remove any page or setting of the app's own that turns an integration's tools on, off or to approval: the integration's card does it. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/api/routes/integrations.ts` → the scope it builds also carries what a tool is built with (`tools`) → take the kit's line; without it the Tools tab of an integration with ordinary tools stays empty
- `packages/kit-integrations/src/client/tools.ts` and `client/acting.ts` → tool choices and the sharing rule → keep the kit's checks around any change of the app's own

## Verify

- `pnpm test api`
- Settings → AI tool connections → Off, then an integration that is on: its page says nobody can use its tools, with the button to turn them on
- Settings → Integrations → an integration with tools: the Tools tab lists them, and one set to Off leaves chat
- `SELECT integration_id, policy->'shareOrganisationAccount' FROM integration_installations;` is `true` for each that was there before
