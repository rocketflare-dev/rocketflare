# Integrations foundation: `kit:integrations`

Status: phase 1 (foundation) landed in `packages/kit-integrations`; its design is now its README, its tests, `.claude/rules/kit/integrations.md` and `docs/CONCEPTS.md` §17. What is left is the m365 migration of phase 1, and phases 2 to 5. Kit-only: delete each part as it lands.

## Context

Goal: every integration quick to build, secure by default and manageable by an organisation's admin. What is
left to cover:
- Inbound webhooks
- Outbound webhooks
- Remote MCP servers
- Events agents react to

Nothing in the kit or the plugins yet does outbound webhooks, per-user OAuth with PKCE outside the foundation, or an MCP client.

**Settled with the owner (2026-12-22):**
- Copy Executor's model natively; do not embed Executor. Executor's model is:
  - providers: allowed hosts, an auth scheme and a health check
  - accounts: per user or shared, possibly several of one provider
  - credentials injected by a proxy, so integration code never holds a token
- Executor, or any MCP server, is reached through our MCP client.
- It is a **kit unit, `kit:integrations`**, optional like `kit:knowledge`. Providers are plugins or app domains.
- **The MCP client is built into the foundation.** This reverses the earlier "MCP client is a plugin" decision,
  so update `owner-design-decisions.md` memory.
- **m365 is migrated first** and is the end-to-end proof.

## Design

Phase 1's design (the package, `defineIntegration`, the tables, the vault, the client, who acts, the record, the
operations, the screens, the scaffold and the test kit) is in code and guidance. What the later phases need from it:
a connection and its installation (`integration_connections`, `integration_installations`), the client's
`fetch`, the declaration's `webhooks`, `events` and `outbound` keys, the audit types
(`integration.rotated`, `.outbound_toggled`, `.mcp_exposure_changed` exist, unused), and `INTEGRATIONS_RETENTION_DAYS`
(it already prunes the daily counters; phase 3 and 4 tables join it).

New tables for the later phases, all `tenantRef` + `tenantIsolation()`:
- `integration_webhook_endpoints`: an opaque endpoint id per connection, its sealed signing secret (two during
  rotation), and the provider subscription id and expiry
- `integration_inbox`: each received delivery, `delivery_id` unique per endpoint (deduplicates), status, retention
- `integration_outbound_state`: one row per installation per declared outbound key: `enabled`, failure count, `disabled_reason`
- `integration_deliveries`: the outbox and delivery log, with attempts, response code and the next retry time

**Inbound activity is one thread:** a delivery becomes an `integration_inbox` row; it emits an event carrying
`inboxId` and `connectionId`, the delivery id its idempotency key; the event starts a run
(`agent_runs.trigger_event_id`); the run's `tool.called` rows lead to the outbound calls. The inbox job's span is
linked to the run's trace. `integration_inbox` and `integration_deliveries` are operational tables, for retry and
replay, not the record.

Declaration additions (the `defineIntegration` fields of phase 3 and 4):
- **`webhooks?`**: `verify(req, secret)` (default Standard Webhooks; a provider HMAC is the alternative),
  `handshake(req)` (Graph's `validationToken`), `toEvents(payload)`, and `subscribe` / `renew` / `unsubscribe` for
  subscriptions the provider expires
- **`events`**: zod contracts emitted through `emitEvent`, so `eventTrigger` starts runs with no new mechanism

### Inbound webhooks
- **Two routing modes** (settled 2026-12-22). Zoom and operator-registered apps need the second.
  - **Per endpoint**: `/api/hooks/integrations/e/:endpointId`. The id is random and unguessable, and gives
    one tenant and one connection. Each endpoint has its own sealed secret.
  - **Per app**: `/api/hooks/integrations/a/:integrationId`.
    1. The signature is verified first, with the operator's app secret.
    2. `resolveInstallation(payload)` returns the vendor's account id.
    3. The tenant is looked up through a unique index on `(integration_id, external_tenant_id)`.
    4. The request continues under `requireOn(tenantId)`.

    That lookup is the one cross-tenant read. It goes in the unscoped allowlist with its reason, and it
    returns only a tenant id.
  - An unknown id, a bad signature and an unknown account all get the same `404`.
  - Vendor URL handshakes are covered by `handshake`: Zoom's `endpoint.url_validation`, Slack's
    `url_verification` and Graph's `validationToken`.
- **Order of work:**
  1. Rate limit
  2. Handshake
  3. Verify, against a cap on body size and a timestamp tolerance
  4. Insert into the inbox, deduplicating on the delivery id
  5. Answer `202` and enqueue `integrations.inbox`
- **The job** runs `toEvents`, validates each event against its declared contract, then `emitEvent` with `idempotencyKey = <inbox id>:<index>`. Replay emits new events under `<inbox id>:<replay id>:<index>`, so the agents run again.
- **Pattern to follow:** `apps/web/src/plugins/example-feature/api/public.ts`.
- **Vendor-fixed paths:** use `outsideMounts`.

### Outbound webhooks (settled 2026-12-22)
Outbound webhooks are declared by the developer in the integration. There is no generic admin
"subscribe a URL to an event".
- `outbound: { <key>: on('<event>', async (event, { client }) => client.fetch(...)) }` sits next to the
  integration's tools. The handler shapes the payload in reviewed code.
- It runs on the existing event delivery, as a job for each organisation connection. Retries use the queue's
  backoff.
- It goes through `client.fetch`, so it gets host pinning, the credential, and spans that say who it ran as.
- `standardWebhooks.sign()` is a helper for targets that expect Standard Webhooks. Move the signer and
  verifier out of `kit-core/src/identity/idp/standard-webhooks.ts` into the new package; identity then
  imports them.
- The target URL is either:
  - the integration's `hosts`, or
  - a URL setting the developer declares in the settings schema (a Slack or Teams incoming webhook, a
    customer's endpoint).

  An admin enters that URL. It is checked by the URL guard and becomes the pinned host.
- An admin can:
  - enable or disable each declared webhook for the installation
  - view the delivery log, and replay a delivery

  A webhook is auto-disabled after N consecutive failures, and admins are notified. Enabling or disabling
  writes an `integration.*` audit row. The event id goes on the delivery row and the span.
- **Built (phase 4, T2):**
  - The integrations unit derives one event subscriber per declared webhook (`eventSubscribers(units)`).
  - On an event it enqueues one `integrations.outbound` job, ids only, per organisation connection. The
    organisation's connections only: an integration of people's own accounts sends nothing.
  - The job's delivery row is unique on connection, key and event, and claimed by moving `attempts`.
  - The handler runs as `system:<unit>`. The client is pinned to `hosts` alone or to the admin's address alone.
  - A 4xx fails the delivery at once. Anything else is retried by the queue, and fails after four tries.
  - The digest is of the body the client sent, seen at the transport.
  - Replay claims the row (`failed` or `sent` to `pending`, once), so a double press is a 409.
- The rule: a handler for an event about a restrictable row runs as the system actor, and must send no more
  than the connected party may see. This is checked in review and stated in the integrations rule.

### MCP client (built in)
An integration kind, `mcp`. An admin adds a remote server URL, which goes through the URL guard. Auth is one of:
- OAuth 2.1 with PKCE. The app publishes its own CIMD client metadata document, and uses DCR only where the
  remote server requires it. This matches the MCP server's no-DCR stance as far as servers allow.
- An API key
- None

Its tools:
- `tools/list` is cached per connection. The admin picks which tools are exposed. They become `Tool`s named
  `<connection slug>_<tool>`.
- `readsContent: true`, and `egressAccepted` (the organisation chose this server).
- `sideEffects` comes from the tool's `readOnlyHint` and the admin's override. Unknown means side-effecting,
  and therefore `requiresApproval` in runs.
- Remote tools never re-expose through our `/mcp`, which prevents MCP-to-MCP laundering.

**Trust is the organisation's call** (settled 2026-12-22):
- Only an admin adds an MCP server and sets its trust level. A member may only link their own account to a
  server the organisation has added.
- The organisation's policy is `mcpServers: off | trusted_only | any`.
  It lives in `integration_org_settings`, one row per organisation (no row is `off`), the unit's own
  row as `mcp_settings` is: not in `tenant_settings.settings`, the app's bag that a route shallow-merges
  with no validation or audit, and not on an installation, which is per integration (phase 2, T1).
- **Trusted** servers (a vendor's own server, the organisation's Executor):
  - `egressAccepted`, naming the server
  - Reads run freely.
  - Writes follow `readOnlyHint` and the admin's override. Unknown means `requiresApproval` in runs.
- **Untrusted** is the default for a new server.
  - Every tool is `requiresApproval`.
  - It is offered only in agent runs, never in chat or MCP.
- At either level:
  - Results are wrapped as untrusted content and count as `readsContent`, so the trifecta still applies.
  - Remote tools never re-expose through our `/mcp`.
  - A change to trust or exposure writes `integration.mcp_exposure_changed`.

Connecting an Executor instance is the interop proof.

### Management still to add
- Per connection: its webhook endpoints, the inbox and the outbound delivery log with Replay, and for MCP servers
  the tools picker, behind "Details" in Settings → Integrations, in the plain words of the foundation's screens
- CLI: `integrations deliveries|replay`
- An `activity_events` row for replay
- **Provider subscriptions** are renewed by the hourly cron well before they expire. A failed renewal marks the
  connection `degraded`, and sync falls back to polling, so data arrives late but is not lost
- **Inbox and outbox**: failed items stay in the log, with Replay
- **Local webhooks**: `pnpm dev` prints each endpoint's local URL; the guide shows a named Cloudflare tunnel (`cfld`)
- `@testkit/integrations` gains `deliverWebhook(endpoint, payload, { sign })`
- The integrations rule gains the outbound-handler rule below, and `CONCEPTS.md` §17's gaps shrink with each phase

### Catalogue
There is no catalogue or generator. Executor's catalogue entries have no stated licence, so the kit does not
vendor them. The long tail is reached through the MCP client.

## Phases (each its own `pnpm map` build, ≤2 subagents at once, one PR per phase; order settled 2026-12-22)

1. **Foundation: landed.** Left of it, in the `rocketflare-plugins` repository: move `connectors` and `m365` onto
   `kit:integrations`, migrating in place. That is the end-to-end proof of the foundation

2. **MCP client**, with organisation trust levels. It is proved against Executor's self-hosted image and
   one vendor MCP server. It reuses phase 1's OAuth and per-user connections.
3. **Inbound webhooks and events.** Both routing modes: per endpoint, proved by m365 Graph subscriptions
   (`validationToken`, `clientState`, renewal by cron); per app, proved by a Zoom-style fixture.
   `connectors` emits change events for agents.
4. **Outbound webhooks**: declared `outbound` handlers, signing helper, outbox and log, replay, admin enable/disable, auto-disable.
5. **freeagent migration**, which proves refresh-token rotation. `web-knowledge` moves its key into the vault.

**Cut:** the OpenAPI generator, because MCP covers the long tail. Revisit it only if hand-written
integrations prove slow.

Kit obligations, in every phase:
- a porting note in `docs/upgrades/unreleased/`, with `exports`
- `pnpm kit:regen` and `pnpm kit:boundaries`
- docs kept in sync: `apps/web/src/plugins/KIT.md`, `.claude/skills/rf-plugin/reference.md`, and
  `SETUP.md` for the new secret/keyring var and `apps/web/.dev.vars.example`
- the design written to kit-only `docs/plans/integrations.md` at the start, and deleted as phases land

## Critical files
- Reuse: `emitEvent` and `eventTrigger` (`packages/kit-sdk/src/agent-runs.ts`), `perTenantTask`, `rateLimit`,
  the public mount pattern (`apps/web/src/plugins/example-feature/api/public.ts`), the queue backoff in
  `kit-core/src/jobs/internal/consumer.ts`, the Standard Webhooks verifier in
  `kit-core/src/identity/idp/standard-webhooks.ts` (moves into `kit-integrations`; identity then imports it)
- Plugins repo: `plugins/connectors/**`, `plugins/m365/**`, later `plugins/freeagent/**`

## Verification
- **Tests:** API tests per new table and route: a second organisation cannot read endpoints, inbox or deliveries.
  `callMcpTool` cases for remote MCP tools: exposure, trust, and the trifecta refused. Webhook verification: bad
  signature, replay, a stale timestamp, a duplicate delivery id. Mutation-proven access tests, with the table reported
- **Commands:** `pnpm test --kit kit-integrations`, `pnpm kit:boundaries`, `pnpm gate`, `pnpm ci:local` before the PR
- **Real artefact:** `pnpm seed` under Node, and `pnpm dev` on a free `DEV_PORT`. Then connect a real m365 dev
  tenant, receive a real Graph notification through a named tunnel, see the event start an agent run, and (phase 2)
  connect a local Executor container and call one of its tools from chat
