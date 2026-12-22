# `@rocketflare/kit-sdk/integrations`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/integrations.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Integrations (`kit:integrations`).

**Functions:** [`apiKeyAuth`](#apikeyauth) · [`defineIntegration`](#defineintegration) · [`oauth2Auth`](#oauth2auth)

**Constants:** [`noAuth`](#noauth)

**Classes:** [`IntegrationDefinitionError`](#integrationdefinitionerror) · [`IntegrationError`](#integrationerror) · [`NotConnectedError`](#notconnectederror)

**Interfaces:** [`ApiKeyAuth`](#apikeyauth-1) · [`BackgroundIntegrations`](#backgroundintegrations) · [`ContextIntegrations`](#contextintegrations) · [`IntegrationClient`](#integrationclient) · [`IntegrationConnectedContext`](#integrationconnectedcontext) · [`IntegrationConsent`](#integrationconsent) · [`IntegrationConsentContinue`](#integrationconsentcontinue) · [`IntegrationConsentInput`](#integrationconsentinput) · [`IntegrationDefinition`](#integrationdefinition) · [`IntegrationIdentity`](#integrationidentity) · [`IntegrationMcp`](#integrationmcp) · [`IntegrationSdkHooks`](#integrationsdkhooks) · [`IntegrationTarget`](#integrationtarget) · [`McpIntegrationDeclaration`](#mcpintegrationdeclaration) · [`McpIntegrationTool`](#mcpintegrationtool) · [`NoAuth`](#noauth-1) · [`OAuth2Auth`](#oauth2auth-1)

**Types:** [`ApiKeyPlacement`](#apikeyplacement) · [`IntegrationAuth`](#integrationauth) · [`IntegrationErrorCode`](#integrationerrorcode) · [`IntegrationHealth`](#integrationhealth) · [`McpToolApproval`](#mcptoolapproval)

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
- `mcp(target: string): IntegrationMcp` — A declared MCP integration's id, or an admin-added server's slug.

## defineIntegration

function. Declared in `packages/kit-integrations/src/define.ts`.

Declare an integration.

```ts
function defineIntegration<Settings extends z.ZodType = z.ZodType>( def: IntegrationDefinition<Settings> | McpIntegrationDeclaration<Settings> ): IntegrationDefinition<Settings>
```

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
- `readonly baseUrl: string | null` — The organisation's address for this vendor (`https://jira.acme.com`, an origin), when the integration declares `baseUrl` and an admin has entered one; else null.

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
- `readonly completeConsent?: ( input: IntegrationConsentInput ) => Promise<IntegrationConsent | IntegrationConsentContinue>` — The vendor conversation after an `admin_consent` redirect, which the kit cannot know (m365's `admin_consent=True` plus an `id_token` that proves the tenant).
- `readonly revoke?: (ctx: IntegrationRevokeContext) => Promise<void>` — A vendor-specific revocation, for a vendor with no RFC 7009 endpoint (or one that needs more).
- `readonly onConnected?: ( ctx: IntegrationConnectedContext, connection: IntegrationConnection ) => Promise<void>` — Called once after a connection becomes active.
- `readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>` — Runs when a connection is made, from Test, and at most hourly.
- `readonly events?: Readonly<Record<string, z.ZodType>>` — Zod contracts of the events the integration emits (`<id>.<name>`).
- `readonly tools?: ( ctx: AgentToolContext, client: IntegrationClient ) => readonly Tool[] | Promise<readonly Tool[]>` — Ordinary tools, built per request; their names get the integration id as a namespace.
- `readonly kind?: 'mcp'` — Set by `defineIntegration({ kind: 'mcp', ... })`, never by hand.
- `readonly mcp?: McpIntegrationSpec`
  - `readonly url?: string` — The server's fixed address (https, its host on `hosts`); absent with `baseUrl`.
  - `readonly path?: string` — With `baseUrl`.
  - `readonly tools: readonly McpIntegrationTool[]`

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
type IntegrationErrorCode = | 'host_not_allowed' | 'base_url_missing' | 'redirect_refused' | 'timeout' | 'response_too_large' | 'rate_limited' | 'needs_reconnect' | 'not_connected' | 'credential_missing' | 'token_refused' | 'token_unavailable' | 'request_failed' /** A declared MCP integration's server offers no sign-in this app can use (`mcp-declared-oauth.ts`). */ | 'sign_in_unavailable' /** `ctx …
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

## McpIntegrationDeclaration

interface. Declared in `packages/kit-integrations/src/define.ts`.

A vendor's MCP server, declared in code.

```ts
interface McpIntegrationDeclaration<Settings extends z.ZodType = z.ZodType> extends Omit<IntegrationDefinition<Settings>, 'tools' | 'health' | 'kind' | 'mcp'>
```

- `readonly kind: 'mcp'`
- `readonly url?: string` — The server's address (https, its host on `hosts`); or `baseUrl` with `path`.
- `readonly path?: string` — With `baseUrl`.
- `readonly tools: readonly McpIntegrationTool[]`

## McpIntegrationTool

interface. Declared in `packages/kit-integrations/src/define.ts`.

One tool of a declared MCP integration the app uses, by its name on the server.

```ts
interface McpIntegrationTool
```

- `readonly name: string` — The tool's name as the server lists it (`create_issue`).
- `readonly approval?: McpToolApproval` — `ask`.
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
- `readonly pkce: true` — Always on.
- `readonly flows: readonly IntegrationOAuthFlow[]`
- `readonly adminConsentUrl?: string` — Where an admin grants the app to their whole vendor tenant (`admin_consent`).
- `readonly clientCredentialsScope?: string` — The `scope` a `client_credentials` token is requested with, when it differs from `scopes` (Microsoft: `https://graph.microsoft.com/.default`).
- `readonly operatorApp?: { readonly clientIdKey: string; readonly clientSecretKey: string }` — The names of the operator's secrets holding the app's client id and secret (config keys, in the integration's `shared` contract).
