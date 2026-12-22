---
breaking: false
migrations:
  - "integration_installations, integration_connections, integration_credentials, integration_refresh_claims: an organisation's installation of an integration, the connections under it, their sealed credentials and the single-flight refresh claims (0055_kit-integrations)"
  - "integration_act_as_consents: a person's recorded consent that a trigger may act as them (0056_kit-integrations-act-as)"
  - "agent_runs.act_as_user_id: the person an event-started run acts as on integrations (0058_agent-runs-act-as)"
  - "integration_daily_counters, and notice memory columns on connections and installations: the health states, their notifications and the expiry reminders (0057_kit-integrations-health)"
  - "integration_org_settings, integration_mcp_servers, integration_mcp_tool_exposures, integration_installations.base_url and integration_connections.mcp_server_id: the organisation's MCP server policy (off until set), the remote MCP servers an admin adds with their cached tools and per-tool decisions, and an installation's admin-entered address (0059_kit-integrations-mcp)"
  - "integration_mcp_servers.oauth and integration_mcp_servers.oauth_client_enc: what OAuth discovery found for a remote MCP server, and the client a registration gave the app, sealed (0060_kit-integrations-mcp-oauth)"
  - "integration_webhook_endpoints and integration_inbox: inbound webhooks' per-connection endpoints (an unguessable id, a sealed secret and its rotation overlap, the vendor's subscription) and every delivery received, deduplicated per endpoint or per integration, its payload kept for INTEGRATIONS_RETENTION_DAYS (0061_kit-integrations-webhooks)"
  - "integration_webhook_endpoints: one endpoint per connection (the connection index is now unique), when its subscription started, and the single-flight claim on the vendor conversation (subscription_started_at, claimed_by, claim_expires_at; 0062_kit-integrations-webhook-subscriptions)"
areas: [api, database, config, plugins, roles, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/jobs#CORE_JOB_VARIANTS
    change: compatible
  - row: kit-contracts/./registry/jobs#buildJobSchemas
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
- Screens. Settings lists each integration as its own item in the "Integrations" group, with its logo and a dot when it needs attention (`SettingsLayout.tsx`, over the kit-ui hook `useManageableIntegrations`), opening `/settings/integrations/:id`: that integration's card (`settings/Integrations.tsx`), and below it the settings tab of the unit that declares it, when it has one, so the unit shows once (the unit's tab id still redirects there). There is no core "Integrations" tab. My connections in the user menu (`/my-connections`) and Admin → Integrations (`/admin/integrations`, counts only). One card per integration with one plain status and one button; ids, granted permissions and the vendor's own error sit behind "Details"; an API key is write-only. `/settings/integrations`, where Home lands, opens the first integration the reader may manage (`settings/IntegrationsLanding.tsx`), or says there are none; the sign-in redirect returns to the integration's own page. Who sees them is data in `apps/web/src/ui/pages/integrations-guards.ts` (the `integrations` feature plus the `Integration` / `IntegrationConnection` abilities, never a role name), and the words are `@rocketflare/kit-ui/display/integrations` (an app passes `errorWords` to the cards to reword a sign-in error). New kit-ui subpaths: `hooks/useIntegrations`, `hooks/useManageableIntegrations`, `components/integrations/IntegrationCards` (its `only` prop shows one card; `IntegrationMark` is the logo or letter tile), `display/integrations` (`needsAttention`).
- Bring your own app. Behind a card's Details an administrator can "Use your own <Vendor> app" (an App ID, an App secret that is write-only and shown only as "Saved", and an optional end date that feeds the 14- and 3-day reminders). The installation on the wire gains `ownAppSecretExpiresAt`; switching the installation back to `appMode: 'operator'` deletes the sealed secret and its end date. The connect flows already used the organisation's app in `own_app` mode. New kit-ui subpath: `components/integrations/OwnAppSection`.
- `onConnected` can start work: its context gains `enqueue(input)`, a jobs producer bound to the connection's organisation (the payload's `tenantId` is set to it) and stamped with the person who connected, so the first sync is a job that runs as them. Payloads stay ids. `IntegrationsScope` gains an optional `jobs` (`platformOf(c).jobs`), which the kit's two integrations routes pass; an app's own route that builds the scope and connects passes it too, else `enqueue` throws and the failure is logged without undoing the connection.
- An app-only connection (`client_credentials`, `admin_consent`) mints and re-mints its token from the installation alone: the installation's app, `clientCredentialsScope` and a token URL whose `{tenant}` is `externalTenantId` (an unbound installation is refused, not sent to `common`). With no stored `grant` and no refresh token, an integration declaring one of those flows mints; a stored `grant` of `auth_code` still needs a reconnect. A migrated connection (installation and connection rows, a cached token or none) works with no plugin-written credential, and a plugin never writes `integration_credentials`.
- The chat Connect card. An integration tool that answers `not_connected` makes the card `<declaring unit id>.connect-integration` (`INTEGRATION_CONNECT_CARD`, value `{ integrationId }`), which the kit's chat renders for every unit (`chatCardComponent` resolves that one name itself, so a unit registers nothing): the service's mark and name, "You have not connected X yet." and a Connect button that starts the person's own connection and returns to the same conversation (`returnTo` `/chat/<id>`, kept only when `isSameOriginPath`); an API-key service opens its key form in place; where the organisation does not let people connect their own account the card says to ask an administrator and has no button. A provider's own `cards` on a tool are kept beside it.
- `IntegrationCards` checks each card's connection and installation by instance (`instanceOf`), not by name.
- Inbound webhooks, the declaration, contracts and tables (receiving and the job follow): `defineIntegration({ events, webhooks: defineWebhooks(events, { mode, verify?, handshake?, deliveryId?, toEvents, resolveInstallation?, appSecretKey?, subscribe?, renew?, unsubscribe? }) })`. `mode: 'endpoint'` is a URL and a secret per connection; `mode: 'app'` is one URL per integration signed with the operator's secret (`appSecretKey`, a name), the organisation found from the vendor account `resolveInstallation` names through the unique `(integration_id, external_tenant_id)` index. `verify` defaults to Standard Webhooks; a provider check returns `{ ok }` or `{ ok: false, reason }`. `handshake` answers a vendor's URL validation (Graph `validationToken`, Slack `url_verification`, Zoom `endpoint.url_validation`) before verify. `defineIntegration` refuses a bad slot at start-up (a mode's missing or extra hooks, a provider `verify` without `deliveryId`, `subscribe` without `unsubscribe`, no `events`). New tables `integration_webhook_endpoints` and `integration_inbox`; the nightly prune deletes deliveries, payload and all, after `INTEGRATIONS_RETENTION_DAYS` (`RetentionReport` gains `inbox`). Route contracts under `/api/integrations/webhooks/…`: deliveries (paged, per integration or connection), one delivery with its event and run ids, Replay (202, 409 `delivery_in_flight`), endpoints with their public URL, and rotating a secret (the new one in that answer only). No answer carries the payload or a stored secret. New audit types `integration.webhook_replayed` and `integration.webhook_secret_rotated`, with `integrationWebhookReplayedSchema` and `integrationWebhookSecretRotatedSchema`.

- Receiving webhooks: public `POST /api/hooks/integrations/e/:endpointId` (endpoint mode) and `POST /api/hooks/integrations/a/:integrationId` (app mode), mounted in `apps/web/src/api/index.ts` from `routes/integrations-hooks.ts`. In order: a rate limit per endpoint (or integration) and IP (`INTEGRATION_WEBHOOK_RATE_LIMIT`, 429), the body read with a 256 KiB cap (413), the handshake, verify (Standard Webhooks with a five-minute tolerance, the endpoint's previous secret too until its cut-over, or the declared `verify`), in app mode the operator's secret from config by `appSecretKey` and the organisation from `resolveInstallation`, then the organisation's flag, the declaring unit on there and the installation enabled; the delivery id (declared, else `webhook-id`, else `sha256:` of the body); the inbox row deduplicated (a retry answers 200); 202 once the new core job `integrations.inbox` (`{ tenantId, inboxId }`) is enqueued. Every miss is one 404 with one body. The job is acknowledged and leaves the row `received` until event emission lands. A vendor-fixed path is a unit's public `outsideMounts` entry over `integrationWebhookRouter({ mode, id })` (`@rocketflare/kit-sdk/integrations`), which also exports `signStandardWebhook`. `@testkit/integrations` adds `deliverWebhook(destination, payload, { sign, secret, timestamp, ... })`.
- The inbox job and the deliveries' thread (`@rocketflare/kit-integrations/webhook-deliveries`). `integrations.inbox` now runs the declaration's `toEvents(payload, ctx)` with the connection and a client acting as the integration's unit (`system:<unit>`, never a person), validates every event against its declared contract before emitting any, and emits each as `<integration id>.<name>` through `emitEvent` with `inboxId`, `connectionId` and `integrationId` added and the idempotency key `<inbox id>:<index>`. The row becomes `processed` with its event ids, or `failed` with a fixed sentence: the vendor's payload and what `toEvents` threw never reach a log or the row. An integration's `events` are registered with the event table (`<integration id>.<name>`, `EventSourceUnit.integrations`), so `eventTrigger` and `eventBinding` on such a name start runs with no new mechanism; the contract you declare is checked against everything but the three origin keys, so `.strict()` is fine. The job's span is `integrations.inbox <id>` carrying `rocketflare.integration.{id,connection_id,connection_owner,acting_as,inbox_id,delivery_id,event_ids}`.
- Endpoints and subscriptions (`@rocketflare/kit-integrations/webhook-endpoints`). An `endpoint`-mode integration gets its endpoint when a connection connects or reconnects: an unguessable id and a fresh Standard Webhooks secret, sealed. With `subscribe` declared, the kit calls it after the connection exists (deferred, as `onConnected` is) with the connection's client, the endpoint's public URL (`<APP_URL>/api/hooks/integrations/e/<id>`) and the secret, and stores the subscription id and expiry it answers. A failed subscribe never undoes the connection: it is `degraded` with `Subby is not sending updates yet. Test the connection to try again.`, and Test connection (or the hourly task) subscribes again; a working probe or good traffic does not clear that problem, a successful subscribe does. The hourly task renews each subscription when less than the larger of a quarter of its life and 24 hours is left (`renew`, else `subscribe`; an expired one is subscribed afresh); a failed renewal is `degraded` the same way and notifies. Subscribe, renew and a rotation's re-subscribe are single-flight per endpoint (a claim on the endpoint row, with a lapse for a holder that died). Disconnect, remove and a leaving member's connections call `unsubscribe` first, before the credential is revoked or deleted, best effort under the revocation timeout, never blocking. `GET /api/integrations/webhooks/endpoints` lists the URLs and subscriptions (never a secret); `POST …/endpoints/:id/rotate` (admin only, `Integration` `update`) makes a new secret current and keeps the one before it for `overlapMinutes` (default a day, at most a week; the receiving route already accepts both until the cut-over), tells the vendor through `renew`, else `subscribe`, with the new `secret` (undone, 409 `vendor_unavailable`, when the vendor refuses; 409 `endpoint_busy` while another call holds the claim), and writes `integration.webhook_secret_rotated`. **The secret is shown to nobody when the integration declares `subscribe`** (`secret: null`: the vendor was handed it); with no `subscribe` it is shown once, in the rotation's answer, for a person to paste into the vendor's console, and the first rotation of such an endpoint keeps no overlap (nobody held the secret made at connect). The rotation response's `secret` is now nullable. `toConnection` moved to `connection-view.ts` and is still exported from `connections`. `eventTrigger` and `eventBinding` still type only the names a plugin's shared half declares, so an agent triggered by an integration's event (`<integration id>.<name>`, declared in the server half's `events`) still casts the name.
- `GET /api/integrations/webhooks/deliveries`, `GET …/:id` and `POST …/:id/replay` are wired in `apps/web/src/api/routes/integrations.ts` (a thin call each to `listDeliveriesAs`, `getDeliveryAs`, `replayDeliveryAs`). They are admin only (`update` on `Integration { integrationId }`): a member's list is empty, their detail a 404 and their Replay a 403. No response carries the payload. The detail answers the event ids and the run ids those events started. Replay claims the delivery once (409 `delivery_in_flight` while it runs), enqueues `integrations.inbox` with a new optional `replayId`, and writes `integration.webhook_replayed`; its events are new, so the agents they trigger run again, and each Replay adds its events to the row's `event_ids`. An app that hand-lists `integrations.inbox` payloads gains the optional `replayId`; an app that lists its span attribute names gains `integrationInboxId`, `integrationDeliveryId` and `integrationEventIds` in `ATTR`.
- `defineDomain` and `defineDomainUi` called without `shared` now throw an error that names the missing `shared` half and where it goes, instead of `Cannot read properties of undefined`.

## How to apply

- **A remote MCP server that signs in by OAuth fetches `<APP_URL>/api/integrations/client-metadata.json`**: it must be reachable from the internet, and `apps/web/src/api/index.ts` mounts it before the authed `/api/integrations` (keep the line when merging). A server that requires a registration is registered with the same callback.
- Run `pnpm db:generate` if the app has its own tables, then `pnpm db:migrate`: the release adds `apps/web/migrations/0055_kit-integrations.sql` (four tables), `0056_kit-integrations-act-as.sql` (one table), `0057_kit-integrations-health.sql` (a counters table and notice columns) and `0058_agent-runs-act-as.sql` (one nullable column on `agent_runs`), each table with row-level security.
- To rotate `OAUTH_ENCRYPTION_KEY`, put the old value in `OAUTH_ENCRYPTION_KEY_PREVIOUS` (a secret, never in a toml), set the new one, deploy, and drop the previous one after the nightly `rotateIntegrationSecrets` run reports nothing failed. Add the name to `apps/web/.dev.vars.example` if the app keeps its own copy.
- A handler table the app keys by every job type (`{ [T in JobType]: … }`) gains `integrations.inbox`.
- If the app builds a `HomeSummary` by hand (a test helper, a seed), add `integrations: null`. If it lists the crons it expects, the integrations unit shares `16 * * * *` and `0 4 * * *`; no toml changes.
- Add `integrations` to `FEATURES_ENABLED` in both tomls only where the app wants the surface; it is fail-closed, so an app that does nothing keeps every integrations route and screen dark. A deployment may set `INTEGRATIONS_RETENTION_DAYS` (default 30) and `INTEGRATIONS_REFRESH_CLAIM_SECONDS` (default 30) in both tomls' `[vars]`.
- Add the new subjects to any app-owned role matrix that lists every subject by hand (`Integration`, `IntegrationConnection`); an app that uses `kitRoles`, `withCells` or `withAppRoles` needs nothing.
- **Register `<APP_URL>/api/integrations/callback` as a redirect URI on every vendor app that connects through the kit**, one per environment, in the operator's app and in any organisation's own app. An existing Microsoft 365 organisation that connects again must add it to its Entra app registration (Authentication, Web redirect URIs), because admin consent now returns to the kit's callback and not to the connectors plugin's.
- A plugin that sealed its own values with `sealSecret` needs nothing: its old values open and are written in the new form on their next save. A downgrade after the first new write cannot read `v1.` values.

## Conflicts to expect

- `apps/web/src/kit.ts` → the integrations unit is added to the kit's unit list before MCP → keep both when merging.
- `apps/web/src/config.ts` → `integrationsConfig` is added to the slices → keep the app's own slices beside it.
- `apps/web/src/ui/{App.tsx,kit.ts,pages/settings/{tabs.ts,SettingsLayout.tsx},pages/admin/AdminLayout.tsx}` → one route, one user-menu link, one admin tab are added, and `SettingsLayout.tsx` builds one settings item per integration (`useManageableIntegrations`) → keep both when merging.
- `apps/web/src/api/index.ts` → one more mount line, `['/api/integrations', integrationsRouter, requireFeature('integrations')]`, and its import → keep both when merging.
- `apps/web/src/api/index.ts` → `app.route('/api/hooks/integrations', integrationsHooksRouter)` before the authed table, and its import; `apps/web/src/api/routes/integrations-hooks.ts` is new → keep both when merging.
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
- Remote MCP servers, the contracts and tables (the routes and the client follow): an admin adds a server (`integration_mcp_servers`: URL, sign-in, trust `untrusted` by default, the cached tool list, a slug unique per organisation naming its tools `<slug>_<tool>`), exposes its tools one by one (`integration_mcp_tool_exposures`; no row is not offered) and the organisation sets `mcpServers: off | trusted_only | any` once (`integration_org_settings`, off until set). The policy moved off the installation: `integrationPolicySchema` no longer has `mcpServers`. Its connections belong to the reserved integration id `mcp`, which `defineIntegration` now refuses. `integration.mcp_exposure_changed` has a payload schema, `integrationMcpExposureChangedSchema`.
- The remote MCP client and its routes (`@rocketflare/kit-integrations/mcp`, `/mcp-connect`). `GET|PUT /api/integrations/mcp/policy`, `GET|POST /api/integrations/mcp/servers`, `POST …/servers/:id/connections` (new), `GET|PUT …/servers/:id/tools`, `POST …/tools/refresh` (now also 409 `not_connected`), `PUT …/servers/:id/trust` and `DELETE …/servers/:id` are wired in `apps/web/src/api/routes/integrations.ts`, each a thin call to a service that asserts the flag and the ability on `Integration { integrationId: 'mcp' }` (read lists, create adds, update refreshes, exposes, trusts and sets the policy, delete removes). A member lists only the servers the policy admits with a tool exposed. A server's connections are ordinary connections (vault, single-flight refresh, counters, health by `initialize`, notices). The transport is a small JSON-RPC client over Streamable HTTP (`initialize`, `notifications/initialized`, `tools/list` with every page, `tools/call`; JSON or SSE answers, the session id kept, a deadline and a size cap), sent through the integrations client pinned to the server's host. OAuth discovers the server's resource metadata (RFC 9728) and its authorization server's (RFC 8414), every URL through the URL guard, and keeps the endpoints on the server row; the app's client id is its own client metadata document, served at the new public `GET /api/integrations/client-metadata.json` (its one redirect URI the integrations callback), and a dynamic registration (RFC 7591) is made only when a server takes no document and requires one, its client sealed on the server row; PKCE S256 and the RFC 8707 `resource` on every authorization and token request. `RegisteredIntegration` gains an optional `oauthClient` (a run-time integration's own client, token parameters and token host). `integrationTitle` and `hasHealthCheck` join the registry.
- `defineIntegration({ baseUrl: { by: 'admin', label } })`: an admin enters the vendor's address on the installation (`baseUrl`, https, no port, no user name, a public host, kept as its origin); such a declaration may leave `hosts` empty. `isPublicHostname` now lives in `@rocketflare/kit-contracts/integrations`, re-exported by the URL guard.
- A per-installation address: `PUT /api/integrations/:id/installation` accepts `baseUrl` only for an integration that declared one (else 400 `invalid_base_url`) and the service checks it again (`integrationBaseUrlSchema`); changing it audits `integration.updated` with `baseUrlFrom` and `baseUrlTo` and disconnects nothing. `IntegrationClient` gains `baseUrl: string | null`: the client pins that host in addition to `hosts`, joins a path (`client.fetch('/api/x')`) to it, and, for a declaration that asks for an address none has been entered for, answers `not_connected` ("Enter the address first") from `resolveConnection`, `address_missing` from a health check, and `base_url_missing` from a client built anyway; nothing is sent. `connectAs` takes `baseUrl`, and `fakeVendor.client` takes `{ baseUrl }`. An app that builds an `IntegrationClient` by hand adds `baseUrl`.
