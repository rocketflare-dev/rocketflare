# Integrations foundation: `kit:integrations`

Status: design settled 2026-12-22, phase 1 in progress. Kit-only: delete each part as it lands.

## Context

Most Rocketflare apps will integrate with something else. The kit has pieces for this, but they are spread
out and copied between plugins:
- `connectors` is a provider-neutral base, but it only does admin consent and client credentials, and its
  resources (users, groups, calendar) are hardcoded.
- `freeagent` has its own OAuth, refresh, client and tools stack.
- `web-knowledge` stores its own sealed API key.
- A Standard Webhooks verifier exists in identity, but nothing outside identity can use it.
- A URL guard exists only inside `cimd.ts`.

Nothing in the kit or the plugins does outbound webhooks, a shared HTTP client, per-user OAuth with PKCE,
key rotation for sealed secrets, or an MCP client. Agents get no events or tools from integrations.

Goal: one foundation that makes an integration quick to build, secure by default, and manageable by an
organisation's admin. It should cover:
- Outbound API calls with API-key or OAuth credentials, held by the organisation or per user
- Inbound webhooks
- Outbound webhooks
- Remote MCP servers
- Events and tools that agents use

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

### Package and surface
New package `packages/kit-integrations`. It sits after `kit-core` and `kit-ai`, and before `kit-mcp`
(update the boundaries order in root `KIT.md`). It is exposed as kit-sdk subpath
`@rocketflare/kit-sdk/integrations`, and UI hooks go under `ui-kit`. The unit `kit:integrations` is
registered beside `kit:knowledge` in `apps/web/src/kit.ts`.

### `defineIntegration(...)`: what a provider declares
A provider declares its integration in a new unit slot, `integrations`, on `ServerPlugin` and domains
(`packages/kit-sdk/src/plugin-types.ts`):
- `id`, `title`, `icon`
- **`hosts`**: the allowlist. The client refuses every other host.
- **`auth`**: one or more of:
  - `apiKey({ fields, place: bearer|header|query })`
  - `oauth2({ authorizeUrl, tokenUrl, scopes, pkce: true, flows: ['authCode','clientCredentials'], adminConsent? })`
  - `none`

  Client id and secret come from the operator's secrets, or from the organisation's own app (bring your own
  app, as `connectors` does with `byo_client_id`).
  The vendor conversation, such as m365's consent plus `id_token` proof, stays in a provider hook
  (`completeConsent`), as it does in `connectors` today.
- **`ownership`**: `org` | `user` | `both`, plus `many` (several accounts of one provider, e.g. two workspaces)
- **`health(client)`**: runs when an account is connected, from "Test", and hourly at most
- **`webhooks?`**:
  - `verify(req, secret)`. Defaults to Standard Webhooks; a provider HMAC hook is the alternative.
  - `handshake(req)`, e.g. Graph's `validationToken`
  - `toEvents(payload)`, which maps a delivery to typed kit events
  - `subscribe` / `renew` / `unsubscribe` for subscriptions the provider expires (Graph)
- **`events`**: zod contracts emitted through the existing `emitEvent`, so `eventTrigger` starts agent runs
  with no new mechanism
- **`tools(ctx, client)`**: ordinary `defineTool` tools. The name gets the integration id as a namespace.
  - Calls to the connected provider default to `egressAccepted: 'the organisation connected <title>'`.
  - A write is `sideEffects`, and is `requiresApproval` unless the provider opts out per tool.

### Tables (all `tenantRef` + `tenantIsolation()`)
**Two levels, settled 2026-12-22.**
- An **installation** exists once per organisation per integration. It holds:
  - whether the integration is enabled
  - the app mode: the operator's app, or bring your own app, with its client id and secret sealed
  - the vendor's tenant id
  - the policy: who may connect, whether user connections are allowed, and the scopes
  - `settings`, validated by the integration's zod schema

  An API-key integration still gets an installation row, holding only its policy.
- A **connection** is an account belonging to the organisation or to a user. It belongs to an installation.
  - With `many`, an owner may have several connections.
  - Without `many`, a unique constraint allows only one.
- **Plugin state** (sync cursors, mirrors) lives in the plugin's own tables, with a composite foreign key
  `(tenant_id, connection_id)` to the connection and `onDelete: 'cascade'`. It never goes in jsonb on the
  connection.
- **Disconnect** revokes the credential at the vendor (best effort), deletes the credentials, and sets
  `status: 'disconnected'`. The row and its mirrored data stay.
- **Remove** is a separate action that must be confirmed. It deletes the connection, and the plugin's data
  goes with it through the cascade.

The tables:
- `integration_installations`: `integration_id` (unique per tenant), `enabled`, `app_mode`, the sealed
  bring-your-own credentials, `external_tenant_id`, `policy`, `settings`
- `integration_connections`: `installation_id`, plus:
  - identity: `integration_id`, `owner_type` (org | user), `owner_user_id`, `label`, `external_account_id`
  - state: `status` (active | needs_reconnect | error | disabled), `scopes`, `health_checked_at`, `last_error`
  - `created_by`
- `integration_credentials`: sealed fields per connection (`access`, `refresh`, `apiKey`…), `expires_at`, `kid`
- `integration_refresh_claims`: a claim row that makes refresh single-flight (never a `Map`)
- `integration_webhook_endpoints`: an opaque endpoint id per connection, its sealed signing secret (two during
  rotation), and the provider subscription id and expiry
- `integration_inbox`:
  - holds each received delivery: `delivery_id`, which is unique per endpoint and deduplicates
  - status and retention
- `integration_outbound_state`: one row per installation per declared outbound key: `enabled`, failure count, `disabled_reason`
- `integration_deliveries`: the outbox and delivery log, with attempts, response code and the next retry time

### Credential vault
- Extend `sealSecret`/`openSecret` (`packages/kit-sdk/src/secrets.ts`) with a **keyring**: a `kid` prefix, and
  `OAUTH_ENCRYPTION_KEY` plus an optional previous key.
- Bind AAD to the row id, as Executor does.
- A rotation job re-seals the rows.
- Values sealed by older releases still open, so an app needs no migration of data.

### The client: `ctx.integrations.client(connection | { integration, for: requester })`
**Whose credential acts** (settled 2026-12-22):
- A run with a requester:
  - The person's own connection is used when `ownership` allows it.
  - The organisation's connection is the fallback, but only for `both`.
  - For `user` only, there is no fallback. The tool answers `{ error: 'not_connected', hint }`, and chat
    shows a Connect card.
- A run with no requester (event, cron, system actor) uses the organisation's connection only. A run that
  must act as a person carries an explicit `actAs: userId`. That person consents when they create the
  trigger, and the consent is audited. A person's token is never borrowed silently.
- An organisation connection made through an OAuth sign-in is shown as "Organisation account, connected by
  X". The docs recommend a service user or client credentials.
- When a member leaves:
  - Their user connections are revoked and deleted (`onMembershipEnded`).
  - Organisation connections they made are flagged `needs_reconnect`, not deleted.
- **Who it ran as is always captured.** Every outbound call's span carries:
  - `rocketflare.tenant_id`
  - `user.id` (the acting person)
  - `rocketflare.run_id` when in a run
  - `rocketflare.integration.id`
  - `rocketflare.integration.connection_id`
  - `rocketflare.integration.connection_owner` (`org` | `user:<id>`)
  - `rocketflare.integration.acting_as` (`person` | `system:<unit>` | `act_as:<id>`)

  The span keys are added to `observability/internal/genai-attributes.ts`'s table.

### The record: one thread (settled 2026-12-22)
There is no new log table and no second audit trail.
- **Every call:** a span, plus a daily rollup of counters on the connection (calls, errors, last used). There
  is no row per call.
- **Durable record:** `audit_events`, written through an injected `audit` effect, so kit-integrations never
  imports kit-agents. It commits in the call's transaction, and a call whose row fails does not run.
  - **Integration tool calls** enrich the existing `tool.called` row and the `tool.end` timeline event with
    `integration`, `connectionId`, `connectionOwner` and `actingAs`. Their HTTP calls are child spans of the
    tool span. Outside a run (chat, MCP, sync, webhook jobs), the same `tool.called` row is written with
    `runId` null. This closes chat's audit gap for integration writes.
  - **New types** are only for what a run never does: `integration.connected`, `.disconnected`, `.rotated`,
    `.act_as_set`, `.outbound_toggled` and `.mcp_exposure_changed`. They are added to
    `AUDIT_EVENT_TYPES`.
- **Inbound activity is one thread:**
  1. A delivery becomes an `integration_inbox` row.
  2. The inbox row emits an event that carries `inboxId` and `connectionId`; the delivery id is its
     idempotency key.
  3. The event starts a run, which stores the event in `agent_runs.trigger_event_id`.
  4. The run's `tool.called` rows lead to the outbound calls.

  The inbox job's span is linked to the run's trace. The run view shows the whole chain.
- `integration_inbox` and `integration_deliveries` are operational tables, for retry and replay. They are not
  the record.

Behaviour:
- Built from the best of `FreeAgentClient` and the URL guard in `kit-mcp/src/cimd.ts`. Move that guard into
  the new package; `cimd.ts` then imports it.
- **No proxy, no secret handles** (settled 2026-12-22): integration code is reviewed, and a plugin is not sandboxed,
  so an in-process proxy would be a false boundary. `client.fetch()` attaches the credential and pins `hosts`,
  dropping auth on a cross-host redirect, which guards model-chosen URLs and paths. `client.credentials()` is the
  explicit way to get the raw token for a vendor SDK, and host pinning is the caller's job after it.
- Refreshes before expiry through the claim row, and refreshes once more and retries on a 401.
- Honours `429` and `Retry-After` within a cap.
- Enforces a timeout and a response-size cap, and follows `Link`-style pagination.
- `invalid_grant` sets `needs_reconnect` and notifies the connection's owner.
- **Vendor SDKs** (settled 2026-12-22) use the same path through `client.sdk(factory)`, which offers two hooks:
  1. `fetch` (preferred). It is `client.fetch`, for example `new Octokit({ request: { fetch } })`. It keeps
     host pinning, retries, spans and counters.
  2. `accessToken()` (fallback). It returns a fresh token and refreshes it under the claim row. It loses our
     retries and the per-call spans. The tool span and the `tool.called` row still record the call.

  `client.credentials()` stays the escape hatch. The rules for an SDK on Workers go in the integrations rule:
  - It must run on workerd. Prove that with `pnpm dev`, not only the Node tests.
  - It must load lazily with `import()` inside the handler, never at startup (`pnpm startup`).
  - If it does not run on workerd, use its types with `client.fetch` instead.
- Logs are redacted. Each call gets a span and per-connection counters.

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
- **The job** runs `toEvents`, then `emitEvent` with `idempotencyKey = delivery id`.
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

### Management
- **Settings → Integrations** (admin), built in kit chrome:
  - available integrations and the organisation's connections
  - status and health, Test, Reconnect, Rotate secret, Disconnect
  - each connection's webhook endpoints, the inbox and the outbound delivery log, with Replay
  - the tools picker for MCP servers
- **User menu → My connections**, for per-user accounts
- **Permissions are data in the role matrix, and an app can change them** (settled 2026-12-22).
  - `kit:integrations` declares two subjects:
    - `Integration` (an installation), with the fields `integrationId`
    - `IntegrationConnection`, with the fields `integrationId`, `ownerType` and `ownerUserId`, listed in
      `SUBJECT_FIELDS`
  - Default cells in `kitRoles`:
    - Owner and admin: `manage` both subjects.
    - Member: `read` on `Integration` (status only), and `manage` on `IntegrationConnection` when
      `{ ownerType: 'user', ownerUserId: actorRef('userId') }`.
    - Support: `read`, which covers status and the delivery log. Secrets are never returned to anyone.
  - **An app changes the cells**, for example `withCells(kitRoles, 'member', …)`. It adds roles with
    `withAppRoles`. A condition on `integrationId` scopes a role to one integration: a `finance` role could
    be given `manage Integration { integrationId: 'xero' }`.
  - `pnpm web roles:table` shows the result, and `checkMatrix` refuses any matrix that widens support.
  - **Services check by instance** (`tenantInstance('IntegrationConnection', row, …)`) and build lists with
    `rulesToSql`. A service never compares a role name.
  - The installation's policy ("members may connect their own account") is configuration, ANDed with the
    ability. It never grants a power.
  - `actAs` is always the person's own consent, whatever their role.
  - The `integrations` feature flag gates the mount, the pages and the tools. Each organisation also has a
    switch on each installation.
  - Add a section on integrations to `.claude/skills/rf-how-do-i/roles.md`.
- `activity_events` for connect, disconnect, rotate and replay
- CLI: `integrations list|status|test|deliveries|replay`
- `docs/CONCEPTS.md` §17 is rewritten as the integrations entry, keeping its number. Rules go in
  `.claude/rules/kit/integrations.md`.
- `/rf-how-do-i` gains an "integrate with X" path.

### Operations (settled 2026-12-22)
- **Health state per connection**: `healthy`, `degraded`, `needs_reconnect`, `error` or `disconnected`.
  - It is computed from the call counters and the `health()` probe.
  - The probe runs at most hourly through `perTenantTask`, and only for connections with no traffic.
- **A change of state notifies whoever can act**: admins for an organisation connection, the owner for a
  user connection.
  - It sends one in-app notification and one email, with a cooldown.
  - A Home section, "needs attention", shows only when something is wrong.
- **Provider subscriptions** are renewed by the hourly cron well before they expire. A failed renewal marks
  the connection `degraded`, and sync falls back to polling, so data arrives late but is not lost.
- **Expiring secrets**: a bring-your-own secret or API key may carry `expiresAt`. Notices go out 14 days and
  3 days before it expires.
- **Platform `/admin`**: counts of connections by state for each integration, across organisations. It shows
  only counts and ids.
- **Inbox and outbox**: failed items stay in the log, with Replay. `INTEGRATIONS_RETENTION_DAYS` defaults to
  30.

### Screens for people who are not technical (owner requirement, 2026-12-22)
- **Overview pages are crisp, visual and simple.**
  - One card per integration: vendor logo, name, one plain status, and one main button.
  - Built in kit chrome, and checked with `pnpm design:lint` and `docs/design/DESIGN.md`.
- **Plain words, no jargon**:
  - **Statuses**: "Connected", "Needs attention", "Reconnect needed", "Turned off".
  - **Buttons**: "Connect", "Reconnect", "Test connection", "Turn off".
  - Never "OAuth", "token", "scope", "webhook", "endpoint", "MCP", "tenant" or "payload" in the main view.
  - Permissions are shown as plain sentences ("Can read calendars").
  - MCP servers are presented as "AI tool connections", and trust as "Allowed to run without asking" versus
    "Ask before each use".
- **Technical detail sits behind a "Details" disclosure**, for admins who want it: ids, scopes, endpoint URLs,
  the delivery log with Replay, and the raw error.
- **Every problem says what happened and what to do**, with the button that fixes it. For example: "Microsoft
  365 stopped accepting our sign-in. Reconnect to keep calendars up to date." [Reconnect]
- Toasts are for errors only, as in the rest of the kit.
- The words go in a new `ui.md` line or in the integrations rule.
- The UI ticket is reviewed against this list by someone who is not technical, or a stand-in.

### Developer experience (settled 2026-12-22; ships in phase 1)
- **Scaffold**: `pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>]` writes:
  - a `defineIntegration` with `hosts`, auth, `health`, one read tool and one write tool that needs approval
  - a test file
  - the operator's secret names in the shared contract and in `.dev.vars.example`
- **Test kit**: `@testkit/integrations`.
  - `fakeVendor({ hosts, routes })` asserts host pinning and records each call with who it ran as.
  - `connectAs(tenant, user, integration, creds)` connects without going through OAuth.
  - `deliverWebhook(endpoint, payload, { sign })`
  - Copyable cases for tenant isolation and for calls over MCP.
- **Local webhooks**: `pnpm dev` prints each endpoint's local URL. The guide shows how to expose it through a
  named Cloudflare tunnel.
- **Guidance**:
  - `/rf-how-do-i` gains an "integrate with X" path.
  - `.claude/rules/kit/integrations.md` holds the rules: no proxy, `client.sdk`, SDKs on Workers, who acts,
    outbound handlers.

### Catalogue
There is no catalogue or generator in this plan. Executor's catalogue entries are TypeScript packages with no
licence stated, so the kit does not vendor them. The long tail is reached through the MCP client: Executor,
or a vendor's own MCP server.

## Phases (each its own `pnpm map` build, ≤2 subagents at once, one PR per phase; order settled 2026-12-22)

1. **Foundation and m365 migration**
   - Build:
     - the package
     - the tables and migration
     - the keyring vault
     - `defineIntegration` with apiKey and oauth2: authCode with PKCE, clientCredentials, and the
       adminConsent hook
     - the client, including `client.sdk`
     - the unit slot and tools wiring
     - Settings → Integrations and My connections
     - the CLI
     - the audit and span thread
   - Then, in the `rocketflare-plugins` repository, move `connectors` and `m365` onto it, migrating in place. The
     detail is above.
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
- New: `packages/kit-integrations/**`, `packages/kit-sdk/src/integrations.ts`,
  `.claude/rules/kit/integrations.md`, `docs/plans/integrations.md`
- Edit:
  - `packages/kit-sdk/src/plugin-types.ts` (the `integrations` slot)
  - `packages/kit-sdk/src/secrets.ts` (the keyring)
  - `packages/kit-core/src/identity/idp/standard-webhooks.ts` (moved, re-imported)
  - `packages/kit-mcp/src/cimd.ts` (the shared guard)
  - `apps/web/src/kit.ts` (the unit)
  - `docs/CONCEPTS.md` §17 and §19
- Reuse:
  - `signState`/`verifyState`
  - `emitEvent` and `eventTrigger` (`packages/kit-sdk/src/agent-runs.ts`)
  - `perTenantTask`
  - `rateLimit`
  - `defineTool` and the egress machinery (`packages/kit-ai/src/tool-loop/internal/egress*.ts`)
  - the public mount pattern
  - the queue backoff in `kit-core/src/jobs/internal/consumer.ts`
- Plugins repo: `plugins/connectors/**`, `plugins/m365/**`, later `plugins/freeagent/**`

## Verification
- **Tests:**
  - API tests per table and route: a second organisation cannot read connections, credentials, inbox or
    deliveries, and a member cannot use another member's user connection.
  - `callMcpTool` cases for integration tools and remote MCP tools: exposure, scopes, and the trifecta refused.
  - A fixture integration in `packages/kit-testkit/src/fixtures/` (never a plugin's keys) with a fake
    provider, covering:
    - refresh is single-flight under concurrency
    - a 401 triggers one retry
    - a 429 waits for `Retry-After`
    - a host off the allowlist is refused
    - `invalid_grant` sets `needs_reconnect`
    - webhook verification: bad signature, replay, a stale timestamp, a duplicate delivery id
    - the keyring opens old values and re-seals them
- **Mutation-proven** access-control tests, with the table reported (access control changes).
- **Commands:** `pnpm test --kit kit-integrations`, `pnpm kit:boundaries`, `pnpm gate`, and `pnpm ci:local`
  before the PR.
- **Real artefact:** `pnpm seed` under Node, and `pnpm dev` on a free `DEV_PORT`. Then:
  - Connect a real m365 dev tenant.
  - Receive a real Graph notification through a named tunnel.
  - See the event start an agent run.
  - In phase 4, connect a local Executor container and call one of its tools from chat.
