---
paths:
  - packages/kit-integrations/src/**
  - "**/integrations/**"
  - apps/web/tests/**/*integration*
---
# Integrations: a vendor an organisation connects

`pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--title <name>] [--host <api host>]`
writes the declaration, its test and, for OAuth, the operator's secret names. For a vendor that needs a domain
of its own add `--new-domain`, which also writes the domain and its line in `apps/web/src/app.ts` and
`packages/shared/src/app.ts`. Otherwise list the result under the unit's `integrations` slot, and for OAuth spread
its config into the unit's shared `config`. `pnpm cli integrations connect <id>` connects an API-key integration
(`--enable` turns it on first; the key on stdin or `--key-file`, never an argument). What the kit holds and its gaps: `docs/CONCEPTS.md` §17.

## Declaring

- **Declare with `defineIntegration`** (`@rocketflare/kit-sdk/integrations`): id, `hosts`, auth, `ownership`
  (`org`, `user` or `both`), a `health(client)`, tools. Never your own table, route, token column or crypto:
  the kit holds the installation, the connection and the sealed credential, and a second copy has no
  rotation, no audit and no health
- **`hosts` is every host the vendor is called on**, bare names, https. A host you forget is refused at
  run time; a wildcard or a host you do not need lets a model-chosen URL reach it
- **A secret is only a name in the declaration** (`operatorApp: { clientIdKey, clientSecretKey }`), the value
  in `.dev.vars` and `pnpm provision`, never in a toml, a default or a test
- **Disconnect and remove revoke at the vendor, best effort**: declare `revocationUrl` in `oauth2Auth` (RFC 7009,
  on `hosts`) or `revoke(ctx)` on the integration; a failure is noted on the connection, never blocks
- A vendor conversation the kit cannot do (m365's consent proof) is `completeConsent`, which hands back what
  it proved; it never stores a token itself. When the redirect is only a claim, answer
  `{ continue: { url, state } }`: the kit signs the next step's state (same organisation, person and
  installation, 5 minutes, single use, one extra step), sends the browser to `url` on a declared host, and
  calls the hook again with `continuation` and the same `nonce`. Prove the vendor's own signature, the
  tenant, the `nonce` and the admin role before returning; throw to refuse, and nothing is bound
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
- The card's Details shows "Updates from <Vendor>" (recent updates, Replay, the address with Copy, Rotate
  secret); its main lines say none of webhook, endpoint, payload, HMAC or subscription
- **Local**: `pnpm cli integrations endpoints` and the `pnpm dev` banner name the addresses; a vendor reaches
  them only through the tunnel (`pnpm dev:tunnel`, `SETUP.md` 1.10, read its warning first)
- Test with `deliverWebhook` (`@testkit/integrations`; an endpoint or an app address, signed or not) and
  `runQueuedJobs(env, db, 'integrations.inbox')` to follow a delivery to its events. A bad signature, a stale
  timestamp and an unknown id or account are the same 404. The per-app fixture
  (`@rocketflare/kit-testkit/fixtures/per-app-vendor`) is the pattern for `app` mode

## Who acts

The context decides, never an argument. Never pass a user id to pick a credential.

- **A run with a requester** uses that person's own connection; the organisation's is the fallback only for
  `both`. For `user` alone a missing connection answers `not_connected`, which chat shows as Connect
- **No requester** (an event, a cron, a job) uses the organisation's connection only. Borrowing a person's
  token silently is a leak of their access
- **`actAs` on `eventTrigger` or `eventBinding` needs that person's recorded consent** for the agent. The run
  stays a system run with no access of its own
- **A tool call names its integration**, and the existing `tool.called` row carries who it ran as. Never write
  a second audit row, and never a tool outside the unit's `tools` list that calls the vendor unrecorded
- **A handler for an event about a restricted row runs as the system actor**: send no more than the
  connected party may see

## Tools

- Tools come from the declaration and are named `<id>_<tool>`. A write is `sideEffects` and needs approval; an
  integration's tools reach chat, agent runs and MCP alike, under the other rules in `tools.md`
- A model's URL or path is joined to the integration's own base, never used whole
- A remote MCP server's tools are the organisation's, added at run time (`docs/CONCEPTS.md` §17): never wrap
  one in a declared integration, and never set `remoteMcp` on a tool of your own

## Screens and words

- **The overview is plain**: one card, one status, one button. "Connected", "Needs attention", "Reconnect
  needed", "Turned off"; "Connect", "Reconnect", "Test connection". Never OAuth, token, scope, webhook,
  endpoint, tenant or payload in the main view; ids, permissions and the vendor's error sit behind "Details"
- **A remote MCP server is an "AI tool connection"** on screen, never "server", "MCP" or "slug" outside Details; its
  words are `@rocketflare/kit-ui/display/mcp`, who sees it the `update`, `create` and `delete` cells of `Integration`
- **A declared `baseUrl` is a field on the integration's card**, labelled by the integration; until it is saved the
  card says "Enter the address first" and offers no Connect
- **Every problem says what happened and what to do**, with the button that fixes it. An app rewords a
  vendor's sign-in error with `errorWords`, never by editing the kit's words
- A credential is write-only in every form. Show "Saved", never the value
- Who sees a screen is the ability on the row (`Integration`, `IntegrationConnection`) plus the flag, never a
  role name. Change it with `withCells` or `withAppRoles` (`.claude/skills/rf-how-do-i/roles.md`)

## Testing

- Import `@testkit/integrations`: `fakeVendor` (it refuses a host off the list and records who each call ran
  as), `connectAs` (connects without a sign-in), `deliverWebhook`, `tenantIsolationCases`, `overMcpCases`. Copy the scaffold's
  test; it passes as written
- Prove another organisation cannot read the connection, and that a member cannot use another member's
- Never call the real vendor in a test, and never put a real key in one
