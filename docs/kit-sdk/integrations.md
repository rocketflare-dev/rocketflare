# `@rocketflare/kit-sdk/integrations`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

**Functions:** [`alwaysAllowOwnTool`](#alwaysallowowntool) · [`apiKeyAuth`](#apikeyauth) · [`defineIntegration`](#defineintegration) · [`defineWebhooks`](#definewebhooks) · [`integrationWebhookRouter`](#integrationwebhookrouter) · [`oauth2Auth`](integrations-2.md#oauth2auth) · [`on`](integrations-2.md#on) · [`signStandardWebhook`](integrations-2.md#signstandardwebhook)

**Constants:** [`noAuth`](integrations-2.md#noauth) · [`standardWebhooks`](integrations-2.md#standardwebhooks)

**Classes:** [`IntegrationDefinitionError`](#integrationdefinitionerror) · [`IntegrationError`](#integrationerror) · [`NotConnectedError`](integrations-2.md#notconnectederror)

**Interfaces:** [`ApiKeyAuth`](#apikeyauth-1) · [`BackgroundIntegrations`](#backgroundintegrations) · [`ContextIntegrations`](#contextintegrations) · [`IntegrationAccount`](#integrationaccount) · [`IntegrationClient`](#integrationclient) · [`IntegrationConnectedContext`](#integrationconnectedcontext) · [`IntegrationConsent`](#integrationconsent) · [`IntegrationConsentContinue`](#integrationconsentcontinue) · [`IntegrationConsentInput`](#integrationconsentinput) · [`IntegrationDefinition`](#integrationdefinition) · [`IntegrationIdentity`](#integrationidentity) · [`IntegrationMcp`](#integrationmcp) · [`IntegrationOutboundContext`](#integrationoutboundcontext) · [`IntegrationOutboundEvent`](#integrationoutboundevent) · [`IntegrationOutboundWebhook`](#integrationoutboundwebhook) · [`IntegrationSdkHooks`](#integrationsdkhooks) · [`IntegrationTarget`](#integrationtarget) · [`IntegrationWebhookContext`](#integrationwebhookcontext) · [`IntegrationWebhookHandshakeAnswer`](#integrationwebhookhandshakeanswer) · [`IntegrationWebhookRequest`](#integrationwebhookrequest) · [`IntegrationWebhooks`](#integrationwebhooks) · [`IntegrationWebhookSubscribeContext`](#integrationwebhooksubscribecontext) · [`IntegrationWebhookSubscription`](#integrationwebhooksubscription) · [`McpIntegrationDeclaration`](integrations-2.md#mcpintegrationdeclaration) · [`McpIntegrationServer`](integrations-2.md#mcpintegrationserver) · [`McpIntegrationTool`](integrations-2.md#mcpintegrationtool) · [`NoAuth`](integrations-2.md#noauth-1) · [`OAuth2Auth`](integrations-2.md#oauth2auth-1) · [`OwnToolChooser`](integrations-2.md#owntoolchooser) · [`WebhookTarget`](integrations-2.md#webhooktarget)

**Types:** [`ApiKeyPlacement`](#apikeyplacement) · [`IntegrationAuth`](#integrationauth) · [`IntegrationErrorCode`](#integrationerrorcode) · [`IntegrationEvents`](#integrationevents) · [`IntegrationHealth`](#integrationhealth) · [`IntegrationWebhookEvent`](#integrationwebhookevent) · [`IntegrationWebhookHandshake`](#integrationwebhookhandshake) · [`IntegrationWebhookVerdict`](#integrationwebhookverdict) · [`IntegrationWebhookVerifier`](integrations-2.md#integrationwebhookverifier) · [`McpToolApproval`](integrations-2.md#mcptoolapproval) · [`OwnChoice`](integrations-2.md#ownchoice)

## alwaysAllowOwnTool

function. Declared in `packages/kit-integrations/src/mcp-personal.ts`.

The person always allows this tool of the account they connected.

```ts
async function alwaysAllowOwnTool( person: OwnToolChooser, { integrationId, mcpServerId, toolName }: OwnChoice ): Promise<void>
```

## apiKeyAuth

function. Declared in `packages/kit-integrations/src/define.ts`.

`apiKeyAuth({ fields, place })`.

```ts
function apiKeyAuth(spec: Omit<ApiKeyAuth, 'kind'>): ApiKeyAuth
```

## ApiKeyAuth

interface. Declared in `packages/kit-integrations/src/define.ts`.

An API-key credential.

```ts
interface ApiKeyAuth
```

- `readonly kind: 'api_key'`
- `readonly fields: readonly IntegrationCredentialField[]` — The form a person fills in.
- `readonly place: ApiKeyPlacement`
- `readonly name?: string` — The header or query parameter's name; required for `header` and `query`.
- `readonly keyField?: string` — The field holding the key; default.

## ApiKeyPlacement

type. Declared in `packages/kit-integrations/src/define.ts`.

Where an API key goes on a request.

```ts
type ApiKeyPlacement = 'bearer' | 'header' | 'query'
```

## BackgroundIntegrations

interface. Declared in `packages/kit-integrations/src/client/context.ts`.

What a job or a cron task offers.

```ts
interface BackgroundIntegrations
```

- `client(target: IntegrationTarget & { tenantId: string }): Promise<IntegrationClient>`
- `resolveConnection(target: IntegrationTarget & { tenantId: string }): Promise<Resolution>`
- `mcp(target: string, options: { tenantId: string }): IntegrationMcp`

## ContextIntegrations

interface. Declared in `packages/kit-integrations/src/client/context.ts`.

What a context with a tenant offers.

```ts
interface ContextIntegrations
```

- `client(target: IntegrationTarget): Promise<IntegrationClient>`
- `resolveConnection(target: IntegrationTarget): Promise<Resolution>`
- `mcp(target: string): IntegrationMcp` — A declared MCP integration's id (`<id>/<server>` for one of several servers), or an admin-added server's slug.

## defineIntegration

function. Declared in `packages/kit-integrations/src/define.ts`.

Declare an integration.

```ts
function defineIntegration<Settings extends z.ZodType = z.ZodType>( def: IntegrationDefinition<Settings> | McpIntegrationDeclaration<Settings> ): IntegrationDefinition<Settings>
```

## defineWebhooks

function. Declared in `packages/kit-integrations/src/define.ts`.

`webhooks: defineWebhooks(events, { mode, toEvents, ... })`.

```ts
function defineWebhooks<Events extends IntegrationEvents>( _events: Events, webhooks: IntegrationWebhooks<Events> ): IntegrationWebhooks
```

## IntegrationAccount

interface. Declared in `packages/kit-integrations/src/define.ts`.

The account a sign-in was made with, as the vendor's `id_token` names it.

```ts
interface IntegrationAccount
```

- `readonly id?: string` — The vendor's id for it.
- `readonly label?: string` — What a person knows it by (its address).
- `readonly domain?: string | null` — The organisation's domain it belongs to; absent or null for a personal account.

## IntegrationAuth

type. Declared in `packages/kit-integrations/src/define.ts`.

```ts
type IntegrationAuth = ApiKeyAuth | OAuth2Auth | NoAuth
```

## IntegrationClient

interface. Declared in `packages/kit-integrations/src/define.ts`.

What an integration's code is handed to call the vendor, implemented by the client (`client.ts`).

```ts
interface IntegrationClient
```

- `fetch(input: string | URL, init?: RequestInit): Promise<Response>` — `fetch`, with the credential attached and the host pinned.
- `credentials(): Promise<Readonly<Record<string, string>>>` — The raw credential fields (a fresh access token, an API key).
- `sdk<T>(factory: (hooks: IntegrationSdkHooks) => T): T` — A vendor SDK built on this client's `fetch` (preferred) or its token provider.
- `readonly connection: { readonly id: string readonly ownerType: 'org' | 'user' readonly ownerUserId: string | null }` — The connection this client acts for.
- `readonly actingAs: string` — Whom the call runs as.
- `readonly baseUrl: string | null` — The organisation's address for this vendor as the admin entered it (`https://jira.acme.com`, or a full URL such as `https://hooks.slack.com/services/T0/B0/x`, query included), when the integration declares `baseUrl` and an admin has entered one; else null.

## IntegrationConnectedContext

interface. Declared in `packages/kit-integrations/src/define.ts`.

What a provider's `onConnected` is handed.

```ts
interface IntegrationConnectedContext
```

- `readonly tenantId: string` — The organisation the connection belongs to.
- `readonly client: IntegrationClient` — The connection's own client, pinned to `hosts`, acting as the person who connected it.
- `readonly logger: { warn(fields: Record<string, unknown>, message: string): void }` — Where a failure of the hook is noted (never a secret).
- `enqueue(input: JobInput): Promise<void>` — Enqueue a job of the app's own (the first sync).

## IntegrationConsent

interface. Declared in `packages/kit-integrations/src/define.ts`.

What a provider's `completeConsent` hands back once it has proved the admin's consent.

```ts
interface IntegrationConsent
```

- `readonly externalTenantId: string` — The vendor's id for the organisation's account (an Entra tenant id).
- `readonly label?: string`
- `readonly externalAccountId?: string`

## IntegrationConsentContinue

interface. Declared in `packages/kit-integrations/src/define.ts`.

The hook asks for one more step.

```ts
interface IntegrationConsentContinue
```

- `readonly continue: { readonly url: string readonly state?: Readonly<Record<string, string>> }`

## IntegrationConsentInput

interface. Declared in `packages/kit-integrations/src/define.ts`.

What a provider's `completeConsent` is handed, on every step.

```ts
interface IntegrationConsentInput
```

- `readonly params: Readonly<Record<string, string>>` — What the vendor put on the callback URL this step (never `state`).
- `readonly exchange: (tenant: string) => Promise<{ readonly accessToken: string }>` — A `client_credentials` token for the app in `tenant`, to prove the consent took.
- `readonly redirectUri: string` — The app's own callback.
- `readonly app: { readonly clientId: string; readonly clientSecret?: string }` — The OAuth app this installation uses.
- `readonly fetch: typeof fetch` — `fetch` pinned to the integration's `hosts`, with no credential attached.
- `readonly nonce: string` — A fresh random value for this consent, the same on every step.
- `readonly continuation?: Readonly<Record<string, string>>` — The `state` the previous step returned; absent on the first call.

## IntegrationDefinition

interface. Declared in `packages/kit-integrations/src/define.ts`.

The integration, as a unit declares it.

```ts
interface IntegrationDefinition<Settings extends z.ZodType = z.ZodType>
```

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
- `readonly settings?: Settings` — Validates an installation's `settings` on write.
- `readonly identify?: (client: IntegrationClient) => Promise<IntegrationIdentity>` — Names the account a connection was just made for (its label, the vendor's id for it), called with the new connection's client.
- `readonly account?: (input: { readonly idToken: string }) => IntegrationAccount | Promise<IntegrationAccount>` — Names the account from the `id_token` the vendor's token endpoint sent with a code sign-in (ask for `openid`), before anything is stored; the token itself is never kept.
- `readonly completeConsent?: ( input: IntegrationConsentInput ) => Promise<IntegrationConsent | IntegrationConsentContinue>` — The vendor conversation after an `admin_consent` redirect, which the kit cannot know (m365's `admin_consent=True` plus an `id_token` that proves the tenant).
- `readonly revoke?: (ctx: IntegrationRevokeContext) => Promise<void>` — A vendor-specific revocation, for a vendor with no RFC 7009 endpoint (or one that needs more).
- `readonly onConnected?: ( ctx: IntegrationConnectedContext, connection: IntegrationConnection ) => Promise<void>` — Called once after a connection becomes active.
- `readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>` — Runs when a connection is made, from Test, and at most hourly.
- `readonly events?: IntegrationEvents` — Zod contracts of the events the integration emits (`<id>.<name>`).
- `readonly webhooks?: IntegrationWebhooks` — Inbound webhooks.
- `readonly outbound?: Readonly<Record<string, IntegrationOutboundWebhook>>` — Outbound webhooks, by key.
- `readonly tools?: ( ctx: AgentToolContext, client: IntegrationClient ) => readonly Tool[] | Promise<readonly Tool[]>` — Ordinary tools, built per request; their names get the integration id as a namespace.
- `readonly kind?: 'mcp'` — Set by `defineIntegration({ kind: 'mcp', ... })`, never by hand.
- `readonly mcp?: McpIntegrationSpec`
  - `readonly url?: string` — The server's fixed address (https, its host on `hosts`); absent with `baseUrl`.
  - `readonly path?: string` — With `baseUrl`.
  - `readonly tools: readonly McpIntegrationTool[]` — With `servers`, every server's tools, each named `<server>.<tool>` (`mcp-servers.ts`).
  - `readonly servers?: Readonly<Record<string, Omit<McpIntegrationServer, 'tools'>>>`

## IntegrationDefinitionError

class. Declared in `packages/kit-integrations/src/define.ts`.

A declaration refused.

```ts
class IntegrationDefinitionError extends Error
```

- `constructor( readonly integrationId: string, readonly problems: readonly string[] )`

## IntegrationError

class. Declared in `packages/kit-integrations/src/client/errors.ts`.

```ts
class IntegrationError extends Error
```

- `constructor( readonly code: IntegrationErrorCode, message: string, readonly extra: { retryAfterSeconds?: number; status?: number } = {} )`

## IntegrationErrorCode

type. Declared in `packages/kit-integrations/src/client/errors.ts`.

What the client throws.

```ts
type IntegrationErrorCode = | 'host_not_allowed' | 'base_url_missing' | 'redirect_refused' | 'timeout' | 'response_too_large' | 'rate_limited' | 'needs_reconnect' | 'not_connected' | 'credential_missing' | 'token_refused' | 'token_unavailable' | 'request_failed' /** A declared MCP integration's server offers no sign-in this app can use (`mcp-declared-oauth.ts`). */ | 'sign_in_unavailable' /** That …
```

## IntegrationEvents

type. Declared in `packages/kit-integrations/src/define.ts`.

The events an integration declares.

```ts
type IntegrationEvents = Readonly<Record<string, z.ZodType>>
```

## IntegrationHealth

type. Declared in `packages/kit-integrations/src/define.ts`.

What a provider's `health` answers.

```ts
type IntegrationHealth = | { readonly ok: true } | { readonly ok: false readonly code: string readonly message: string readonly needsReconnect?: boolean }
```

## IntegrationIdentity

interface. Declared in `packages/kit-integrations/src/define.ts`.

What a vendor tells the kit about the account a connection was made for.

```ts
interface IntegrationIdentity
```

- `readonly label?: string`
- `readonly externalAccountId?: string`

## IntegrationMcp

interface. Declared in `packages/kit-integrations/src/client/mcp-direct.ts`.

What `ctx.integrations.mcp(target)` answers.

```ts
interface IntegrationMcp
```

- `listTools(): Promise<readonly IntegrationMcpTool[]>` — The tools the server lists now (cached as the server allows).
- `callTool(name: string, args?: Record<string, unknown>): Promise<McpToolResult>` — Call `name` with `args`, with no approval.

## IntegrationOutboundContext

interface. Declared in `packages/kit-integrations/src/define.ts`.

What an outbound handler is handed beside the event.

```ts
interface IntegrationOutboundContext
```

- `readonly client: IntegrationClient` — The connection's client, pinned to `hosts` (and to the admin's address for `target: 'admin'`), acting as the integration's unit.
- `readonly connectionId: string`
- `readonly key: string` — The webhook's key, as declared.
- `readonly deliveryId: string` — The delivery row.

## IntegrationOutboundEvent

interface. Declared in `packages/kit-integrations/src/define.ts`.

The event an outbound handler is run for, read back from the event log.

```ts
interface IntegrationOutboundEvent
```

- `readonly id: string` — The `plugin_events` row.
- `readonly name: string` — The declared event name, such as `shop.order_placed`.
- `readonly payload: unknown` — The payload its declaration's contract accepts.

## IntegrationOutboundWebhook

interface. Declared in `packages/kit-integrations/src/define.ts`.

One outbound webhook.

```ts
interface IntegrationOutboundWebhook
```

- `readonly on: string` — The event it follows.
- `readonly title: string` — What an admin sees beside the switch, such as "When an order is placed".
- `readonly handler: ( event: IntegrationOutboundEvent, ctx: IntegrationOutboundContext ) => Promise<void>`
- `readonly target?: IntegrationOutboundTarget` — Where it is sent.

## IntegrationSdkHooks

interface. Declared in `packages/kit-integrations/src/define.ts`.

What `client.sdk(factory)` hands a vendor SDK's constructor.

```ts
interface IntegrationSdkHooks
```

- `readonly fetch: typeof fetch` — `client.fetch`, as a `fetch`.
- `accessToken(): Promise<string>` — A fresh access token, refreshed under the claim row.

## IntegrationTarget

interface. Declared in `packages/kit-integrations/src/client/context.ts`.

```ts
interface IntegrationTarget
```

- `readonly integration: string`
- `readonly connectionId?: string` — One of several connections of the owner (`many`); absent.

## IntegrationWebhookContext

interface. Declared in `packages/kit-integrations/src/define.ts`.

What `toEvents` is handed with a verified delivery's payload.

```ts
interface IntegrationWebhookContext
```

- `readonly tenantId: string` — The organisation the delivery is for.
- `readonly inboxId: string` — The inbox row; each event carries it, so a run leads back to the delivery.
- `readonly deliveryId: string` — The vendor's delivery id (the inbox's dedupe key).
- `readonly connection: IntegrationConnection | null` — The connection it is for; null for an `app` delivery with no organisation connection.
- `readonly client: IntegrationClient | null` — The connection's client, pinned to `hosts`, acting as the integration's unit.

## IntegrationWebhookEvent

type. Declared in `packages/kit-integrations/src/define.ts`.

One event `toEvents` hands back.

```ts
type IntegrationWebhookEvent<Events extends IntegrationEvents = IntegrationEvents> = { readonly [Name in keyof Events & string]: { readonly name: Name readonly payload: z.input<Events[Name]> } }[keyof Events & string]
```

## IntegrationWebhookHandshake

type. Declared in `packages/kit-integrations/src/define.ts`.

A vendor's URL validation, answered before the signature is verified.

```ts
type IntegrationWebhookHandshake = ( request: IntegrationWebhookRequest, rawBody: string, secrets: readonly string[] ) => IntegrationWebhookHandshakeAnswer | null | Promise<IntegrationWebhookHandshakeAnswer | null>
```

## IntegrationWebhookHandshakeAnswer

interface. Declared in `packages/kit-integrations/src/define.ts`.

What a handshake answers the vendor, as the vendor asked.

```ts
interface IntegrationWebhookHandshakeAnswer
```

- `readonly status?: number` — Default 200.
- `readonly contentType: 'text/plain' | 'application/json'`
- `readonly body: string`

## IntegrationWebhookRequest

interface. Declared in `packages/kit-integrations/src/define.ts`.

A vendor's request as the webhook hooks see it.

```ts
interface IntegrationWebhookRequest
```

- `readonly method: string`
- `readonly url: URL`
- `readonly headers: Headers`

## integrationWebhookRouter

function. Declared in `packages/kit-integrations/src/webhooks-router.ts`.

A router answering `POST` at its mount's own path for one target, every other method the same 404.

```ts
function integrationWebhookRouter(target: WebhookTarget)
```

## IntegrationWebhooks

interface. Declared in `packages/kit-integrations/src/define.ts`.

Inbound webhooks.

```ts
interface IntegrationWebhooks<Events extends IntegrationEvents = IntegrationEvents>
```

- `readonly mode: IntegrationWebhookMode` — `endpoint`.
- `readonly appSecretKey?: string` — `app` mode only.
- `readonly verify?: IntegrationWebhookVerifier` — Absent.
- `readonly handshake?: IntegrationWebhookHandshake`
- `readonly deliveryId?: (request: IntegrationWebhookRequest, payload: unknown) => string | null` — The vendor's id for a delivery, the same on every retry.
- `readonly toEvents: ( payload: unknown, ctx: IntegrationWebhookContext ) => | readonly IntegrationWebhookEvent<Events>[] | Promise<readonly IntegrationWebhookEvent<Events>[]>` — The events a verified delivery becomes, each a name in `events` with a payload its contract accepts; none is fine.
- `readonly resolveInstallation?: (payload: unknown) => string | null` — `app` mode only, and required there.
- `readonly subscribe?: ( ctx: IntegrationWebhookSubscribeContext ) => Promise<IntegrationWebhookSubscription>` — `endpoint` mode, for a vendor whose subscriptions are made by API and expire (Graph).
- `readonly renew?: ( ctx: IntegrationWebhookSubscribeContext & { readonly subscriptionId: string } ) => Promise<IntegrationWebhookSubscription>` — Extend a subscription before it expires; the hourly cron calls it well ahead.
- `readonly unsubscribe?: (ctx: { readonly client: IntegrationClient readonly subscriptionId: string }) => Promise<void>` — End a subscription at the vendor, best effort, when its endpoint or connection goes.

## IntegrationWebhookSubscribeContext

interface. Declared in `packages/kit-integrations/src/define.ts`.

What `subscribe` and `renew` are handed.

```ts
interface IntegrationWebhookSubscribeContext
```

- `readonly client: IntegrationClient` — The connection's client, pinned to `hosts`.
- `readonly connection: IntegrationConnection`
- `readonly url: string` — The endpoint's public URL, to register with the vendor.
- `readonly secret: string` — The endpoint's current secret, for a vendor that echoes one back (Graph's `clientState`).

## IntegrationWebhookSubscription

interface. Declared in `packages/kit-integrations/src/define.ts`.

What the vendor answered a subscribe or a renew.

```ts
interface IntegrationWebhookSubscription
```

- `readonly subscriptionId: string`
- `readonly expiresAt: Date | null` — Null.

## IntegrationWebhookVerdict

type. Declared in `packages/kit-integrations/src/define.ts`.

A verifier's answer.

```ts
type IntegrationWebhookVerdict = | { readonly ok: true } | { readonly ok: false; readonly reason: string }
```
