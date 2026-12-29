# @rocketflare/kit-integrations

What every integration shares, so a provider declares one thing and gets the rest: an organisation's
installation of it, the connections under that (the organisation's own or a person's), their sealed
credentials, and the abilities that guard them. A provider is a `defineIntegration` in a unit's
`integrations` slot, never a table, a route or crypto of its own.

**Not here:** the keyring itself is kit-core's (`identity/providers/internal/keyring.ts`); this
package seals its credentials through it.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the standard files, the declaration and its registry, the services, the vault and its rotation (one capability) |
| `client/` | what runs a call: the host-pinned client, its token refresh and OAuth mechanics, whose credential acts, the tools that carry it, the URL guard and errors they share, and a remote MCP server's transport and sign-in discovery |
| `internal/` | the database view |
| `tables/` | `integrations.ts`, the five tenant tables; `mcp.ts`, the remote MCP servers' and the organisation's settings |

## How it works

`define.ts` validates what a provider declares (id, hosts, auth, settings) when the app starts, and
`registry.ts` composes every unit's declarations and refuses a duplicate id. An organisation's admin turns
one on (`installations.ts`: policy, settings, an own app's client id and sealed secret); a person or an
admin then makes a connection (`connections.ts`), whose credentials are stored by `credentials.ts`,
sealed with the row's id as additional data (`management.ts` starts an API-key connection and runs a test), and re-sealed by a nightly job (`rotation.ts`) when
the key changes. Everything answers 404 while the `integrations` flag is off.

**A call** (`client/client.ts`): `createIntegrationClient` gives `fetch`, `credentials()` and `sdk()` for one
connection acting as one party. `fetch` is pinned to `hosts`, attaches the credential, drops it on a redirect
to another host, refreshes once on a 401 (`client/tokens.ts`, single-flight by claim row), waits out a `429`
within a cap, and is a span saying whom it ran as. **Who acts** is `client/acting.ts` (the requester's own
connection, else the organisation's where the integration allows it, never a person's with no requester,
`actAs` only with their recorded consent). **Connecting** is `connect.ts` (API key, authorization code with
PKCE, client credentials, admin consent through the provider's `completeConsent`, which may ask for one further signed step: `stepConnectAs`, single use, nothing bound until the proof); `management.ts` starts it
from the screen (the vendor's URL for a sign-in, a direct connect for client credentials) and the vendor's
redirect returns to `callback.ts`, which answers only a redirect to Settings with a code from a fixed list.
**Where a credential may go** is `placement.ts`, for a vendor with several `environments` or a key that follows a
setting: the connection's row names its place (`environment`, `key_setting`, written with its credential), and
`placedDefinition` is the integration as that connection sees it, one place's hosts and endpoints. Calls, refreshes and
revocation all read it, and `client/still-placed.ts` asks the row again after a credential is read. A changed setting or
address deletes the credentials given for the old one (`hold.ts`).
**One client reads its credential once** (`client/client.ts`): held for a minute at most, dropped when it expires or the
service answers 401, and calls that arrive together share one refresh. So a removed connection is refused at the next piece
of work or by the check before a tool call, never by the held credential. Every request is a span
`integration.fetch <id>` with the product where one sign-in has several, and an answer of 400 or more ends it as an error
named by its status.
**A context's client** (`client/context.ts`) is `ctx.integrations.client({ integration })` on the SDK's tool,
agent, event and job contexts: the actor, requester, run and `actAs` come from the context, never an
argument, and a use inside an audited tool call is noted on that call's row. **A health check** is
`probe.ts` (`probeConnection`): the declared `health(client)` through the client, for a person's Test and
for a scheduled probe alike. **Tools**
(`client/tools.ts`) are built by this package's unit for every declared integration and enrich the one
`tool.called` audit row, in a run or not. A requester gets an integration's tools, and the remote MCP servers',
only while they may `read` its `Integration` instance, asked again before each call (`access.ts`); a scope that
names a person who is no longer the requester gets none. **A person's own connection** is reconnected only by
that person (`mayRenewOwner`), and an admin's change of an installation's address holds it for reconnect with
its credentials deleted, while the organisation's connections follow the new address.

**Receiving webhooks** (`webhooks-receive.ts`, `webhooks-router.ts`): the public routes
`/api/hooks/integrations/e/:endpointId` and `/a/:integrationId` call `receiveWebhook`, which holds every check in
order (rate limit per IP across every target, then per endpoint and IP, a body cap, the handshake, verify, the organisation, the inbox row deduplicated
on the delivery id, then 202 and the `integrations.inbox` job with ids only) and answers every miss with one 404. Its
two reads before an organisation is known, each returning only a tenant id, are `webhook-routing.ts`. Standard
Webhooks is kit-core's code, re-exported as `standard-webhooks.ts`. `integrationWebhookRouter` mounts the same at a
vendor-fixed path (a public `outsideMounts` entry).

**The inbox job** (`inbox-job.ts`, `integrations.inbox`) turns a stored delivery into events: the declaration's
`toEvents(payload, ctx)` (the connection, and a client acting as the integration's unit for any follow-up fetch),
each event validated against its declared contract before any is emitted, then `emitEvent` as
`<integration id>.<name>` carrying `inboxId`, `connectionId` and `integrationId`, keyed `<inbox id>:<index>` so a
retried job or a resend never emits twice. The row ends `processed` with the event ids, or `failed` with a fixed
sentence (never the payload or what `toEvents` said). Its span is `integrations.inbox <id>` with the
`rocketflare.integration.*` keys, the inbox id and the delivery id. `webhook-deliveries.ts` is what an admin reads
and does: the list, a delivery's thread (event ids from the row, run ids from `agent_runs.trigger_event_id`) and
Replay, which claims the row once and emits new events under a key carrying its own `replayId`.

**Endpoints and subscriptions** (`webhook-subscriptions.ts`, `webhook-endpoints.ts`): a connection's endpoint
(id, sealed secret, the vendor's subscription and its expiry) is made when it connects (`finishConnect`); `subscribe`
runs deferred, and a failure leaves the connection connected and `degraded` with words (Test retries it; a probe that
works does not clear it). The hourly task (`renewDueSubscriptions`) renews before the expiry, a failed renewal is
`degraded`, and every vendor call about an endpoint is single-flight through `claimed_by` on its row.
`revokeAtVendor` unsubscribes first, while the credential exists. `webhook-endpoints.ts` is the admin's list and
rotation: the new secret current, the old one kept until the cut-over, the vendor told through `renew` or
`subscribe`, one audit row; the secret is shown once, and only for an integration with no `subscribe`.

**Remote MCP servers** (`mcp.ts`, `mcp-connect.ts`) are integrations an admin adds at run time under the reserved
id `mcp`: a row in `integration_mcp_servers`, its connections ordinary connections (slot = the server's id), so the
vault, refresh, counters, health and notices above are theirs too. `mcpRegistered` turns a row into the registration
the client reads (the server's host, its auth, an OAuth server's own client in `oauthClient`). The transport is
`client/mcp-transport.ts` (MCP 2026-07-28 first, the 2025 `initialize` era by its fallback, the era kept on the row;
JSON-RPC over Streamable HTTP through the pinned client, JSON or SSE, a deadline and a size cap; the mirrored headers
are `client/mcp-headers.ts`); OAuth discovery and registration are `client/mcp-oauth.ts` (RFC 9728, RFC 8414, RFC
7591 only where required and kept per issuer, RFC 9207's `iss`, every URL guarded, what was found kept on the row).
The app's client id is its own metadata document (`mcpClientMetadata`), the callback the foundation's (`callback.ts`
hands an MCP state to `completeMcpConnectAs`). Health is a session opening. **How often a list of tools is
fetched** is the organisation's setting (`mcp_tools_cache_minutes`, an hour at first), whatever a server's `ttlMs` says, for these
and the declared ones: `client/tool-lists.ts`. An answer never waits for a list it has: it uses the kept one at any age
and queues one `integrations.list-tools` job (`list-tools-job.ts`), claimed by `retryAt` beside the list. The hourly check
fetches the old ones too. A list is fetched over any connection only when the server marked it `public`, else only over
the connection that fetched it; an app's own code that calls a tool fetches an old list first (`withFreshMcpTools`). Who may do what is `Integration { integrationId: 'mcp' }`; the
organisation's policy (`integration_org_settings`) narrows it. **Its tools** (`client/mcp-tools.ts`) join the
declared integrations' through the same unit builder: each tool not `off` a `Tool` named by
`client/mcp-tool-shape.ts` (`<slug>_<tool>`, its schema checked; the admin's tool list says why one is refused),
`allow` running unasked and `ask` asking a person (`mcpEffectiveApproval` lays the policy over the choice), marked
`remoteMcp` so the app's own `/mcp` never serves it, and checked again against the policy and the tool's choice
before each call. A tool's choice starts as `mcpDefaultApproval` when its server first lists it over the organisation's
connection or for someone who may manage the servers, never from a member's own connection. The server's logo
is `client/mcp-logo.ts`, fetched when its tools are checked. An address is kept only once something answers it (on add and on an edit). An edit that moves the address or the kind of sign-in is another server to
credentials: its connections (credentials and personal choices with them), the admin's tool choices and what was found about the old server are deleted,
as `updateMcpServerAs` says. Disconnecting, removing or such an edit revokes an OAuth server's sign-in at the revocation endpoint
it advertised (`revoke.ts`).

**A declared MCP integration** (`defineIntegration({ kind: 'mcp' })`) is an ordinary integration whose MCP half is
`client/mcp-declared.ts`: the session over the connection's own client, the tool list cached on the installation
(`mcp_tools`), the health (a named tool the server dropped is a problem) and the model's tools, which `client/tools.ts`
wraps like any declared tool. **How a declared tool may be used** is `tool-rules.ts` (the admin's and the person's choices as they are now) for both
kinds: over an ordinary tool `native-tools.ts` lays them on what its code says, before it is offered and before each
call. `mcp-servers.ts` is the several servers, or `products`, one may have: which are on, what an account
permits and which accounts are allowed, asked by `client/acting.ts` at every call. **Code calling a tool itself** is `ctx.integrations.mcp(target)`
(`client/mcp-direct.ts`, loaded on first use by `client/context.ts`): either kind, no approval, the policy, switch,
who acts and the record checked at every call.

**Operations** (`health.ts`, `notices.ts`): every call, but a failure its caller said is not the connection's, adds to its day's counters
(`integration_daily_counters`); the hourly task (`unit.ts`, on the agents' `16 * * * *` tick) settles each
connection's state from them (`degraded` at half of five or more calls failing, `healthy` again under a tenth,
a refusal such as `needs_reconnect` never cleared by traffic), probes only connections with no traffic in the
hour, and sends the 14- and 3-day expiry reminders. Every move is an `integration.health_changed` activity
event naming the system actor, then `onStateChange`: `stateChangeNotifier` tells the roles that can manage
connections (an organisation's) or the owner (a person's), one in-app notice and one email each, once per
24 hours unless worse, in plain words (`plainWords`: what happened, what to do, never OAuth, token, scope,
webhook, endpoint, tenant or payload). `home.ts` is Home's "Integrations need attention" (nothing when all is
well), `admin.ts` the platform's counts by state (counts and ids only), `retention.ts` the nightly prune
(`INTEGRATIONS_RETENTION_DAYS`).

**Outbound webhooks** (`outbound-job.ts`, `outbound.ts`): the integration declares each (`outbound`, `on(event, title,
handler, { target })`); this unit derives one event subscriber per webhook, so it rides the kit's event delivery, and
an event enqueues one `integrations.outbound` job (ids only) per organisation connection where the flag, the declaring
unit, the installation and the key's switch are all on. The job makes or finds the delivery row (unique on connection,
key and event: a redelivered event sends once), claims it by moving `attempts`, runs the handler as `system:<unit>`
with the connection's client pinned to `hosts` or the admin's address, and leaves the row `sent`, retrying (the queue's
backoff) or `failed`. `INTEGRATIONS_OUTBOUND_MAX_FAILURES` failed deliveries in a row turn the key off and tell the
admins once. Admins switch, read the log and Replay through `outbound.ts`; there is no way to add one. The scaffold is `pnpm integration new`; the tests' helpers are
`@testkit/integrations`.

## Where a new thing goes

- **A provider:** not here. A `defineIntegration` in the unit that owns the work, listed under `integrations`
- **Something a connection or installation may do:** an `…As` service in `connections.ts` or
  `installations.ts`; it checks the flag, the id, loads the row by tenant, then asserts the ability on that
  row. Never a role name
- **A secret at rest:** `credentials.ts`, bound to its row. Never a column of plain text
- **A health check or a test of a connection:** `probe.ts`, which says whom it ran as
- **Something an admin does to a remote MCP server:** an `…As` service in `mcp.ts`, asking the ability of
  `mcpInstance`; a step of connecting to one, `mcp-connect.ts`; a message of the protocol, `client/mcp-transport.ts`.
  The policy an organisation starts with is `INTEGRATIONS_MCP_SERVERS_DEFAULT` (`createIntegrationsConfig`)
- **How a context reaches an integration:** `client/context.ts`, handed by the SDK's contexts, never built by a plugin
- **A way to call a vendor or to refresh a token:** `client/`, never an integration's own `fetch`. A host is
  allowed only by `hosts`; a message that carries a URL's query, a header or a vendor's body is a leak
- **Something that decides which host a credential reaches:** `placement.ts`, and written on the connection
- **A table:** `tables/`, re-exported from `schema.ts`, with `tenantIsolation`
- **A background job:** a cron on `unit.ts`, its body in its own module
- **Who may do what:** the role matrix's `Integration` and `IntegrationConnection` cells, which an app
  changes with `withCells` or `withAppRoles`

## Rules you must not break

Each has a test. Never loosen one to make a change pass.

- **An ability is asked of the row** (`assertCanOn`, an instance) and a list is built from the same rules
  (`rulesToSql`). A role name never appears in a service, so an app's matrix change reaches every door
- **A row the person may not read is a 404**, the same as a row that is not there; a row they may read but
  not change is a 403
- **A secret is sealed bound to its row** and never leaves a service: a connection on the wire carries its
  state, never a credential, and a member sees an organisation connection's state only
- **A value with no key id is version 0**: it opens without additional data and is re-sealed by the rotation.
  Never refuse one
- **A call goes only to a declared host**, over https on the default port, and the credential goes no
  further than that host: a redirect elsewhere carries none
- **No secret in an error, a log line, a span, a response or a tool result**; a refresh token is never
  handed out, even by `credentials()`
- **OAuth state is signed, bound to organisation, person and installation, and short**; the callback asks
  the ability again; the PKCE verifier travels sealed
- **Everything an MCP server's discovery names goes through the URL guard**: its resource metadata only on
  its own host, the authorization server and its endpoints https on public hosts, and the token requests
  pinned to the endpoint found; a change to a tool's choice writes `integration.mcp_exposure_changed`
- **A person's own connection takes a credential only from that person**: a reconnect by anyone else is a 404, and
  an installation's new address holds it for reconnect with its credentials deleted
- **A person's token is never borrowed silently**: no requester means the organisation's connection;
  `actAs` needs that person's own consent
- **Who a call ran as is always recorded**: on its span and on the existing `tool.called` row, never a second row
- **A remote MCP server's tool is the organisation's call**: offered only while the policy is on and its choice is
  not `off`; `ask`, and every tool under "every tool asks first", asks a person each call; a write runs unasked only
  when an admin set it to `allow`; its result is marked as data and capped; it never reaches the app's own `/mcp`
- **A logo never makes the browser call the vendor**: the server fetches it through the URL guard, pinned to one
  host, an image of at most 64 KB checked by its bytes (an SVG only when `plainSvg` finds nothing that could load
  or run), and keeps it as a `data:` URL, shown only through `<img>`
- **A hand-over of a refresh is a claim row**, never a `Map`: one caller wins, a dead holder is outlasted
- **A person leaving ends their connections** in the same transaction (`onMembershipEnded`)
- **The installation's policy narrows the matrix and never grants a power**

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-integrations/tests` (in an app: `pnpm test --kit kit-integrations`)
- `pnpm --filter @rocketflare/kit-integrations typecheck`
