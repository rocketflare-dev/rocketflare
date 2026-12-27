---
paths:
  - packages/kit-integrations/src/**
  - "**/integrations/**"
  - apps/web/tests/**/*integration*
---
# Integrations: a vendor an organisation connects

`pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--title <name>] [--host <api host>]`
writes the declaration, its permission and its test into a domain or a plugin's package, and prints what is left to do.
For a vendor that needs a domain of its own add `--new-domain`. `pnpm cli integrations connect <id>` connects an API-key integration
(`--enable` turns it on first; the key on stdin or `--key-file`, never an argument); `integrations settings <id> [name=value]` shows or changes its settings. What the kit holds and its gaps: `docs/CONCEPTS.md` §17.

## Five rules

1. **Code that uses somebody's credential with an outside service is an integration**, a search provider's API key
   included. Its tools are declared there and nowhere else, or no admin can turn them off
2. **Roles decide who, the integration decides how.** A tool asks for the permission of the page that shows the same data
   (`ctx.can?.('read', SUBJECT)` where the tools are built), or an agent tells a person what the page hides. Never a
   "who can use it" setting
3. **Every tool is on Always allow, Needs approval or Off**, an admin's choice and then a person's for their own account.
   Never lock one, nor build a switch of your own
4. **The organisation's account is not lent.** With `ownership: 'both'` an agent uses only the person's own, or asks them to
   connect it; the app's own code may use the organisation's
5. **One vendor is two integrations when the organisation's connection is another kind of access** (an administrator's
   consent to read everybody's directory), not merely another owner

`pnpm plugin check` holds a plugin to what it can see of these. A changing tool that must start on Always allow, or a sealed
key the app itself gives out, is recorded with its reason in `shapeExceptions` in `plugin.json`: the message has the form.

## Declaring

- **Declare with `defineIntegration`** (`@rocketflare/kit-sdk/integrations`): id, `hosts`, auth, `ownership`
  (`org`, `user` or `both`), a `health(client)`, tools. Never your own table, route, token column or crypto:
  the kit holds the installation, the connection and the sealed credential, and a second copy has no
  rotation, no audit and no health
- **`hosts` is every host the vendor is called on**, bare names, https. A host you forget is refused at
  run time; a wildcard or a host you do not need lets a model-chosen URL reach it
- **A secret is only a name in the declaration** (`operatorApp: { clientIdKey, clientSecretKey }`), the value
  in `.dev.vars` and `pnpm provision`, never in a toml, a default or a test
- **A sandbox and a production on different hosts are `environments`**, never one `hosts` list with both: each has
  its `baseUrl`, `hosts` and sign-in, a config key picks the one new connections are made in, and a connection keeps
  its own for good. Read `client.baseUrl` (or fetch a path) and `client.environment`, never the config
- **An admin's choice goes in `settings` with a `settingsForm`**, read with `client.settings()`. One key for a
  provider the admin picks is `apiKeyAuth({ follows: { setting, values } })`, each value with its own hosts and
  header: a changed choice deletes the keys. Never pick a host from a setting in your own code
- **A migration that moves connections in fills `environment` and `key_setting`** on `integration_connections` where the
  integration declares them; left null, the connection calls nowhere and asks to be reconnected. Copy a value `sealSecret`
  made without its `v1.<key id>.` label: with it the value is bound to the row it came from, and does not open in its new one
- **Disconnect and remove revoke at the vendor, best effort**: declare `revocationUrl` in `oauth2Auth` (RFC 7009,
  on `hosts`) or `revoke(ctx)` on the integration; a failure is noted on the connection, never blocks. A vendor that
  wants the app's id and secret for it takes `ctx.app` (null for a key) and sends with `ctx.fetch`; never log either
- A vendor conversation the kit cannot do (m365's consent proof) is `completeConsent`, which hands back what
  it proved; it never stores a token itself. When the redirect is only a claim, answer
  `{ continue: { url, state } }` (one extra signed step to a declared host, then the hook is called again with
  `continuation` and the same `nonce`). Prove the vendor's signature, the tenant, the `nonce` and the admin
  role before returning; throw to refuse, and nothing is bound
- **Register `<APP_URL>/api/integrations/callback` with every vendor app** (the redirect URI, one per
  environment): every OAuth and consent flow returns there, an operator's app and an organisation's own alike
- `onConnected(ctx, connection)` runs deferred after a connect or reconnect, as the connecting person; keep it
  to starting the first sync with `ctx.enqueue(job)` (bound to the organisation, stamped with that person,
  ids only). An app-only connection (`client_credentials`, `admin_consent`) mints its own token from the
  installation: a plugin never writes `integration_credentials`, a migration included. A plugin's table keyed to a connection imports
  `integrationConnections` from `@rocketflare/kit-sdk/schema-symbols`
- A member whose membership ends (removed, left, synced away, a support row) has their own connections
  revoked at the vendor first (`beforeMembershipEnded`, run before the operation's transaction, never inside
  one), then deleted; organisation connections they made are flagged `needs_reconnect`

## Calling

- **Reach a vendor only through `ctx.integrations.client({ integration })`** (tool, agent, event, job, cron,
  email and public contexts; a job passes `tenantId`). `client.fetch` pins `hosts`, attaches the credential,
  drops it on a redirect to another host, refreshes once on a 401, waits out a 429, and records who it ran
  as. A bare `fetch` skips all of that and leaks the credential to whatever host the URL names
- **Never store a token or read the vault.** No column, no jsonb, no log line, no tool result, no response.
  A connection on the wire carries its state, never a credential
- **A vendor SDK takes `client.sdk(factory)`**: hand it the `fetch` hook (host pinning, retries, spans), and
  the `accessToken()` hook only when the SDK cannot take a fetch. `client.credentials()` is the escape hatch
  and **host pinning is then yours**: a token sent to a host you did not check is a leak the kit cannot see
- **An SDK must run on workerd and load with `import()` inside the handler**, never at the top of a file: a
  Node-only SDK stops the Worker at deploy, and a heavy one slows every cold start. Prove it with `pnpm dev`,
  not only the tests. When it does not run, use its types with `client.fetch`
- **Plugin state** (a cursor, a mirror) lives in the unit's own table with a composite foreign key
  `(tenant_id, connection_id)` to the connection, `onDelete: 'cascade'`. Never a jsonb on the connection, and
  never a cascade left out: removing a connection would strand the rows

## Receiving webhooks

- **Declare `webhooks: defineWebhooks(events, {...})` and `events` (zod contracts); never a route of your own.**
  The kit's routes rate-limit, cap the body, answer the `handshake`, verify, deduplicate, store, answer 202 and
  enqueue. A vendor-fixed path is a public `outsideMounts` entry over `integrationWebhookRouter({ mode, id })`,
  with its reason
- **Pick the mode by who registers the URL.** `endpoint`: the vendor is told a URL per connection (an
  organisation's own account, a vendor that takes a subscription call): the kit makes the endpoint and its secret
  when the connection connects. `app`: one URL for the whole integration, registered once by the operator in the
  vendor's app console, signed with an operator secret (`appSecretKey`, a name set by `pnpm provision`, never a
  toml value); `resolveInstallation` names the vendor account and the kit finds the organisation by it
- **A declaration needs**: `mode`, `toEvents`, and `events`; a provider `verify` (default is Standard
  Webhooks) needs `deliveryId`; `handshake` for a vendor's URL check; `subscribe` with `unsubscribe` (and
  `renew`) when the vendor expires subscriptions. `defineIntegration` refuses a bad slot at start-up. A provider
  `verify` compares in constant time and refuses a stale timestamp; it never logs the body or the signature
- **`toEvents(payload, ctx)` only maps, and an event carries ids, not personal data**: a record id, a change
  kind. A handler fetches the rest with `ctx.client` (it acts as the integration's unit, never a person) under
  the receiving agent's own permissions. Events are validated against their contracts before any is emitted
  (a refusal marks the delivery `failed`) and emitted as `<integration id>.<name>` with `inboxId`,
  `connectionId` and `integrationId` added, so a run's `trigger_event_id` leads back to the delivery. Never log
  or throw the payload: a failure's reason on the row is a fixed sentence
- **Known gap: `eventTrigger` and `eventBinding` type `event` from the installed units' own events, not an
  integration's**: a trigger on `<integration id>.<name>` needs a cast to `EventName`, and the compiler does not check the name
- **An endpoint is made when a connection connects; never make one, a secret or a URL yourself.** With
  `subscribe` the kit calls it after the connection exists with `ctx.client`, the endpoint's `url` and `secret`,
  and keeps the `subscriptionId` and `expiresAt` you answer; the hourly task calls `renew` ahead of expiry (also
  with a rotation's new `secret`), `unsubscribe` runs best effort before the credential goes. A failure never
  undoes the connection: it is `degraded` with words, and Test retries. Never log or throw what the vendor said.
  Without `subscribe`, an admin's Rotate shows the new secret once, to paste into the vendor's console
- Replay (admin only) emits **new** events, so the agents run again; a vendor's resend or a queue retry never
  emits twice
- **Local**: `pnpm cli integrations endpoints` and the `pnpm dev` banner name the addresses; a vendor reaches
  them only through the tunnel (`pnpm dev:tunnel`, `SETUP.md` 1.10, read its warning first)
- Test with `deliverWebhook` (`@testkit/integrations`; an endpoint or an app address, signed or not) and
  `runQueuedJobs(env, db, 'integrations.inbox')` to follow a delivery to its events. A bad signature, a stale
  timestamp and an unknown id or account are the same 404. The per-app fixture
  (`@rocketflare/kit-testkit/fixtures/per-app-vendor`) is the pattern for `app` mode

## Sending webhooks

- **Declare `outbound: { key: on(event, title, handler, { target }) }`; never a route, a subscriber or a job of
  your own.** The developer declares each webhook and an admin only turns it on or off, reads the log and Replays
  one; there is no way for an admin to add one or name an address. It is off until an admin turns it on
- **Send only through `ctx.client.fetch`.** It is pinned to `hosts` (the default) or, for `target: 'admin'`, to the
  address an admin entered and nothing else; a handler never builds a URL from the event. Throw, or let a refusal
  stand, to fail a try: a 5xx, a 429 and a timeout are retried by the queue, a 4xx fails the delivery at once
- **A handler for an event about a restrictable row runs as the system actor and must send no more than the
  connected party may see.** It acts as `system:<unit>`, never a person, so the row's own access checks do not
  narrow it: choose the fields in the handler, ids and the few facts the target needs, never the row. Review it
  like a tool that reads the row for a stranger
- **The admin's address is a whole URL, path and query kept** (https, a public host; no port, user name or
  fragment). For `target: 'admin'` post to `ctx.client.baseUrl` exactly as entered, or `client.fetch('/path')` to
  append a path to the entered one (its query is not carried). Never log it, put it in an error you throw or
  send it anywhere: a path or query may hold the target's token. Only whoever manages the integration sees more
  than its host
- **Sign with `await standardWebhooks.sign(secret, ctx.deliveryId, new Date(), body)`** (async: a Promise of the
  `webhook-*` headers) for a target that expects Standard Webhooks, over the exact string you send. Prove a
  handler with `fixtures/outbound-vendor` as the model: emit, `deliverEvents`, `runQueuedJobs(env, db,
  'integrations.outbound')`, then verify the request with `verifyStandardWebhook`
- **The handler is idempotent on `ctx.deliveryId`**, the same on every retry and every Replay: send it as the
  message id so the target can drop a repeat. An integration of people's own accounts (`ownership: 'user'`)
  sends nothing: an outbound send is the organisation's
- The log keeps a digest of what went out, never the body, and a reason in fixed words: never put a body, a URL
  with a secret or the vendor's message in an error you throw. `INTEGRATIONS_OUTBOUND_MAX_FAILURES` deliveries
  failing in a row turn the key off and tell the admins once

## Who acts

The context decides, never an argument. Never pass a user id to pick a credential.

- **A run with a requester** uses that person's own connection; the organisation's is the fallback only for
  `both`, and for a model's tool call only while an admin shares it (`policy.shareOrganisationAccount`, off on a new
  installation). With no account to use, every tool of the integration asks them to connect, before any approval or
  card (`client/connect-first.ts`); what judges a tool still reads the real one (`realTool`). The same
  holds for a declared MCP integration and an AI tool connection. `ctx.integrations.client` and `.mcp`, reviewed code,
  still fall back for `both`: never hand a model what they return from an account its person could not open
- **No requester** (an event, a cron, a job) uses the organisation's connection only. Borrowing a person's
  token silently is a leak of their access
- **`actAs` on `eventTrigger` or `eventBinding` needs that person's recorded consent** for the agent. The run
  stays a system run with no access of its own
- **A tool call names its integration**, and the existing `tool.called` row carries who it ran as. Never write
  a second audit row, and never a tool outside the unit's `tools` list that calls the vendor unrecorded

## Tools

- Tools come from the declaration and are named `<id>_<tool>`. A write is `sideEffects` and needs approval; an
  integration's tools reach chat, agent runs and MCP alike, under the other rules in `tools.md`. In chat the
  person approves a write on a card, and it runs as them on one `tool.called` row naming the approval;
  the assistant then goes on from the outcome by itself (`…/approvals/:approvalId/continue`, once)
- **What your code says of approval is only where a tool starts.** A tool on Needs approval leaves the app's `/mcp`. Give each a
  readable `mcp.title`, and keep the builder free of vendor calls: Settings builds the tools to list them, before anybody has
  connected. Never leave a tool out for want of an account: called with none, it shows Connect
- **Several products behind one sign-in: `products: { mail: { title, scopes, permissions, tools, startsOn } }`** instead of
  `tools`, as `servers` below is for MCP. Tools are `<id>_<product>_<tool>`. A scope the vendor never returns (Microsoft's
  `offline_access`) goes on `oauth2Auth`, or every account reads as lacking that product
- **A call whose failure says nothing about the sign-in** (one product's search, where the rest works) passes
  `countsForHealth: false` to `client.fetch`; never the one `health` makes
- A tool whose risk its name does not show (it reads what strangers write, it sends) carries `alwaysAllowWarning`: one plain
  sentence, shown wherever Always allow is chosen. An app's own card shows `ownChoice.warning`
- A model's URL or path is joined to the integration's own base, never used whole

## MCP servers: three kinds of use

All three sit under the organisation's MCP policy (`off` refuses everything) and an on/off switch, and write one
`tool.called` row per call saying whom it ran as. Pick by who decides that a tool runs:

- **Code decides: `ctx.integrations.mcp(target).callTool(name, args)`**, `target` a declared MCP integration's id
  or an admin-added server's slug (a job passes `{ tenantId }`). No approval, and the admin's per-tool choices on an
  added server do not apply: they govern what the MODEL is offered, never reviewed code. Who acts, the switch and the
  tool being listed still do. The result is the server's word: hand it to a model only as untrusted data
- **The app ships the vendor: `defineIntegration({ kind: 'mcp', url, auth, ownership, tools: [{ name, approval }] })`**
  (`baseUrl` + `path` for a per-organisation address). An ordinary integration (card, switch, connections, health);
  its named tools reach the model as `<id>_<tool>`, egress accepted, `readsContent`. Leave `approval` out unless you
  mean it: absent, only a tool the server marks read-only runs without asking. `'never'` is a reviewed choice per
  tool, and the card's Technical details lists it. A server that asks the person itself before most changes, but not all:
  `approval: 'never', approvalInRuns: 'ask'`, so chat shows its question alone and an agent run never changes anything unseen,
  until an admin chooses Always allow for the tool. `reads: true` on a tool that only reads lets Settings say so before anyone has connected; calls go by the server's word. A named tool the server drops is a health problem; never a `tools()` or
  `health` of your own. A server that takes OAuth declares `oauth2Auth({ discover: true, scopes: [], pkce: true, flows: ['auth_code'] })`:
  no endpoint, no app of your own, the app's metadata document is its client id
- **A vendor with one server per product: `servers: { calendar: { title, url, scopes, permissions, tools, startsOn } }`**
  instead of `url` and `tools`, never one integration each: a person signs in once, an admin turns each product on
  (`policy.servers`), and the sign-in asks only for what is on. Put a product's scopes on it, not on `oauth2Auth`, or an
  account that lacks them is never told. Tools are `<id>_<server>_<tool>`, code uses `mcp('<id>/<server>')`
- **`account({ idToken })`** names the account and lets an admin limit which domains connect (`policy.allowedDomains`).
  Take `domain` from the vendor's own claim, never from an email address
- **The organisation adds it: an AI tool connection** (`docs/CONCEPTS.md` §17). Never wrap one in a declared
  integration, and never set `remoteMcp` on a tool of your own. They reach chat and runs, never `/mcp`. Each tool
  has ONE choice, `allow`, `ask` or `off` (`mcpDefaultApproval` starts it, an admin changes it), and the
  organisation's setting is laid over it with `mcpEffectiveApproval`: ask that, never re-derive it; a person may choose for their own connection's tools (`mcp-personal.ts`), except one the admin turned off, and that is the third argument
- **A remote server's logo is fetched by the server**, through `client/mcp-logo.ts` (guarded, pinned, a small
  image; an SVG refused, never repaired, unless `plainSvg` passes it), and shown as the stored `data:` URL through
  `<img>` only: never an `<img>` pointing at the vendor, never inline SVG

## Screens and words

- **An organisation's connection is made in Settings → Integrations, a person's own under My connections.** Say the right one in
  a hint or an error, and add no settings tab that connects: options go in `settingsForm`. A tab links still lead to stays with
  `content: null`, and its address opens the integration's page
- **The overview is plain**: one card, one status, one button. "Connected", "Needs attention", "Reconnect
  needed", "Turned off"; "Connect", "Reconnect", "Test connection". Never OAuth, token, scope, webhook,
  endpoint, tenant or payload in the main view; ids, permissions and the vendor's error sit in the card's
  last section, "Technical details"
- **A remote MCP server is an "AI tool connection"** on screen, never "server", "MCP" or "slug" outside Technical details;
  its words are `@rocketflare/kit-ui/display/mcp`
- **A declared `baseUrl` is a field on the integration's card**, labelled by the integration; until it is saved the
  card says "Enter the address first" and offers no Connect
- **Every problem says what happened and what to do**, with the button that fixes it. An app rewords a
  vendor's sign-in error with `errorWords`, never by editing the kit's words
- A credential is write-only in every form. Show "Saved", never the value
- Who sees a screen, and who is offered an integration's tools, is the ability on the row (`Integration`,
  `IntegrationConnection`) plus the flag, never a role name. Change it with `withCells` or `withAppRoles` (`.claude/skills/rf-how-do-i/roles.md`)

## Testing

- Import `@testkit/integrations`: `fakeVendor` (it refuses a host off the list and records who each call ran
  as), `connectAs` (connects without a sign-in), `deliverWebhook`, `tenantIsolationCases`, `overMcpCases`. Copy the scaffold's
  test; it passes as written
- Prove another organisation cannot read the connection, and that a member cannot use another member's. Row-level security
  hides a missing tenant filter: run the query on a handle it does not narrow, or the test passes without the filter
- Never call the real vendor in a test, and never put a real key in one
