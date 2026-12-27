# `@rocketflare/kit-testkit/integrations`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`@testkit/integrations`.

**Functions:** [`connectAs`](#connectas) · [`deliverWebhook`](#deliverwebhook) · [`fakeVendor`](#fakevendor) · [`overMcpCases`](#overmcpcases) · [`tenantIsolationCases`](#tenantisolationcases)

**Constants:** [`integrationTestEnv`](#integrationtestenv)

**Interfaces:** [`ConnectedAs`](#connectedas) · [`ConnectOptions`](#connectoptions) · [`DeliverWebhookOptions`](#deliverwebhookoptions) · [`FakeVendor`](#fakevendor-1) · [`IsolationSetup`](#isolationsetup) · [`McpCasesSetup`](#mcpcasessetup) · [`VendorCall`](#vendorcall)

**Types:** [`VendorRoutes`](#vendorroutes) · [`WebhookDestination`](#webhookdestination)

## connectAs

function.

Connect `integration` for `tenant`, as `user`, with `creds` (a name → value map, each sealed to its row as the vault does), skipping the consent a person would give.

```ts
async function connectAs( db: KitDatabase, tenant: Tenant, user: Person, integration: IntegrationDefinition, creds: Credentials, options: ConnectOptions = {} ): Promise<ConnectedAs>
```

## ConnectedAs

interface.

```ts
interface ConnectedAs
```

- `readonly connection: typeof integrationConnections.$inferSelect`
- `client(acting?: { ranAs?: string; userId?: string | null }): IntegrationClient` — The REAL client for this connection, acting as `person` (default) or `system:<unit>`.

## ConnectOptions

interface.

```ts
interface ConnectOptions
```

- `readonly owner?: 'org' | 'user'` — `user` (the person's own account, default) or `org` (the organisation's).
- `readonly shared?: boolean` — Share the organisation's account, for an integration that takes either kind.
- `readonly units?: readonly IntegrationUnit[]` — The units the integration is declared in; default.
- `readonly label?: string`
- `readonly vendor?: Pick<FakeVendor, 'fetchAs'>` — The vendor the real client calls; default the global `fetch`.
- `readonly baseUrl?: string` — The installation's address, for an integration that declares `baseUrl`.
- `readonly settings?: Readonly<Record<string, unknown>>` — The installation's settings; a key that follows one is taken as given for the value here.
- `readonly environment?: string` — The environment it is connected in, for an integration that declares `environments`.

## deliverWebhook

function.

POST `payload` to the receiving webhook route through the whole app, as the vendor would.

```ts
async function deliverWebhook( destination: WebhookDestination, payload: unknown, options: DeliverWebhookOptions = {} ): Promise<Response>
```

## DeliverWebhookOptions

interface.

```ts
interface DeliverWebhookOptions
```

- `readonly sign?: | boolean | (( rawBody: string ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>)` — How it is signed.
- `readonly secret?: string` — The `whsec_` secret Standard Webhooks signs with.
- `readonly timestamp?: Date` — When it was signed (`webhook-timestamp`); default now.
- `readonly deliveryId?: string` — `webhook-id`, the same on a retry; default a fresh id.
- `readonly rawBody?: string` — The raw body sent in place of `JSON.stringify(payload)` (an oversized or a non-JSON one).
- `readonly headers?: Readonly<Record<string, string>>` — More headers (a client IP for the rate limit: `cf-connecting-ip`).
- `readonly query?: Readonly<Record<string, string>>` — The query string, for a handshake that carries its token there (`?validationToken=`).
- `readonly env?: import('@rocketflare/kit-platform-cloudflare/testing/internal/bindings').TestEnv` — The bindings; default a fresh test env.

## fakeVendor

function.

```ts
function fakeVendor(options: { hosts: readonly string[] routes?: VendorRoutes }): FakeVendor
```

## FakeVendor

interface.

```ts
interface FakeVendor
```

- `readonly fetch: typeof fetch` — The vendor's `fetch`, for a call whose party you do not care about.
- `fetchAs(ranAs: string): typeof fetch` — The `fetch` a client acting as `ranAs` uses; every call it makes is recorded with `ranAs`.
- `readonly calls: readonly VendorCall[]`
- `callsAs(ranAs: string): readonly VendorCall[]`
- `client( ranAs?: string, options?: { credentials?: Record<string, string> baseUrl?: string environment?: string settings?: Record<string, unknown> } ): IntegrationClient` — A database-free client over this vendor, for a tool's or a `health` function's own test.
- `install(): void` — Make this the global `fetch` until the test ends (a code path that builds its own client).
- `reset(): void`

## integrationTestEnv

const.

Bindings of a deployment that ships integrations and MCP, holding the key `connectAs` sealed with.

```ts
const integrationTestEnv = async () => …
```

## IsolationSetup

interface.

```ts
interface IsolationSetup
```

- `readonly db: KitDatabase`
- `readonly integration: IntegrationDefinition`
  - `readonly id: string` — Lower case, `-` or `_` inside; the namespace of the integration's tools and events.
  - `readonly title: string`
  - `readonly description: string` — One plain sentence.
  - `readonly icon?: string` — An image URL; absent, the screens' fallback mark.
  - `readonly permissions?: readonly string[]` — What a connection may do, as plain sentences ("Can read calendars").
  - `readonly hosts: readonly string[]` — The allow-list.
  - `readonly baseUrl?: { readonly by: 'admin'; readonly label: string; readonly help?: string }` — The vendor's address differs per organisation (a self-hosted server, a regional site).
  - `readonly auth: readonly IntegrationAuth[]` — One or more ways to connect.
  - `readonly ownership: IntegrationOwnership` — Who may own a connection.
  - `readonly many?: boolean` — Several connections per owner (two workspaces), or one.
  - `readonly environments?: IntegrationEnvironments` — The vendor's named environments (a sandbox and production on different hosts).
  - `readonly settings?: Settings` — Validates an installation's `settings` on write.
  - `readonly settingsForm?: readonly IntegrationSettingField[]` — The settings an admin sees on the integration's page, in this order, each a key of `settings`.
  - `readonly identify?: (client: IntegrationClient) => Promise<IntegrationIdentity>` — Names the account a connection was just made for (its label, the vendor's id for it), called with the new connection's client.
  - `readonly account?: (input: { readonly idToken: string }) => IntegrationAccount | Promise<IntegrationAccount>` — Names the account from the `id_token` the vendor's token endpoint sent with a code sign-in (ask for `openid`), before anything is stored; the token itself is never kept.
  - `readonly completeConsent?: ( input: IntegrationConsentInput ) => Promise<IntegrationConsent | IntegrationConsentContinue>` — The vendor conversation after an `admin_consent` redirect, which the kit cannot know (m365's `admin_consent=True` plus an `id_token` that proves the tenant).
  - `readonly revoke?: (ctx: IntegrationRevokeContext) => Promise<void>` — A vendor-specific revocation, for a vendor with no RFC 7009 endpoint (or one that needs more).
  - `readonly onConnected?: ( ctx: IntegrationConnectedContext, connection: IntegrationConnection ) => Promise<void>` — Called once after a connection becomes active.
  - `readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>` — Runs when a connection is made, from Test, and at most hourly.
  - `readonly events?: IntegrationEvents` — Zod contracts of the events the integration emits (`<id>.<name>`).
  - `readonly webhooks?: IntegrationWebhooks` — Inbound webhooks.
  - `readonly outbound?: Readonly<Record<string, IntegrationOutboundWebhook>>` — Outbound webhooks, by key.
  - `readonly tools?: IntegrationToolBuilder` — Ordinary tools, built per request; their names get the integration id as a namespace.
  - `readonly products?: Readonly<Record<string, IntegrationProduct>>` — In place of `tools`, for a vendor whose products an admin turns on one by one (Calendar, Mail) under one sign-in, by a short key (`calendar`).
  - `readonly kind?: 'mcp'` — Set by `defineIntegration({ kind: 'mcp', ... })`, never by hand.
  - `readonly mcp?: McpIntegrationSpec`
- `readonly a: { tenant: Tenant; user: Person }` — Two organisations, each with a person.
- `readonly b: { tenant: Tenant; user: Person }`
- `readonly creds: Credentials` — Credentials to connect with, e.g. `{ access: 'token-a' }`.

## McpCasesSetup

interface.

```ts
interface McpCasesSetup
```

- `readonly db: KitDatabase`
- `readonly integration: IntegrationDefinition`
  - `readonly id: string` — Lower case, `-` or `_` inside; the namespace of the integration's tools and events.
  - `readonly title: string`
  - `readonly description: string` — One plain sentence.
  - `readonly icon?: string` — An image URL; absent, the screens' fallback mark.
  - `readonly permissions?: readonly string[]` — What a connection may do, as plain sentences ("Can read calendars").
  - `readonly hosts: readonly string[]` — The allow-list.
  - `readonly baseUrl?: { readonly by: 'admin'; readonly label: string; readonly help?: string }` — The vendor's address differs per organisation (a self-hosted server, a regional site).
  - `readonly auth: readonly IntegrationAuth[]` — One or more ways to connect.
  - `readonly ownership: IntegrationOwnership` — Who may own a connection.
  - `readonly many?: boolean` — Several connections per owner (two workspaces), or one.
  - `readonly environments?: IntegrationEnvironments` — The vendor's named environments (a sandbox and production on different hosts).
  - `readonly settings?: Settings` — Validates an installation's `settings` on write.
  - `readonly settingsForm?: readonly IntegrationSettingField[]` — The settings an admin sees on the integration's page, in this order, each a key of `settings`.
  - `readonly identify?: (client: IntegrationClient) => Promise<IntegrationIdentity>` — Names the account a connection was just made for (its label, the vendor's id for it), called with the new connection's client.
  - `readonly account?: (input: { readonly idToken: string }) => IntegrationAccount | Promise<IntegrationAccount>` — Names the account from the `id_token` the vendor's token endpoint sent with a code sign-in (ask for `openid`), before anything is stored; the token itself is never kept.
  - `readonly completeConsent?: ( input: IntegrationConsentInput ) => Promise<IntegrationConsent | IntegrationConsentContinue>` — The vendor conversation after an `admin_consent` redirect, which the kit cannot know (m365's `admin_consent=True` plus an `id_token` that proves the tenant).
  - `readonly revoke?: (ctx: IntegrationRevokeContext) => Promise<void>` — A vendor-specific revocation, for a vendor with no RFC 7009 endpoint (or one that needs more).
  - `readonly onConnected?: ( ctx: IntegrationConnectedContext, connection: IntegrationConnection ) => Promise<void>` — Called once after a connection becomes active.
  - `readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>` — Runs when a connection is made, from Test, and at most hourly.
  - `readonly events?: IntegrationEvents` — Zod contracts of the events the integration emits (`<id>.<name>`).
  - `readonly webhooks?: IntegrationWebhooks` — Inbound webhooks.
  - `readonly outbound?: Readonly<Record<string, IntegrationOutboundWebhook>>` — Outbound webhooks, by key.
  - `readonly tools?: IntegrationToolBuilder` — Ordinary tools, built per request; their names get the integration id as a namespace.
  - `readonly products?: Readonly<Record<string, IntegrationProduct>>` — In place of `tools`, for a vendor whose products an admin turns on one by one (Calendar, Mail) under one sign-in, by a short key (`calendar`).
  - `readonly kind?: 'mcp'` — Set by `defineIntegration({ kind: 'mcp', ... })`, never by hand.
  - `readonly mcp?: McpIntegrationSpec`
- `readonly tenant: Tenant`
- `readonly user: Person`
- `readonly other: Person` — A person of the same organisation who has NOT connected.
- `readonly vendor: FakeVendor`
- `readonly creds: Credentials`
- `readonly readTool: string` — The read tool's name as the integration declares it, and the write tool's.
- `readonly writeTool: string`

## overMcpCases

function.

```ts
function overMcpCases(setup: () => McpCasesSetup | Promise<McpCasesSetup>)
```

## tenantIsolationCases

function.

Tenant isolation, for any integration.

```ts
function tenantIsolationCases(setup: () => IsolationSetup | Promise<IsolationSetup>)
```

## VendorCall

interface.

One call the vendor received.

```ts
interface VendorCall
```

- `readonly url: URL`
- `readonly method: string`
- `readonly headers: Headers`
- `readonly body: string | null`
- `readonly ranAs: string` — Who the call ran as.
- `readonly route: string | null` — The route that answered it (`GET /things`), or `null` when none did (a 404).

## VendorRoutes

type.

`routes` keys are `METHOD /path` or `/path` (any method); a value is a `Response`, any JSON value (answered 200), or a function of the call returning either.

```ts
type VendorRoutes = Readonly<Record<string, Responder | Answer>>
```

## WebhookDestination

type.

Where a delivery goes.

```ts
type WebhookDestination = | { readonly endpointId: string } | { readonly integrationId: string }
```
