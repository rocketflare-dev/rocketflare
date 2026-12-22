# `@rocketflare/kit-sdk/integrations`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

**Functions:** [`apiKeyAuth`](#apikeyauth) · [`defineIntegration`](#defineintegration) · [`oauth2Auth`](#oauth2auth)

**Constants:** [`noAuth`](#noauth)

**Classes:** [`IntegrationDefinitionError`](#integrationdefinitionerror)

**Interfaces:** [`ApiKeyAuth`](#apikeyauth-1) · [`IntegrationClient`](#integrationclient) · [`IntegrationDefinition`](#integrationdefinition) · [`NoAuth`](#noauth-1) · [`OAuth2Auth`](#oauth2auth-1)

**Types:** [`ApiKeyPlacement`](#apikeyplacement) · [`IntegrationAuth`](#integrationauth) · [`IntegrationHealth`](#integrationhealth)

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

## defineIntegration

function. Declared in `packages/kit-integrations/src/define.ts`.

Declare an integration.

```ts
function defineIntegration<Settings extends z.ZodType = z.ZodType>( def: IntegrationDefinition<Settings> ): IntegrationDefinition<Settings>
```

## IntegrationAuth

type. Declared in `packages/kit-integrations/src/define.ts`.

```ts
type IntegrationAuth = ApiKeyAuth | OAuth2Auth | NoAuth
```

## IntegrationClient

interface. Declared in `packages/kit-integrations/src/define.ts`.

What an integration's code is handed to call the vendor, implemented by the client (`kit-integrations`' client, next ticket).

```ts
interface IntegrationClient
```

- `fetch(input: string | URL, init?: RequestInit): Promise<Response>` — `fetch`, with the credential attached and the host pinned.
- `credentials(): Promise<Readonly<Record<string, string>>>` — The raw credential fields (a fresh access token, an API key).
- `readonly connection: { readonly id: string readonly ownerType: 'org' | 'user' readonly ownerUserId: string | null }` — The connection this client acts for.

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
- `readonly auth: readonly IntegrationAuth[]` — One or more ways to connect.
- `readonly ownership: IntegrationOwnership` — Who may own a connection.
- `readonly many?: boolean` — Several connections per owner (two workspaces), or one.
- `readonly settings?: Settings` — Validates an installation's `settings` on write.
- `readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>` — Runs when a connection is made, from Test, and at most hourly.
- `readonly events?: Readonly<Record<string, z.ZodType>>` — Zod contracts of the events the integration emits (`<id>.<name>`).
- `readonly tools?: ( ctx: AgentToolContext, client: IntegrationClient ) => readonly Tool[] | Promise<readonly Tool[]>` — Ordinary tools, built per request; their names get the integration id as a namespace.

## IntegrationDefinitionError

class. Declared in `packages/kit-integrations/src/define.ts`.

A declaration refused.

```ts
class IntegrationDefinitionError extends Error
```

- `constructor( readonly integrationId: string, readonly problems: readonly string[] )`

## IntegrationHealth

type. Declared in `packages/kit-integrations/src/define.ts`.

What a provider's `health` answers.

```ts
type IntegrationHealth = | { readonly ok: true } | { readonly ok: false readonly code: string readonly message: string readonly needsReconnect?: boolean }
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
- `readonly authorizeUrl: string`
- `readonly tokenUrl: string`
- `readonly scopes: readonly string[]` — The scopes the integration needs; the installation's policy may add, never remove.
- `readonly pkce: true` — Always on.
- `readonly flows: readonly IntegrationOAuthFlow[]`
- `readonly adminConsentUrl?: string` — Where an admin grants the app to their whole vendor tenant (`admin_consent`).
- `readonly operatorApp?: { readonly clientIdKey: string; readonly clientSecretKey: string }` — The names of the operator's secrets holding the app's client id and secret (config keys, in the integration's `shared` contract).
