# Integrations foundation: `kit:integrations`

Status: phases 1 (foundation) and 3 (inbound webhooks) landed in `packages/kit-integrations`; their design is now its README, its tests, `.claude/rules/kit/integrations.md` and `docs/CONCEPTS.md` §17. What is left is the m365 migration of phase 1, the plugins' side of phase 3 (below) and phases 2, 4 and 5. Kit-only: delete each part as it lands.

## Context

Goal: every integration quick to build, secure by default and manageable by an organisation's admin. What is
left to cover:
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
- Per connection: the outbound delivery log with Replay, behind "Details" in Settings → Integrations, in the plain words of the foundation's screens
- CLI: `integrations deliveries|replay` for the outbound log
- **Outbox**: failed items stay in the log, with Replay
- The integrations rule gains the outbound-handler rule below, and `CONCEPTS.md` §17's gaps shrink with each phase

### Catalogue
There is no catalogue or generator. Executor's catalogue entries have no stated licence, so the kit does not
vendor them. The long tail is reached through the MCP client.

## Phases (each its own `pnpm map` build, ≤2 subagents at once, one PR per phase; order settled 2026-12-22)

1. **Foundation: landed.** Left of it, in the `rocketflare-plugins` repository: move `connectors` and `m365` onto
   `kit:integrations`, migrating in place. That is the end-to-end proof of the foundation

2. **MCP client**, with organisation trust levels. It is proved against Executor's self-hosted image and
   one vendor MCP server. It reuses phase 1's OAuth and per-user connections.
3. **Inbound webhooks and events: landed in the kit.** Decisions kept: two routing modes (per endpoint, per app with one tenant-id-only lookup); one 404 for every miss; Standard Webhooks by default; one thread (delivery, event, run) with `<inbox id>:<index>` idempotency and Replay emitting new events; subscriptions renewed hourly, a failed one `degraded`. Left, in the plugins repository: `m365` proves it with Graph subscriptions (`validationToken`, `clientState`, renewal) and `connectors` emits change events for agents.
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
  tenant, receive a real Graph notification through a tunnel, see the event start an agent run, and (phase 2)
  connect a local Executor container and call one of its tools from chat
