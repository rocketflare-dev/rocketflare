# `@rocketflare/kit-sdk/integrations`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

The contents are in [`@rocketflare/kit-sdk/integrations`](integrations.md).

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

## IntegrationWebhookVerifier

type. Declared in `packages/kit-integrations/src/define.ts`.

A provider's own signature check (an HMAC of its making), in place of Standard Webhooks.

```ts
type IntegrationWebhookVerifier = ( request: IntegrationWebhookRequest, rawBody: string, secrets: readonly string[] ) => IntegrationWebhookVerdict | Promise<IntegrationWebhookVerdict>
```

## McpIntegrationDeclaration

interface. Declared in `packages/kit-integrations/src/define.ts`.

A vendor's MCP server, declared in code.

```ts
interface McpIntegrationDeclaration<Settings extends z.ZodType = z.ZodType> extends Omit<IntegrationDefinition<Settings>, 'tools' | 'products' | 'health' | 'kind' | 'mcp'>
```

- `readonly kind: 'mcp'`
- `readonly url?: string` — The server's address (https, its host on `hosts`); or `baseUrl` with `path`.
- `readonly path?: string` — With `baseUrl`.
- `readonly tools?: readonly McpIntegrationTool[]` — The server's tools the app uses; with `servers`, each server has its own.
- `readonly servers?: Readonly<Record<string, McpIntegrationServer>>` — Several servers behind one sign-in, by key (`calendar`), instead of `url` and `tools`.

## McpIntegrationServer

interface. Declared in `packages/kit-integrations/src/define.ts`.

One of several MCP servers of a vendor behind one sign-in.

```ts
interface McpIntegrationServer
```

- `readonly title: string` — Its name under the integration's.
- `readonly url: string` — Its address (https, its host on `hosts`).
- `readonly scopes?: readonly string[]` — The scopes it needs, beside `oauth2Auth`'s own.
- `readonly permissions?: readonly string[]` — What it may do, as plain sentences.
- `readonly tools: readonly McpIntegrationTool[]`
- `readonly startsOn?: boolean` — On until an admin says otherwise; `false` starts it off.

## McpIntegrationTool

interface. Declared in `packages/kit-integrations/src/define.ts`.

One tool of a declared MCP integration the app uses, by its name on the server.

```ts
interface McpIntegrationTool
```

- `readonly name: string` — The tool's name as the server lists it (`create_issue`).
- `readonly approval?: McpToolApproval` — `ask`.
- `readonly approvalInRuns?: 'ask'` — With `approval: 'never'`.
- `readonly reads?: true` — It only reads, so Settings can say so before anyone has connected and the server been asked.
- `readonly alwaysAllowWarning?: string` — As a tool's own (`Tool.alwaysAllowWarning`).
- `readonly surfaces?: readonly ToolSurface[]` — Where the model is offered it; absent.

## McpToolApproval

type. Declared in `packages/kit-integrations/src/define.ts`.

Whether a person approves each model call of a declared MCP tool.

```ts
type McpToolApproval = 'ask' | 'never'
```

## noAuth

const. Declared in `packages/kit-integrations/src/define.ts`.

A connection with no credential (a public API, a webhook-only integration).

```ts
const noAuth: NoAuth
```

## NoAuth

interface. Declared in `packages/kit-integrations/src/define.ts`.

```ts
interface NoAuth
```

- `readonly kind: 'none'`

## NotConnectedError

class. Declared in `packages/kit-integrations/src/client/errors.ts`.

No connection may act for this call (see `acting.ts`).

```ts
class NotConnectedError extends IntegrationError
```

- `constructor(readonly hint: string)`

## oauth2Auth

function. Declared in `packages/kit-integrations/src/define.ts`.

`oauth2Auth({ authorizeUrl, tokenUrl, scopes, pkce: true, flows })`.

```ts
function oauth2Auth(spec: Omit<OAuth2Auth, 'kind'>): OAuth2Auth
```

## OAuth2Auth

interface. Declared in `packages/kit-integrations/src/define.ts`.

An OAuth 2 credential.

```ts
interface OAuth2Auth
```

- `readonly kind: 'oauth2'`
- `readonly authorizeUrl?: string` — The vendor's sign-in page and token endpoint.
- `readonly tokenUrl?: string`
- `readonly discover?: true` — Only on `defineIntegration({ kind: 'mcp' })`, and only the code flow.
- `readonly revocationUrl?: string` — RFC 7009 revocation endpoint, called on disconnect and remove with the refresh token (else the access token) and the client authentication the token endpoint uses.
- `readonly scopes: readonly string[]` — The scopes the integration needs; the installation's policy may add, never remove.
- `readonly scopeSeparator?: ','` — What the vendor wants between scopes, where it is not a space (RFC 6749).
- `readonly pkce: true` — Always on.
- `readonly flows: readonly IntegrationOAuthFlow[]`
- `readonly adminConsentUrl?: string` — Where an admin grants the app to their whole vendor tenant (`admin_consent`).
- `readonly clientCredentialsScope?: string` — The `scope` a `client_credentials` token is requested with, when it differs from `scopes` (Microsoft: `https://graph.microsoft.com/.default`).
- `readonly operatorApp?: { readonly clientIdKey: string; readonly clientSecretKey: string }` — The names of the operator's secrets holding the app's client id and secret (config keys, in the integration's `shared` contract).

## on

function. Declared in `packages/kit-integrations/src/define.ts`.

`outbound: { order_placed: on('shop.order_placed', 'When an order is placed', handler) }`.

```ts
function on( event: string, title: string, handler: IntegrationOutboundWebhook['handler'], options: { readonly target?: IntegrationOutboundTarget } = {} ): IntegrationOutboundWebhook
```

## OwnChoice

type. Declared in `packages/kit-integrations/src/mcp-personal.ts`.

Which tool a call of it is, for a person to choose of (`Tool.ownChoice`).

```ts
type OwnChoice = NonNullable<Tool['ownChoice']>
```

## OwnToolChooser

interface. Declared in `packages/kit-integrations/src/mcp-personal.ts`.

Who answered.

```ts
interface OwnToolChooser
```

- `readonly db: IntegrationsDatabase`
- `readonly tenantId: string`
- `readonly userId: string`
- `readonly actor: Actor`
- `can(action: 'update', subject: 'IntegrationConnection'): boolean` — Their ability's answer.

## signStandardWebhook

function. Declared in `packages/kit-core/src/identity/idp/internal/standard-webhooks.ts`.

A Promise of the `webhook-*` headers (async: the HMAC is Web Crypto's) that sign `body` with `secret` (`whsec_` and the base64 of the key), as a sender writes them.

```ts
async function signStandardWebhook( secret: string, input: { id: string; body: string; timestamp?: Date } ): Promise<{ 'webhook-id': string; 'webhook-timestamp': string; 'webhook-signature': string }>
```

## standardWebhooks

const. Declared in `packages/kit-integrations/src/standard-webhooks.ts`.

For an outbound handler whose target expects Standard Webhooks.

```ts
const standardWebhooks = { … }
```

## WebhookTarget

interface. Declared in `packages/kit-integrations/src/webhooks-receive.ts`.

Which route a delivery came to, and the id in its path.

```ts
interface WebhookTarget
```

- `readonly mode: IntegrationWebhookMode`
- `readonly id: string`
