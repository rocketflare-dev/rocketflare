---
breaking: false
migrations:
  - "integration_installations, integration_connections, integration_credentials, integration_refresh_claims: an organisation's installation of an integration, the connections under it, their sealed credentials and the single-flight refresh claims (0055_kit-integrations)"
  - "integration_act_as_consents: a person's recorded consent that a trigger may act as them (0056_kit-integrations-act-as)"
  - "agent_runs.act_as_user_id: the person an event-started run acts as on integrations (0058_agent-runs-act-as)"
  - "integration_daily_counters, and notice memory columns on connections and installations: the health states, their notifications and the expiry reminders (0057_kit-integrations-health)"
  - "integration_org_settings, integration_mcp_servers, integration_mcp_tool_exposures, integration_installations.base_url and integration_connections.mcp_server_id: the organisation's MCP server policy (off until set), the remote MCP servers an admin adds with their cached tools and per-tool decisions, and an installation's admin-entered address (0059_kit-integrations-mcp)"
  - "integration_mcp_servers.oauth and integration_mcp_servers.oauth_client_enc: what OAuth discovery found for a remote MCP server, and the client a registration gave the app, sealed (0060_kit-integrations-mcp-oauth)"
  - "integration_mcp_servers.protocol and integration_mcp_servers.tools_cache: the MCP era and version a remote server was found to speak, and the caching hints of its cached tool list (0061_kit-integrations-mcp-protocol)"
  - "integration_installations.mcp_tools: a declared MCP integration's cached tool list and its caching hint (0064_kit-integrations-mcp-declared)"
  - "integration_mcp_tool_exposures.approval and integration_mcp_servers.logo, then integration_mcp_servers.trust and integration_mcp_tool_exposures.exposed dropped: each remote tool's one choice (allow, ask, off), mapped from the server's trust and the tool's switch so that nothing offered changes, and the server's logo as a data URL (0065_kit-integrations-mcp-approval, 0066_kit-integrations-mcp-approval-cleanup)"
areas: [api, database, config, plugins, roles, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-sdk/./plugin-types#UserMenuLink
    change: compatible
  - row: kit-sdk/./ui-wiring#UserMenuLink
    change: compatible
  - row: kit-ui/./components/plugins/plugin-slots#UserMenuLink
    change: compatible
  - row: kit-ai/./tool-loop/agent-loop#Tool
    change: compatible
  - row: kit-sdk/./ai#Tool
    change: compatible
  - row: kit-core/./admin/admin-console#LeaveSupportDeps
    change: compatible
  - row: kit-core/./admin/admin-console#SetGlobalAdminDeps
    change: compatible
  - row: kit-contracts/./registry/contracts#KitContractsFrom
    change: compatible
  - row: kit-contracts/./registry/contracts#buildKitContracts
    change: compatible
  - row: kit-contracts/./registry/features#CORE_FEATURES
    change: compatible
  - row: kit-contracts/./registry/features#CORE_FEATURE_FLAGS
    change: compatible
  - row: kit-contracts/./registry/features#buildFeatureContracts
    change: compatible
  - row: kit-contracts/./registry/features#buildFeatures
    change: compatible
  - row: kit-contracts/./registry/permissions#CORE_SUBJECTS
    change: compatible
  - row: kit-contracts/./registry/subjects#SubjectShapes
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
  - row: kit-core/./units/units#KIT_UNIT_IDS
    change: compatible
  - row: kit-testkit/./conformance/routes/host#Without
    change: compatible
  - row: kit-sdk/./plugin-types#ServerPlugin
    change: compatible
  - row: kit-sdk/./secrets#openSecret
    change: compatible
  - row: kit-sdk/./secrets#sealSecret
    change: compatible
  - row: kit-sdk/./secrets#signState
    change: compatible
  - row: kit-sdk/./secrets#verifyState
    change: compatible
  - row: kit-agents/./definition#AgentContext
    change: compatible
  - row: kit-agents/./schema#agentRuns
    change: compatible
  - row: kit-ai/./knowledge/tools#AgentToolContext
    change: compatible
  - row: kit-contracts/./ai/audit#AUDIT_EVENT_TYPES
    change: compatible
  - row: kit-contracts/./ai/audit#AuditEventType
    change: compatible
  - row: kit-contracts/./ai/audit#auditEventSchema
    change: compatible
  - row: kit-contracts/./ai/audit#auditExportLineSchema
    change: compatible
  - row: kit-contracts/./ai/audit#auditExportQuerySchema
    change: compatible
  - row: kit-contracts/./home#homeSummarySchema
    change: compatible
  - row: kit-contracts/./routes/agents#exportAuditRoute
    change: compatible
  - row: kit-contracts/./routes/home#getHomeSummaryRoute
    change: compatible
  - row: kit-core/./home/home#HomeContext
    change: compatible
  - row: kit-core/./home/home#HomeUnitSection
    change: compatible
  - row: kit-sdk/./ai#AgentContext
    change: compatible
  - row: kit-sdk/./ai#AgentCtx
    change: compatible
  - row: kit-sdk/./ai#ToolCtx
    change: compatible
  - row: kit-sdk/./emit#AgentEventBinding
    change: compatible
  - row: kit-sdk/./emit#AgentEventTrigger
    change: compatible
  - row: kit-sdk/./emit#EventCtx
    change: compatible
  - row: kit-sdk/./jobs#BackgroundMethods
    change: compatible
  - row: kit-sdk/./schema-symbols#agentRuns
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#readRun
    change: compatible
  - row: kit-testkit/./fixtures/agent-runs#startRun
    change: compatible
  - row: kit-testkit/./integration#runAgent
    change: compatible
  - row: kit-ui/./hooks/useHome#homeSummaryQueryOptions
    change: compatible
  - row: kit-ui/./hooks/useHome#useHomeSummary
    change: compatible
  - row: kit-sdk/./types#KitSchema
    change: compatible
  - row: kit-core/./units/units#UnitHooks
    change: compatible
  - row: kit-ui/./components/chat/UnitChatCards#chatCardComponent
    change: compatible
---

## What changed

The kit gains `kit:integrations`: one installation, connection and sealed-credential model that a provider joins by declaring `defineIntegration`, and a keyring whose sealed values name their key and bind to their row.

- New package `@rocketflare/kit-integrations`: four tenant tables, the installation and connection services (abilities asked of the row), a nightly job that re-seals credentials under the current key, and the `integrations` flag (on where shipped).
- New subjects `Integration` and `IntegrationConnection` in the role matrix: owner and admin manage both, a member reads `Integration` and manages their own user connections, support reads. `withCells` and `withAppRoles` change them like any other cell.
- `sealSecret` and `openSecret` now write `v1.<key id>.<value>` and bind to an optional `aad`. A value written before still opens (version 0, no AAD), under the current or the previous key.
- New optional secret `OAUTH_ENCRYPTION_KEY_PREVIOUS`, set only while rotating `OAUTH_ENCRYPTION_KEY`; `pnpm provision` and the secret-name check treat it as a kit secret, so an app cannot declare one of that name.
- Multi-step consent: `completeConsent` is handed `{ params, exchange, redirectUri, app, fetch, nonce, continuation? }` (`fetch` pinned to the integration's `hosts`) and may answer `{ continue: { url, state } }`; the kit signs the next step (bound to organisation, person and installation, 5 minutes, single use, one extra step) and the callback follows it. Nothing is bound to the installation until a call returns a result.
- A sealed value from before the keyring is sealed again, bound to its row, the first time the vault reads it; a `v1` value whose binding does not match is still refused.
- `integrationInstallations` and `integrationConnections` are exported from `@rocketflare/kit-sdk/schema-symbols` (a plugin's table keys to a connection with a composite foreign key) and are part of `KitSchema`; `@rocketflare/kit-testkit/integrations` is a declared entry a plugin's tests may import.
- `onConnected(ctx, connection)` on `defineIntegration`: deferred, after a connect or a reconnect.
- New unit hook `beforeMembershipEnded(db, event, ctx)` (kit-core): BEFORE the transaction that ends a membership, handed the database and not a transaction, because it makes network calls. It runs for every operation that deletes a membership: `removeMember`, an identity provider's sync and events (`removeIdpMembership`, `deprovisionIdpMember`), and a `support` row ending (`leaveSupport`, `setGlobalAdmin`, an issuer's global-admin claim going). It runs only when the caller gives `after` (`leaveSupportAs` and `setGlobalAdminAs` now take an optional `after`; an app's own routes for them pass `{ platform: platformOf(c), config: cfg, logger }`, as the kit's do).
- Disconnect and remove revoke the credential at the vendor first, best effort: `oauth2Auth({ revocationUrl })` (RFC 7009, the refresh token else the access token, on the integration's `hosts`, refused at definition otherwise) and an optional `revoke(ctx)` on `defineIntegration`, each under a 5 second timeout. A failure is logged without a secret, noted on the connection (`lastProblem.code` `revoke_failed`) and never blocks the disconnect. A member removed from an organisation (`removeMember`) has their own connections revoked first, by the unit hook `beforeMembershipEnded`, run before the membership row (and with it the connections) is deleted, and so for every other path that ends a membership; a block deletes the connections without a call, and deleting an organisation revokes none.
- New routes under `/api/integrations` (`apps/web/src/api/routes/integrations.ts`, mounted behind `requireFeature('integrations')`): the overview, an installation's update, the connection list, connecting an API key, and a connection's test, disconnect (the row stays) and remove. Each is a thin call to a service that asserts the flag and the ability on the row, so an app's `withCells` or `withAppRoles` change reaches every route. A credential is write-only: no response carries one.
- The route conformance check composes one integration of its own and ships `integrations` with `mcp` (`ROUTE_CHECK_FEATURES`); a new suite, `route:integrations`, holds the routes to their contract.
- The client (`@rocketflare/kit-integrations/client/client`): `fetch` pinned to the integration's `hosts` with the credential attached, a redirect to another host never carrying it, single-flight token refresh by claim row, one refresh and retry on a 401, `Retry-After` honoured within a cap, timeouts and response-size caps, `credentials()` and `sdk(factory)` for vendor SDKs. No secret appears in an error, a log line or a response.
- The connect flows (`connect`): API key, OAuth authorization code with PKCE S256 (signed, short-lived state bound to organisation, person and installation), client credentials, and admin consent through the provider's `completeConsent` hook; a reconnect replaces a connection's credentials in place.
- Whose credential acts (`client/acting`): a requester's own connection, the organisation's as the fallback only for `both`, the organisation's alone with no requester, and `actAs` only with the person's own consent (`integration_act_as_consents`, audited as `integration.act_as_set`).
- An integration's tools reach chat, agent runs and MCP through the `kit:integrations` unit's `tools` builder: namespaced `<id>_<tool>`, egress accepted, writes gated for approval. The existing `tool.called` audit row (and the run's `tool.end` event) gains `integration`, `connectionId`, `connectionOwner` and `actingAs`; chat and MCP write the same row with `runId` null. Outbound call spans carry `rocketflare.integration.{id,connection_id,connection_owner,acting_as}` beside the tenant, user and run.
- `signState` and `verifyState` now live in kit-core (kit-internal) and kit-sdk re-exports them unchanged; the URL guard (`isPublicHostname`) moved to kit-integrations and kit-mcp imports it.
- New `integrations` slot on a plugin or domain unit, and `INTEGRATIONS_REFRESH_CLAIM_SECONDS` (default 30).
- Operations. Every call adds to a per-day counter; a connection is `healthy`, `degraded`, `needs_reconnect`, `error` or `disconnected` by those counters and an hourly probe of connections with no traffic (the agents' `16 * * * *` cron, so neither toml changes). A move is an `integration.health_changed` activity event naming the system actor, and tells the people who can act (the roles that manage connections, or the owner of a person's connection) with one in-app notice and one email, at most once a day unless worse, in plain words. A bring-your-own key or app secret with an expiry is reminded 14 and 3 days before. `INTEGRATIONS_RETENTION_DAYS` (default 30) prunes the counters nightly.
- Home gains "Integrations need attention" (`homeSections.integrations`, `HomeSummary.integrations`, null when all is well), the platform admin gains `GET /api/admin/integrations` (counts by state, counts and ids only), and the CLI gains `integrations list|status|test` and `integrations connect <id>` (an API-key integration: `--owner org|user`, the key from standard input or `--key-file`, never an argument, `--enable` to turn it on first).
- `pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain] [--title <name>] [--host <api host>] [--login-host <host>]` scaffolds an integration with its test (`--new-domain` also creates the domain: its `index.ts`, its shared half and its line in `apps/web/src/app.ts` and `packages/shared/src/app.ts`; the written TypeScript is formatted with biome), and `@testkit/integrations` (`fakeVendor`, `connectAs`, `tenantIsolationCases`, `overMcpCases`) tests one.
- New skill `/rf-integrate` (`.claude/skills/rf-integrate/SKILL.md`) is the one path for connecting a vendor: it compares the vendor's MCP server with its API and SDK against what the app needs, settles whose account, sign-in, address and webhooks, then builds through `pnpm map`. `/rf-how-do-i` and `/rf-plugin` point to it, and `/rf-how-do-i`'s `other-questions.md` loses its "An integration" section.
- Screens. Settings lists each integration as its own item in the "Integrations" group, with its logo and a dot when it needs attention (`SettingsLayout.tsx`, over the kit-ui hook `useManageableIntegrations`), opening `/settings/integrations/:id`: that integration's card (`settings/Integrations.tsx`), and below it the settings tab of the unit that declares it, when it has one, so the unit shows once (the unit's tab id still redirects there). There is no core "Integrations" tab. My connections in the user menu (`/my-connections`) and Admin → Integrations (`/admin/integrations`, counts only). One card per integration with one plain status and one button; ids, granted permissions and the vendor's own error sit behind "Details"; an API key is write-only. `/settings/integrations`, where Home lands, opens the first integration the reader may manage (`settings/IntegrationsLanding.tsx`), or says there are none; the sign-in redirect returns to the integration's own page. Who sees them is data in `apps/web/src/ui/pages/integrations-guards.ts` (the `integrations` feature plus the `Integration` / `IntegrationConnection` abilities, never a role name), and the words are `@rocketflare/kit-ui/display/integrations` (an app passes `errorWords` to the cards to reword a sign-in error). New kit-ui subpaths: `hooks/useIntegrations`, `hooks/useManageableIntegrations`, `components/integrations/IntegrationCards` (its `only` prop shows one card; `IntegrationMark` is the logo or letter tile), `display/integrations` (`needsAttention`).
- Bring your own app. Behind a card's Details an administrator can "Use your own <Vendor> app" (an App ID, an App secret that is write-only and shown only as "Saved", and an optional end date that feeds the 14- and 3-day reminders). The installation on the wire gains `ownAppSecretExpiresAt`; switching the installation back to `appMode: 'operator'` deletes the sealed secret and its end date. The connect flows already used the organisation's app in `own_app` mode. New kit-ui subpath: `components/integrations/OwnAppSection`.
- `onConnected` can start work: its context gains `enqueue(input)`, a jobs producer bound to the connection's organisation (the payload's `tenantId` is set to it) and stamped with the person who connected, so the first sync is a job that runs as them. Payloads stay ids. `IntegrationsScope` gains an optional `jobs` (`platformOf(c).jobs`), which the kit's two integrations routes pass; an app's own route that builds the scope and connects passes it too, else `enqueue` throws and the failure is logged without undoing the connection.
- An app-only connection (`client_credentials`, `admin_consent`) mints and re-mints its token from the installation alone: the installation's app, `clientCredentialsScope` and a token URL whose `{tenant}` is `externalTenantId` (an unbound installation is refused, not sent to `common`). With no stored `grant` and no refresh token, an integration declaring one of those flows mints; a stored `grant` of `auth_code` still needs a reconnect. A migrated connection (installation and connection rows, a cached token or none) works with no plugin-written credential, and a plugin never writes `integration_credentials`.
- The chat Connect card. An integration tool that answers `not_connected` makes the card `<declaring unit id>.connect-integration` (`INTEGRATION_CONNECT_CARD`, value `{ integrationId }`), which the kit's chat renders for every unit (`chatCardComponent` resolves that one name itself, so a unit registers nothing): the service's mark and name, "You have not connected X yet." and a Connect button that starts the person's own connection and returns to the same conversation (`returnTo` `/chat/<id>`, kept only when `isSameOriginPath`); an API-key service opens its key form in place; where the organisation does not let people connect their own account the card says to ask an administrator and has no button. A provider's own `cards` on a tool are kept beside it.
- AI tool connections in Settings. Each remote MCP server is one item in the "Integrations" group, with the integration card's design (one status chip, `Test connection` answering inline, `Connect` or `Reconnect` for its sign-in, `Turn off`, `Remove`), and one item "AI tool connections" holds the organisation's setting (`Off`, `On, every tool asks first`, `On`; off until chosen) and `Add an AI tool connection` (the address, a short name that agents name its tools by, and how it signs in). A connection's page is headed by its logo (fetched by the app's server, never the browser; a letter tile without one), its name and "AI tool connection · <domain>", and its tools sit in two collapsible groups, "Read-only tools" and "Tools that change things": each row is the tool's name, its description on one line (the whole on hover or when opened) and ONE choice, `Always allow`, `Needs approval` or `Off`; each group's header carries the same choice, showing `Mixed` when its tools differ and setting them all at once. Setting a tool that changes things to `Always allow` is confirmed first, in a sentence that says the AI could then change data in the service without asking anyone. A tool that can never be offered is greyed with the reason; `Check for new tools` fetches the list and the logo again. The logo is also on the sidebar item and the chat Connect and approval cards. A member sees the connections that take a personal account under My connections. None of it says MCP, server, token, endpoint, OAuth, scope or slug outside "Details". Who sees what is the matrix on the reserved `mcp` integration (`update Integration` shows the items, `create` the Add button, `delete` Remove), never a role name: `apps/web/src/ui/pages/settings/{SettingsLayout,McpServerPage,IntegrationsLanding}.tsx`, `pages/MyConnections.tsx` and the tab ids in `integrations-guards.ts`. New kit-ui subpaths: `hooks/useMcpServers`, `hooks/useManageableMcpServers`, `components/integrations/{McpServerCard,McpOverview,McpMyConnections}`, `display/mcp`. `useIntegrationMcpServers` and `useConnectMcpServer` moved from `hooks/useIntegrations` to `hooks/useMcpServers`. A connection on the wire gains `mcpServerId` (null for every other), and `mcpEffectiveApproval(policy, approval)` is the contracts' one copy of how a tool is offered under the organisation's setting (`mcpDefaultApproval` the choice a tool starts with).
- The address an admin enters. An integration declared with `baseUrl` shows a field on its card, labelled with its own words and checked before it is sent ("Use an address that starts with https://"); until it is saved the card says "Enter the address first" and has no Connect button. `IntegrationCards` gains `hideWhenEmpty`, and `useRedirectOutcome` and `Outcome` are exported for a page that shows the redirect's answer.
- A new case, `route:integrations N8`, holds the policy, tools, tool-choice, refresh and remove routes to their contract.
- `IntegrationCards` checks each card's connection and installation by instance (`instanceOf`), not by name.

- `defineDomain` and `defineDomainUi` called without `shared` now throw an error that names the missing `shared` half and where it goes, instead of `Cannot read properties of undefined`.

## How to apply

- **A remote MCP server that signs in by OAuth fetches `<APP_URL>/api/integrations/client-metadata.json`**: it must be reachable from the internet, and `apps/web/src/api/index.ts` mounts it before the authed `/api/integrations` (keep the line when merging). A server that requires a registration is registered with the same callback.
- Run `pnpm db:generate` if the app has its own tables, then `pnpm db:migrate`: the release adds `apps/web/migrations/0055_kit-integrations.sql` to `0066_kit-integrations-mcp-approval-cleanup.sql` (the migrations listed above, each table with row-level security). Keep the kit's twelve files and their `_journal.json` entries in order, and the app's own migrations after them. The remote-server tables arrive empty and the organisation's MCP setting is Off, so nothing is offered until an admin turns it on.
- `CHAT_APPROVAL_TTL_SECONDS` (optional, default 600) is how long a person has to answer a chat approval card; set it in `[vars]` of both tomls only to change it.
- Optional, to prove the remote MCP client: `pnpm mcp:conformance` runs the official suite. A copy that keeps `scripts/mcp-conformance.mjs` adds `@modelcontextprotocol/conformance` (pinned, `0.2.0`) as a root dev dependency and keeps `scripts/mcp-conformance-baseline.yml`; a copy that drops the script needs neither.
- To rotate `OAUTH_ENCRYPTION_KEY`, put the old value in `OAUTH_ENCRYPTION_KEY_PREVIOUS` (a secret, never in a toml), set the new one, deploy, and drop the previous one after the nightly `rotateIntegrationSecrets` run reports nothing failed. Add the name to `apps/web/.dev.vars.example` if the app keeps its own copy.
- If the app builds a `HomeSummary` by hand (a test helper, a seed), add `integrations: null`. If it lists the crons it expects, the integrations unit shares `16 * * * *` and `0 4 * * *`; no toml changes.
- Add `integrations` to `FEATURES_ENABLED` in both tomls only where the app wants the surface; it is fail-closed, so an app that does nothing keeps every integrations route and screen dark. A deployment may set `INTEGRATIONS_RETENTION_DAYS` (default 30) and `INTEGRATIONS_REFRESH_CLAIM_SECONDS` (default 30) in both tomls' `[vars]`.
- Add the new subjects to any app-owned role matrix that lists every subject by hand (`Integration`, `IntegrationConnection`); an app that uses `kitRoles`, `withCells` or `withAppRoles` needs nothing.
- **Register `<APP_URL>/api/integrations/callback` as a redirect URI on every vendor app that connects through the kit**, one per environment, in the operator's app and in any organisation's own app. An existing Microsoft 365 organisation that connects again must add it to its Entra app registration (Authentication, Web redirect URIs), because admin consent now returns to the kit's callback and not to the connectors plugin's.
- A plugin that sealed its own values with `sealSecret` needs nothing: its old values open and are written in the new form on their next save. A downgrade after the first new write cannot read `v1.` values.

## Conflicts to expect

- `apps/web/src/kit.ts` → the integrations unit is added to the kit's unit list before MCP → keep both when merging.
- `apps/web/src/config.ts` → `integrationsConfig` is added to the slices → keep the app's own slices beside it.
- `apps/web/src/ui/{App.tsx,kit.ts,pages/settings/{tabs.ts,SettingsLayout.tsx},pages/admin/AdminLayout.tsx}` → one route, one user-menu link, one admin tab are added, and `SettingsLayout.tsx` builds one settings item per integration (`useManageableIntegrations`) and, after them, "AI tool connections" and one per remote server (`useManageableMcpServers`) → keep both when merging.
- `apps/web/src/ui/pages/{MyConnections.tsx,integrations-guards.ts,settings/IntegrationsLanding.tsx}` → AI tool connections are added beside the integrations → keep both when merging.
- `apps/web/src/api/index.ts` → one more mount line, `['/api/integrations', integrationsRouter, requireFeature('integrations')]`, and its import → keep both when merging.
- `apps/web/migrations/meta/_journal.json` → entries `0055_kit-integrations` to `0058_agent-runs-act-as` → keep all four and the app's own entries after them.
- `apps/web/src/db/schema/index.ts` → one more `export * from '@rocketflare/kit-integrations/schema'` line → keep it.

## Verify

- `pnpm test --kit kit-integrations` passes.
- `pnpm integration new smoke --auth apikey --in <a domain>` writes a declaration and a test that passes as written (`pnpm test config`); delete both afterwards.
- `pnpm web roles:table` shows `Integration` and `IntegrationConnection` rows, and `docs/roles-table.md` is unchanged after it.
- `pnpm gate` passes.
- Connecting from the screen works end to end. `POST /api/integrations/:id/connections` with `method: 'oauth2'` answers `{ kind: 'redirect', url }` (authorization code with PKCE, or admin consent through the provider's hook) or connects client credentials at once; the 501 `oauth_not_available` is gone. The vendor's redirect lands on the public `GET /api/integrations/callback` (`apps/web/src/api/routes/integrations-callback.ts`, rate-limited, registered before the authed mount): the signed state and the session cookie must name the same person in the same organisation, the ability is asked again, and every outcome is a redirect to the integration's page, `/settings/integrations/<id>` (or `/settings/integrations` when the connection had no page to return to), carrying `?connected=<id>` or `?integration_error=<code>` from a fixed list, never a message or a secret. Register `<APP_URL>/api/integrations/callback` with each vendor app.
- `POST /api/integrations/connections/:id/test` (and an API key's first check) now runs the integration's declared `health(client)` through the client (`probeConnection` in `@rocketflare/kit-integrations/probe`), as the person pressing the button; the 501 `test_not_available` is gone. A scheduled probe calls the same function and runs as the integration's unit.
- `ctx.integrations.client({ integration })` and `ctx.integrations.resolveConnection({ integration })` on `ToolCtx`, `AgentCtx` and `EventCtx` (the organisation is the context's), and on `JobCtx`, `CronCtx`, `EmailCtx` and `PublicCtx` (`tenantId` per call). Whose credential acts is the context's, never an argument; a use inside an audited tool call is noted on that call's `tool.called` row with the same facts as an integration's own tool.
- `actAs` on `eventTrigger` and `eventBinding`: `actAs: p => p.userId` names the person a started run acts as on integrations. The run stays a system run with no access of its own; `agent_runs.act_as_user_id` carries the person into `AgentCtx` and the tool context (`actAs: { userId, triggerKey: <agent key> }`), and the connection is that person's own only under their recorded consent for this agent or for every trigger, else `not_connected`. The run's activity row records `actAs`. The migration adds one nullable column.
- Remote MCP servers, the contracts and tables (the routes and the client follow): an admin adds a server (`integration_mcp_servers`: URL, sign-in, its logo, the cached tool list, a slug unique per organisation naming its tools `<slug>_<tool>`), each of its tools has one choice (`integration_mcp_tool_exposures.approval`: `allow`, `ask` or `off`; a tool starts as `allow` when the server marks it read-only, else `ask`, a row written when the server first lists it) and the organisation sets `mcpServers` once (`integration_org_settings`, off until set): `off`, `trusted_only` (on, every tool asks first: `allow` becomes `ask`; the value keeps its released name) or `any` (on). The policy moved off the installation: `integrationPolicySchema` no longer has `mcpServers`. Its connections belong to the reserved integration id `mcp`, which `defineIntegration` now refuses. `integration.mcp_exposure_changed` has a payload schema, `integrationMcpExposureChangedSchema`.
- The remote MCP client and its routes (`@rocketflare/kit-integrations/mcp`, `/mcp-connect`). `GET|PUT /api/integrations/mcp/policy`, `GET|POST /api/integrations/mcp/servers`, `POST …/servers/:id/connections` (new), `GET|PUT …/servers/:id/tools`, `POST …/tools/refresh` (now also 409 `not_connected`; it fetches the logo again) and `DELETE …/servers/:id` are wired in `apps/web/src/api/routes/integrations.ts`, each a thin call to a service that asserts the flag and the ability on `Integration { integrationId: 'mcp' }` (read lists, create adds, update refreshes, sets a tool's choice and sets the policy, delete removes). `PUT …/tools` takes `{ name, approval?, sideEffects? }` per tool, so a group is one request; an override that makes an allowed tool a write moves it to `ask`. A member lists only the servers with a tool not off while the policy is on. A server's connections are ordinary connections (vault, single-flight refresh, counters, health by `initialize`, notices). The transport is a small JSON-RPC client over Streamable HTTP (`initialize`, `notifications/initialized`, `tools/list` with every page, `tools/call`; JSON or SSE answers, the session id kept, a deadline and a size cap), sent through the integrations client pinned to the server's host. OAuth discovers the server's resource metadata (RFC 9728) and its authorization server's (RFC 8414), every URL through the URL guard, and keeps the endpoints on the server row; the app's client id is its own client metadata document, served at the new public `GET /api/integrations/client-metadata.json` (its one redirect URI the integrations callback), and a dynamic registration (RFC 7591) is made only when a server takes no document and requires one, its client sealed on the server row; PKCE S256 and the RFC 8707 `resource` on every authorization and token request. `RegisteredIntegration` gains an optional `oauthClient` (a run-time integration's own client, token parameters and token host). `integrationTitle` and `hasHealthCheck` join the registry.
- The remote MCP client speaks MCP 2026-07-28 first: no handshake or session, `_meta` (version, capabilities, client) on every request, `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` mirrored as headers, a tool's `x-mcp-header` parameters as `Mcp-Param-{Name}` (a tool with an invalid annotation is left out of the list), `server/discover` as the probe and the health check, `resultType` read (missing is complete), a broken stream sent again as a new request. It falls back to `initialize` with 2025-11-25, 2025-06-18 or 2025-03-26 as the transport's backward-compatibility section says (an `UnsupportedProtocolVersion` error picks a version both speak instead), and keeps the era on the server row: a modern server is not probed again until it answers as a legacy one, a legacy one is probed again after a day. A cached tool list the server gave a `ttlMs` is fetched again on the first use after it runs out (a `private` one only over the connection that fetched it); one with no hint is the admin's to refresh. OAuth: the redirect's `iss` (RFC 9207) is compared, as a plain string, with the issuer recorded in the signed state before the code is redeemed (and an error from another issuer is not acted on); an authorization server's metadata must name exactly the issuer it was fetched for; registrations are kept per issuer and never offered to another (a grant is stored with its issuer, and one from another authorization server needs a reconnect instead of a refresh); a registration sends `application_type` (`native` for a local address, else `web`). `RegisteredIntegration.oauthClient` gains the optional `issuer` and `issuerCredential`.
- `defineIntegration({ baseUrl: { by: 'admin', label } })`: an admin enters the vendor's address on the installation (`baseUrl`, https, no port, no user name, a public host, kept as its origin); such a declaration may leave `hosts` empty. `isPublicHostname` now lives in `@rocketflare/kit-contracts/integrations`, re-exported by the URL guard.
- A per-installation address: `PUT /api/integrations/:id/installation` accepts `baseUrl` only for an integration that declared one (else 400 `invalid_base_url`) and the service checks it again (`integrationBaseUrlSchema`); changing it audits `integration.updated` with `baseUrlFrom` and `baseUrlTo` and disconnects nothing. `IntegrationClient` gains `baseUrl: string | null`: the client pins that host in addition to `hosts`, joins a path (`client.fetch('/api/x')`) to it, and, for a declaration that asks for an address none has been entered for, answers `not_connected` ("Enter the address first") from `resolveConnection`, `address_missing` from a health check, and `base_url_missing` from a client built anyway; nothing is sent. `connectAs` takes `baseUrl`, and `fakeVendor.client` takes `{ baseUrl }`. An app that builds an `IntegrationClient` by hand adds `baseUrl`.
- Remote MCP tools reach agents. Each tool that is not off becomes a `Tool` named `<slug>_<tool>` (characters the model APIs refuse become `_`, cut at 64; two that come out the same are both refused, never renamed), described as the server's, its input schema checked (an object, at most 32 000 characters and 16 levels deep, no reference outside it, `pattern`s dropped), `readsContent`, its result marked as data from the server and capped at 20 000 characters. A tool set to `allow` runs without asking, its egress accepted naming the server (a write set to `allow` is the admin's confirmed choice); one set to `ask`, and every tool under `trusted_only`, asks a person on each call, in chat and in runs; `off` is not offered. The policy and the tool's choice are read for each build and again before each call. Who acts is the requester's own connection, else the organisation's where the server allows it; no requester, or a run acting as a person, uses the organisation's only. Each call is phase 1's `tool.called` row (`integration: 'mcp'`, `mcpServer`, `mcpServerId`, the connection, its owner, who it acted as), and outbound spans gain `rocketflare.integration.mcp_server_id`.
- `Tool.remoteMcp` (`{ serverId, slug }`) marks a remote MCP server's tool: `offeredOn(tool, 'mcp')` refuses it whatever `surfaces` says, the MCP server's tool list and its settings listing leave it out. Set only by the kit.
- The Connect card answers for a remote MCP server too: `kit:integrations.connect-integration` valued `{ integrationId: 'mcp', mcpServerId }` (`integrationConnectCardValueSchema` gains the optional `mcpServerId`), connecting the person through `POST /api/integrations/mcp/servers/:id/connections`. A chat card's name may now start with a kit unit's id (`UNIT_CHAT_CARD_RE` accepts `kit:<name>.`); `kit.` stays refused.
- The admin's tool list (`GET|PUT …/mcp/servers/:id/tools`) says what agents call each tool (`agentName`) or why it can never be offered (`problem`: `name_clash`, `schema_too_large`, `schema_too_deep`, `schema_not_object`, `schema_unsupported`).
- Disconnecting or removing a remote MCP server's OAuth connection, and removing the server, revokes its sign-in at the revocation endpoint its authorization server advertised (RFC 7009), best effort as for a declared integration.
- The server's logo. When its tools are checked (`Check for new tools`, or the first connection), the app's server fetches the logo the server names for itself (`serverInfo.icons`, from `server/discover` or `initialize`; a `data:` icon read as it is), else the site's `<link rel="icon">` on the server's own host, else `/favicon.ico` (`@rocketflare/kit-integrations` `client/mcp-logo.ts`). Every URL passes the URL guard and is pinned to its host, redirects included; only `image/png`, `image/x-icon`, `image/webp` or `image/jpeg`, by header and by its first bytes, at most 64 KB (`MCP_LOGO_MAX_BYTES`); SVG is refused. It is kept on the server row as a `data:` URL (`logo` on the wire, `mcpLogoSchema`), and none found keeps the one there was. `McpServerHello` gains `icons`.
- `route:integrations N7`: the remote MCP servers list and connecting one's own account parse, a member who may not use a server gets its 404, and both are dark without `integrations`.
- Developer-wired MCP. **`ctx.integrations.mcp(target)`** (`ToolCtx`, `AgentCtx`, `EventCtx`; `JobCtx` and cron take `{ tenantId }`) answers `{ listTools(), callTool(name, args) }` for a declared MCP integration's id or an admin-added server's slug: reviewed code calls the tool itself, with no approval, under the organisation's MCP policy (`off` refuses; "every tool asks first" asks nothing of code, and makes every model tool of a declared MCP integration ask, `never` included), the installation's switch (or the `mcp` installation's for an added server), phase 1's who-acts rules (`actAs` only for a declared integration) and the tool being one the server lists; the admin's per-tool choices on an added server govern only what the model is offered. Each call writes `tool.called` before it runs (`direct: true`, `mcpTool`, the connection, its owner, `actingAs`, and the run's id when in one: `recordToolCall` takes an optional `runId`), and its spans are the client's. The result is returned as data (`McpToolResult`); code that hands it to a model treats it as untrusted. New client error codes `mcp_not_allowed` and `mcp_tool_not_found`. **`defineIntegration({ kind: 'mcp', url | baseUrl + path, auth, tools: [{ name, approval?: 'ask' | 'never', surfaces? }] })`** declares a vendor's MCP server as an ordinary integration (card, switch, connections, health): its declared tools reach the model as `<id>_<tool>` with the server's description and checked schema, `readsContent`, egress accepted naming it, and the approval set in code (absent: only a tool the server marks read-only runs without asking), on chat and runs unless `surfaces` says otherwise. Its health opens a session and lists the tools (cached on the installation, `mcp_tools`); a declared tool the server dropped is the problem "<Title> no longer offers <tool>." The card's Details lists "Used without asking in:" (`IntegrationDescriptor.usedWithoutAsking`). OAuth for a declared MCP integration is `oauth2Auth` with its endpoints (the operator's or the organisation's own app), or **`oauth2Auth({ discover: true, scopes: [], pkce: true, flows: ['auth_code'] })`**: the sign-in is found from the server itself exactly as for an admin-added one (RFC 9728, then 8414, the app's client metadata document as the client id, PKCE S256, the RFC 8707 resource), asked again at each sign-in, callback and refresh and kept to the issuer that gave the grant (another issuer flags `needs_reconnect`); no endpoint, operator app or own app is declared or offered, and a server that takes no metadata document (or a local `APP_URL`) offers no sign-in this app can use (502 `mcp_sign_in_unavailable`). `IntegrationDescriptor.discoversSignIn` hides the own-app section.
- Home's "Connect your accounts" (`HomeSummary.connections`, absent or `null` when nothing is outstanding): the reader's own accounts that agents use for them and they have not connected, or that need reconnecting, each with the logo, a plain reason and Connect or Reconnect, which starts their own connection and returns to Home; read once, scoped to the reader and their organisation. `UserMenuLink.badge` is an optional component shown at the end of a menu link once the menu is opened; the app's My connections link uses it for the count.
