---
breaking: false
migrations:
  - "kit:integrations: new tenant tables, each with row-level security: integration_installations, integration_connections, integration_credentials, integration_refresh_claims, integration_act_as_consents, integration_daily_counters, integration_notices, integration_org_settings, integration_mcp_servers, integration_mcp_tool_exposures, integration_mcp_connection_tool_choices, integration_webhook_endpoints, integration_inbox, integration_outbound_state, integration_deliveries"
  - "agent_runs.act_as_user_id: a nullable column on an existing table, the person an event-started run acts as on integrations"
areas: [api, database, config, plugins, roles, security]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./registry/jobs#CORE_JOB_VARIANTS
    change: compatible
  - row: kit-contracts/./registry/jobs#buildJobSchemas
    change: compatible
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
  - row: kit-core/./units/units#CoreUnit
    change: compatible
  - row: kit-agents/./unit#createKitAgentsUnit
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

The kit gains `kit:integrations`: organisations and people connect outside services and remote MCP servers, with sealed credentials, per-tool approval, inbound and outbound webhooks, and health notices.

- Integrations (`@rocketflare/kit-integrations`): a unit declares `defineIntegration` and gets an installation per organisation, connections per organisation or per person (API key, OAuth with PKCE, client credentials, admin consent, the organisation's own app), a client pinned to the integration's hosts, tools in chat, runs and MCP (writes ask first), `ctx.integrations` on every context, health with notices and expiry reminders, and revocation on disconnect. `pnpm integration new`, `/rf-integrate` and `@testkit/integrations` build one. `packages/kit-integrations/README.md`, `docs/CONCEPTS.md` §17.
- AI tool connections: an admin adds remote MCP servers whose tools reach agents with one choice each (Always allow, Needs approval, Off) under an organisation setting that is Off until chosen; a person may make their own connection stricter. `defineIntegration({ kind: 'mcp' })` declares a vendor's server in code, and `ctx.integrations.mcp()` calls one directly. §17.
- Webhooks: inbound (`defineWebhooks`: verified, deduplicated, emitted as `<integration id>.<name>` events that `eventTrigger` can start runs on, with Replay and secret rotation) and outbound (an integration's `outbound` handlers on kit events, each off until an admin turns it on, with a delivery log). §17.
- `actAs` on `eventTrigger` and `eventBinding`: an event-started run acts on integrations as a named person, only under that person's recorded consent. It adds `agent_runs.act_as_user_id`.
- Roles: new subjects `Integration` and `IntegrationConnection`. Owner and admin manage both, a member reads `Integration` and manages their own connections, support reads.
- **New public routes**, no session: `GET /api/integrations/callback` (rate-limited; the signed state and the session must name the same person and organisation), `GET /api/integrations/client-metadata.json` (the same JSON for everyone), and `POST /api/hooks/integrations/e/:endpointId` and `…/a/:integrationId` (rate-limited, 256 KiB cap, verified before anything is stored, every miss one 404). `FEATURES_DISABLED = "integrations"` turns them off.
- The `integrations` flag ships on: the screens appear in every organisation, and each integration stays off until its admin turns it on.
- `sealSecret` and `openSecret` write `v1.<key id>.<value>`, bound to an optional `aad`; an older value still opens and is sealed again on its next read or save. `OAUTH_ENCRYPTION_KEY_PREVIOUS` allows rotating the key. **A rollback to 1.14 cannot open a `v1.` value.**
- Screens: Settings pages at full width and an Integrations group (each integration, AI tool connections, each remote server), My connections in the user menu, Home's "Integrations need attention" and "Connect your accounts", Admin → Integrations, and the chat Connect card. The CLI gains `integrations list|status|test|connect|endpoints`.
- kit-core: the unit hook `beforeMembershipEnded` runs before any membership ends (`leaveSupportAs` and `setGlobalAdminAs` take an optional `after` for it), `eventSubscribers` is handed the units, `integrations.inbox` and `integrations.outbound` are core job types, `signState` and `verifyState` moved to kit-core (kit-sdk re-exports them unchanged), and `defineDomain` without `shared` throws an error naming it.

## How to apply

- The upgrade adds `kitIntegrationsUnit` to `apps/web/src/kit.ts` and `integrationsConfig` to `apps/web/src/config.ts` itself where it can, and `pnpm db:generate` and `kit:upgrade` move a foreign key drizzle-kit wrote before the unique key it references. The gate's new `migration-order` and `kit-units` checks fail on a migration that still has one, or on a kit feature shipped without its unit. <!-- applies: info -->
- Run `pnpm db:migrate`. The upgrade generated this release's one migration for the app with `pnpm db:generate` (`apps/web/migrations/<next number>_kit-1-15-0.sql`, after the app's own) from the kit's tables: it creates every table and column listed under Database, each tenant table with row-level security. The kit's own numbered migration files are never copied. If the upgrade stopped before generating it, run `pnpm db:generate` first. The tables arrive empty and every integration and AI tool connection is off until an admin turns it on. <!-- applies: always -->
- Add `kitIntegrationsUnit` to `kitUnits` in `apps/web/src/kit.ts`, just before `kitMcpUnit`, with `import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'`: the upgrade adds it itself where it can, and its report names the file where it could not; the routes, screens and config it took expect the unit. To keep integrations dark, add the unit anyway and set `FEATURES_DISABLED = "integrations"`. <!-- applies: absent apps/web/src/kit.ts kitIntegrationsUnit -->
- In `apps/web/src/config.ts`, add `integrationsConfig` (from `@rocketflare/kit-integrations/config`) to `slices`, before `mcpConfig`. <!-- applies: absent apps/web/src/config.ts [iI]ntegrationsConfig -->
- Add `integrations` to the `@testkit` alias in the app's edited `apps/web/vitest.config.ts`, right after `integration` in `find: /^@testkit\/(integration|…)$/`, so a test importing `@testkit/integrations` resolves: the upgrade adds it itself where the pattern is the kit's. <!-- applies: edited apps/web/vitest.config.ts; done: apps/web/vitest.config.ts \|integrations\| -->
- In the app's edited `apps/web/src/api/index.ts`, keep the kit's integrations mounts and their imports: before the authed table, `app.use('/api/integrations/callback', authRateLimit)`, `app.route('/api/integrations/callback', integrationsCallbackRouter)`, `app.route('/api/integrations/client-metadata.json', integrationsClientMetadataRouter)` and `app.route('/api/hooks/integrations', integrationsHooksRouter)`; in the table, `['/api/integrations', integrationsRouter, requireFeature('integrations')]`. <!-- applies: edited apps/web/src/api/index.ts; done: apps/web/src/api/index.ts app\.route\('/api/hooks/integrations', integrationsHooksRouter\) -->
- In the app's edited `apps/web/src/api/routes/admin.ts`, pass `after: { platform: platformOf(c), config: cfg, logger }` to `leaveSupportAs` and `setGlobalAdminAs` (take `cfg` and `logger` from `withAuth(c)`), and add the kit's `GET /integrations` route over `adminIntegrationCountsAs`. <!-- applies: edited apps/web/src/api/routes/admin.ts; done: apps/web/src/api/routes/admin.ts unitsOf\(c\), after \} -->
- Add `Integration` and `IntegrationConnection` to the app's own role matrix if it lists every subject by hand; one built with `kitRoles`, `withCells` or `withAppRoles` needs nothing. <!-- applies: grep **/*.ts \bMcpSettings\b -->
- Register `<APP_URL>/api/integrations/callback` as a redirect URI on every vendor app the app's integrations sign in to by OAuth, one per environment, in the operator's app and in any organisation's own app. <!-- applies: grep **/*.ts oauth2Auth\( -->
- An existing Microsoft 365 organisation that connects again adds `<APP_URL>/api/integrations/callback` to its Entra app registration (Authentication, Web redirect URIs): admin consent now returns to the kit's callback, not the connectors plugin's. <!-- applies: grep **/plugin.json "id":\s*"(?:m365|connectors)" -->
- An integration that declares `webhooks` is reachable only where the vendor can reach the app: a deployment behind an allow-list opens `/api/hooks/integrations/*`, and development uses `pnpm dev:tunnel`. For `app` mode, set the operator's secret named by `appSecretKey` with `pnpm provision` and register `<APP_URL>/api/hooks/integrations/a/<integration id>` in the vendor's console. <!-- applies: grep **/*.ts defineWebhooks\( -->
- **Before deploying, plan the rollback: a rollback to 1.14 cannot open a value sealed after the upgrade.** A plugin that seals with `sealSecret` needs no change (its old values still open, and are written in the new `v1.` form on their next save), but once one is written only 1.15 reads it, so keep a database backup from before the deploy. <!-- applies: grep **/*.ts sealSecret\( -->
- The `integrations` flag ships on with no `FEATURES_ENABLED` entry: Settings → Integrations, AI tool connections and My connections appear for every organisation, each integration off until its admin turns it on, and the public routes `/api/integrations/callback`, `/api/integrations/client-metadata.json` and `/api/hooks/integrations/*` answer. `FEATURES_DISABLED = "integrations"` in both tomls (`"mcp,integrations"` for both features) darkens all of it, the public routes and the scheduled tasks included. <!-- applies: info -->
- Without a session, `GET /api/integrations/callback` answers 302 and `GET /api/integrations/client-metadata.json` 200: adjust the app's own tests that walk the routes or list the paths that must answer 403 or 404. <!-- applies: info -->
- The integrations unit's tasks share the existing crons, hourly at :16 (health probes, webhook subscription renewals) and daily at 04:00 (re-sealing, pruning), and read only organisations that have something installed; neither toml changes. An app that moved the agents' sweep with `sweepCron` needs nothing: the kit's hourly tasks, the integrations health probes included, then run on that expression (every 10 minutes for `'*/10 * * * *'`), and `kit.units[].scheduledTasks` lists them there. The gate's `units` check now fails on any unit's task, a kit unit's included, on an expression one of the tomls does not trigger. An app that lists the crons it expects adds the unit to `16 * * * *` (or its `sweepCron`) and `0 4 * * *`. <!-- applies: info -->
- A remote MCP server that signs in by OAuth fetches `<APP_URL>/api/integrations/client-metadata.json`, so such an AI tool connection needs a public https `APP_URL`; with a local or http one it answers 502 `mcp_sign_in_unavailable` (in development, `pnpm dev:tunnel`). <!-- applies: info -->
- For organisations to start with AI tool connections allowed, replace `integrationsConfig` with `createIntegrationsConfig({ INTEGRATIONS_MCP_SERVERS_DEFAULT: 'trusted_only' })` (or `'any'`) in `apps/web/src/config.ts`; it moves every organisation whose admins never saved the setting, and a deployment may override it with `INTEGRATIONS_MCP_SERVERS_DEFAULT` in `[vars]`. Optional `[vars]`: `INTEGRATIONS_RETENTION_DAYS` (30), `INTEGRATIONS_REFRESH_CLAIM_SECONDS` (30), `INTEGRATIONS_OUTBOUND_MAX_FAILURES` (10). <!-- applies: info -->
- To rotate `OAUTH_ENCRYPTION_KEY`, put the old value in the secret `OAUTH_ENCRYPTION_KEY_PREVIOUS` (never in a toml), set the new one, deploy, and drop the previous one once the nightly `rotateIntegrationSecrets` run reports nothing failed. `apps/web/.dev.vars.example` may list the name. <!-- applies: info -->
- `INTEGRATION_WEBHOOK_RATE_LIMIT` is a constant, not a var. A plugin's integration events are named `<integration id>.<name>`, and an `eventTrigger` on one casts the name to `EventName`. <!-- applies: info -->
- A handler table keyed by every job type (`{ [T in JobType]: … }`) gains `integrations.inbox` and `integrations.outbound`; a `HomeSummary` built by hand (a test helper, a seed) gains `integrations: null`. The typecheck names each. <!-- applies: info -->
- `pnpm mcp:conformance` runs the official MCP conformance suite against the remote MCP client, with `@modelcontextprotocol/conformance` (pinned `0.2.0`) as a root dev dependency and `scripts/mcp-conformance-baseline.yml`; a copy that drops `scripts/mcp-conformance.mjs` needs neither. <!-- applies: info -->
- People see: Settings pages at full width; Settings → MCP server in the AI group; an "Integrations" group in Settings with each integration, "AI tool connections" and each remote server; My connections in the user menu; Home's "Integrations need attention" and "Connect your accounts"; Admin → Integrations; and the Connect card in chat. <!-- applies: info -->

## Conflicts to expect

- `apps/web/src/kit.ts` → the upgrade adds `kitIntegrationsUnit` and its import where it can → add them by hand only where the report says the edit was skipped (How to apply).
- `apps/web/src/config.ts` → `integrationsConfig` is added to the slices → keep the app's own slices beside it.
- `apps/web/src/ui/{App.tsx,kit.ts,pages/settings/{tabs.ts,SettingsLayout.tsx},pages/admin/AdminLayout.tsx,pages/home-sections.ts}` → routes, one user-menu link, one admin tab and two Home sections are added, and `SettingsLayout.tsx` builds one settings item per integration (`useManageableIntegrations`) and, after them, "AI tool connections" and one per remote server (`useManageableMcpServers`) → keep both when merging.
- `apps/web/src/ui/pages/{MyConnections.tsx,integrations-guards.ts,settings/IntegrationsLanding.tsx}` → AI tool connections are added beside the integrations → keep both when merging.
- `apps/web/src/api/index.ts` → the callback, client-metadata and `/api/hooks/integrations` mounts before the authed table, `['/api/integrations', integrationsRouter, requireFeature('integrations')]` in it, and their imports → keep both when merging.
- `apps/web/src/api/routes/admin.ts` → `after` passed to `leaveSupportAs` and `setGlobalAdminAs`, and `GET /integrations` → keep both when merging.
- `apps/web/src/db/schema/index.ts` → one more `export * from '@rocketflare/kit-integrations/schema'` line → keep it.

## Verify

- `pnpm test --kit kit-integrations` passes.
- `pnpm integration new smoke --auth apikey --in <a domain>` writes a declaration and a test that passes as written (`pnpm test config`); delete both afterwards.
- `pnpm web roles:table` shows `Integration` and `IntegrationConnection` rows, and `docs/roles-table.md` is unchanged after it.
- `pnpm gate` passes.
- `pnpm db:migrate` applies the generated migration, and `pnpm db:generate` run again writes nothing.
