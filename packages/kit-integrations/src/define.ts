/**
 * What a provider declares: `defineIntegration({...})`. An integration is a unit's declaration of
 * a vendor it talks to: the hosts its calls may reach, how a connection proves itself, who may own
 * a connection, a health probe, the tools and events it gives agents. It is a slot on a plugin or
 * a domain (`integrations: [defineIntegration({...})]`), read by the registry (`./registry.ts`),
 * the installation and connection services and, in the next tickets, the client and the screens.
 *
 * **Declaring is data plus a few reviewed functions.** There is no proxy and no secret handle:
 * integration code is reviewed, a plugin is not sandboxed, and the client pins `hosts` and attaches
 * the credential (`IntegrationClient`). `defineIntegration` refuses a bad declaration at start-up
 * (a bad id, no hosts, a token URL off the allow-list, two fields of one name), naming every
 * problem at once.
 *
 * Inbound and outbound webhooks are declared in later phases; the shape grows by adding optional
 * slots, never by changing these. A remote MCP server an admin adds at run time is not declared: it
 * lives under the reserved id `mcp` (`MCP_INTEGRATION_ID`). A vendor's MCP server the app's own code
 * uses is: `defineIntegration({ kind: 'mcp', url, tools: [...] })` (`McpIntegrationDeclaration`),
 * an ordinary integration whose tools are the server's, named in code with their approval.
 */

import type { AgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool, ToolSurface } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type {
  IntegrationConnection,
  IntegrationCredentialField,
  IntegrationOAuthFlow,
  IntegrationOwnership,
} from '@rocketflare/kit-contracts/integrations'
import { INTEGRATION_ID_PATTERN, MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import type { JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import type { z } from 'zod'

/** Where an API key goes on a request. */
export type ApiKeyPlacement = 'bearer' | 'header' | 'query'

/** An API-key credential: a form of fields, one of which is the key. */
export interface ApiKeyAuth {
  readonly kind: 'api_key'
  /** The form a person fills in. Names are the fields' keys in the stored credential. */
  readonly fields: readonly IntegrationCredentialField[]
  readonly place: ApiKeyPlacement
  /** The header or query parameter's name; required for `header` and `query`. */
  readonly name?: string
  /** The field holding the key; default: the first `secret` field. */
  readonly keyField?: string
}

/** An OAuth 2 credential. Client id and secret come from the operator's secrets or the organisation's own app. */
export interface OAuth2Auth {
  readonly kind: 'oauth2'
  /**
   * The vendor's sign-in page and token endpoint. Both are required, except for a declared MCP
   * integration that sets `discover`: it signs in as an admin-added server does (the server's own
   * discovery, the app's client metadata document), so it names neither.
   */
  readonly authorizeUrl?: string
  readonly tokenUrl?: string
  /**
   * Only on `defineIntegration({ kind: 'mcp' })`, and only the code flow: the sign-in is found
   * from the MCP server itself (RFC 9728, then RFC 8414), the app is known by its own client
   * metadata document, and every grant carries PKCE and the server as its resource (RFC 8707).
   * No endpoint, no operator's app and no revocation address is declared with it.
   */
  readonly discover?: true
  /**
   * RFC 7009 revocation endpoint, called on disconnect and remove with the refresh token (else the
   * access token) and the client authentication the token endpoint uses. An https URL on `hosts`.
   */
  readonly revocationUrl?: string
  /** The scopes the integration needs; the installation's policy may add, never remove. */
  readonly scopes: readonly string[]
  /** Always on: a code flow without PKCE is refused. */
  readonly pkce: true
  readonly flows: readonly IntegrationOAuthFlow[]
  /** Where an admin grants the app to their whole vendor tenant (`admin_consent`). */
  readonly adminConsentUrl?: string
  /**
   * The `scope` a `client_credentials` token is requested with, when it differs from `scopes`
   * (Microsoft: `https://graph.microsoft.com/.default`). Absent: `scopes`.
   */
  readonly clientCredentialsScope?: string
  /**
   * The names of the operator's secrets holding the app's client id and secret (config keys, in
   * the integration's `shared` contract). Absent: only an organisation's own app can connect.
   */
  readonly operatorApp?: { readonly clientIdKey: string; readonly clientSecretKey: string }
}

export interface NoAuth {
  readonly kind: 'none'
}

export type IntegrationAuth = ApiKeyAuth | OAuth2Auth | NoAuth

/** `apiKeyAuth({ fields, place })`: one declaration of an API-key credential. */
export function apiKeyAuth(spec: Omit<ApiKeyAuth, 'kind'>): ApiKeyAuth {
  return { kind: 'api_key', ...spec }
}

/** `oauth2Auth({ authorizeUrl, tokenUrl, scopes, pkce: true, flows })`. */
export function oauth2Auth(spec: Omit<OAuth2Auth, 'kind'>): OAuth2Auth {
  return { kind: 'oauth2', ...spec }
}

/** A connection with no credential (a public API, a webhook-only integration). */
export const noAuth: NoAuth = Object.freeze({ kind: 'none' })

/** What a provider's `health` answers. A throw is `error`; `needsReconnect` is the vendor refusing the credential. */
export type IntegrationHealth =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly code: string
      readonly message: string
      readonly needsReconnect?: boolean
    }

/** What `client.sdk(factory)` hands a vendor SDK's constructor. */
export interface IntegrationSdkHooks {
  /**
   * `client.fetch`, as a `fetch`: host pinning, the credential, retries and spans. Preferred:
   * `new Octokit({ request: { fetch: hooks.fetch } })`.
   */
  readonly fetch: typeof fetch
  /**
   * A fresh access token, refreshed under the claim row. The fallback for an SDK that cannot take a
   * `fetch`: it loses the client's retries and per-call spans (the tool span and the `tool.called`
   * row still record the call), and host pinning is then the SDK's.
   */
  accessToken(): Promise<string>
}

/**
 * What an integration's code is handed to call the vendor, implemented by the client
 * (`client.ts`). Every call is pinned to `hosts` and carries the credential; `credentials()` is
 * the explicit way to get the raw token for a vendor SDK, and host pinning is then the caller's.
 */
export interface IntegrationClient {
  /** `fetch`, with the credential attached and the host pinned. */
  fetch(input: string | URL, init?: RequestInit): Promise<Response>
  /**
   * The raw credential fields (a fresh access token, an API key). The escape hatch. A refresh
   * token is never among them.
   */
  credentials(): Promise<Readonly<Record<string, string>>>
  /** A vendor SDK built on this client's `fetch` (preferred) or its token provider. */
  sdk<T>(factory: (hooks: IntegrationSdkHooks) => T): T
  /** The connection this client acts for. */
  readonly connection: {
    readonly id: string
    readonly ownerType: 'org' | 'user'
    readonly ownerUserId: string | null
  }
  /** Whom the call runs as: `person`, `system:<unit>` or `act_as:<userId>`. */
  readonly actingAs: string
  /**
   * The organisation's address for this vendor (`https://jira.acme.com`, an origin), when the
   * integration declares `baseUrl` and an admin has entered one; else null. Calls are pinned to its
   * host as well as to `hosts`, and `fetch('/rest/api/2/myself')` joins a path to it. `health` and
   * tools build their URLs from it, never from a literal.
   */
  readonly baseUrl: string | null
}

/** What a vendor tells the kit about the account a connection was made for. */
export interface IntegrationIdentity {
  readonly label?: string
  readonly externalAccountId?: string
}

/** What a provider's `onConnected` is handed. */
export interface IntegrationConnectedContext {
  /** The organisation the connection belongs to. */
  readonly tenantId: string
  /** The connection's own client, pinned to `hosts`, acting as the person who connected it. */
  readonly client: IntegrationClient
  /** Where a failure of the hook is noted (never a secret). */
  readonly logger: { warn(fields: Record<string, unknown>, message: string): void }
  /**
   * Enqueue a job of the app's own (the first sync). Bound to `tenantId`: the payload's
   * `tenantId` is set to it whatever the input says, so a job never runs for another organisation.
   * It carries the stamp of the person who connected (the job runs as them, while they still have
   * access). Payloads are ids, never content: the job reads the connection by its id and calls
   * `ctx.integrations.client(...)` itself. Without a jobs queue it throws, and the failure is logged.
   */
  enqueue(input: JobInput): Promise<void>
}

/** What a provider's `revoke` is handed. The tokens are the credential about to be deleted. */
export interface IntegrationRevokeContext {
  readonly client: IntegrationClient
  /** The stored refresh token, when the connection has one: revoke this in preference. */
  readonly refreshToken: string | null
  /** The stored access token (or API key), when there is one. */
  readonly accessToken: string | null
  /** Aborts at the revocation timeout; pass it to `client.fetch`. */
  readonly signal: AbortSignal
}

/** What a provider's `completeConsent` hands back once it has proved the admin's consent. */
export interface IntegrationConsent {
  /** The vendor's id for the organisation's account (an Entra tenant id). Bound to the installation. */
  readonly externalTenantId: string
  readonly label?: string
  readonly externalAccountId?: string
}

/**
 * The hook asks for one more step: send the browser to `url` (the kit adds the signed `state`
 * parameter, so the URL must not carry one). `state` comes back to the hook, as strings, under the
 * kit's signature: tamper-evident, not secret, so never put a secret in it.
 */
export interface IntegrationConsentContinue {
  readonly continue: {
    readonly url: string
    readonly state?: Readonly<Record<string, string>>
  }
}

/** What a provider's `completeConsent` is handed, on every step. */
export interface IntegrationConsentInput {
  /** What the vendor put on the callback URL this step (never `state`). */
  readonly params: Readonly<Record<string, string>>
  /** A `client_credentials` token for the app in `tenant`, to prove the consent took. */
  readonly exchange: (tenant: string) => Promise<{ readonly accessToken: string }>
  /** The app's own callback: the redirect URI to put on a further step's URL and to exchange a code with. */
  readonly redirectUri: string
  /** The OAuth app this installation uses: the operator's, or the organisation's own. Never log it. */
  readonly app: { readonly clientId: string; readonly clientSecret?: string }
  /** `fetch` pinned to the integration's `hosts`, with no credential attached. */
  readonly fetch: typeof fetch
  /** A fresh random value for this consent, the same on every step: use it as an OIDC nonce. */
  readonly nonce: string
  /** The `state` the previous step returned; absent on the first call. */
  readonly continuation?: Readonly<Record<string, string>>
}

/** The integration, as a unit declares it. */
export interface IntegrationDefinition<Settings extends z.ZodType = z.ZodType> {
  /** Lower case, `-` or `_` inside; the namespace of the integration's tools and events. */
  readonly id: string
  readonly title: string
  /** One plain sentence: what connecting it lets the app do. */
  readonly description: string
  /** An image URL; absent, the screens' fallback mark. */
  readonly icon?: string
  /** What a connection may do, as plain sentences ("Can read calendars"). */
  readonly permissions?: readonly string[]
  /**
   * The allow-list: the client refuses every other host. Bare hostnames, no scheme, no path. May
   * be empty only with `baseUrl`, whose host the installation supplies.
   */
  readonly hosts: readonly string[]
  /**
   * The vendor's address differs per organisation (a self-hosted server, a regional site): an
   * admin enters it on the installation, checked by `integrationBaseUrlSchema` (https, no port, no
   * user name, a public host) and kept as its origin. `by: 'admin'` is the only source; `label`
   * names the field.
   */
  readonly baseUrl?: { readonly by: 'admin'; readonly label: string; readonly help?: string }
  /** One or more ways to connect. */
  readonly auth: readonly IntegrationAuth[]
  /** Who may own a connection: the organisation, one person, or either. */
  readonly ownership: IntegrationOwnership
  /** Several connections per owner (two workspaces), or one. */
  readonly many?: boolean
  /** Validates an installation's `settings` on write. Absent: no settings. */
  readonly settings?: Settings
  /**
   * Names the account a connection was just made for (its label, the vendor's id for it), called
   * with the new connection's client. Absent or failing: the label is the integration's title.
   */
  readonly identify?: (client: IntegrationClient) => Promise<IntegrationIdentity>
  /**
   * The vendor conversation after an `admin_consent` redirect, which the kit cannot know (m365's
   * `admin_consent=True` plus an `id_token` that proves the tenant). Gets what the vendor put on
   * the callback and returns the vendor's tenant id, or throws to refuse. The kit has already
   * verified the signed state; `exchange` obtains a `client_credentials` token for the app so the
   * hook can prove the consent took.
   *
   * **More than one step.** The redirect is only a claim (its `tenant` is whatever the browser
   * sent), so a vendor may need the person to sign in once more. Answer `{ continue: { url, state } }`
   * instead of a result: the kit signs a new state (bound to the same organisation, person and
   * installation, five minutes, single use, carrying a fresh `nonce`), adds it to `url` as `state`,
   * and sends the browser there. The vendor's next redirect lands on the same callback and the hook
   * is called again with that step's `params`, the `state` it returned as `continuation` and the
   * same `nonce`. Nothing is bound to the installation until a call returns a result. A throw at
   * any step refuses the connect and binds nothing.
   */
  readonly completeConsent?: (
    input: IntegrationConsentInput
  ) => Promise<IntegrationConsent | IntegrationConsentContinue>
  /**
   * A vendor-specific revocation, for a vendor with no RFC 7009 endpoint (or one that needs more).
   * Called before a connection's credentials are deleted (disconnect, remove), best effort and
   * under a short timeout: a throw or a timeout is logged, noted on the connection and never
   * blocks the disconnect. `client` is pinned to `hosts`. After `revocationUrl`, when both are set.
   */
  readonly revoke?: (ctx: IntegrationRevokeContext) => Promise<void>
  /**
   * Called once after a connection becomes active: a connect or a reconnect (not a migrated
   * connection, not a health recovery). It runs deferred, after the response, and its failure is
   * logged and never undoes the connection. Keep it short: start the first sync by enqueueing a
   * job of your own, never by doing the work here. Delivery is at most once.
   */
  readonly onConnected?: (
    ctx: IntegrationConnectedContext,
    connection: IntegrationConnection
  ) => Promise<void>
  /** Runs when a connection is made, from Test, and at most hourly. */
  readonly health?: (client: IntegrationClient) => Promise<IntegrationHealth>
  /** Zod contracts of the events the integration emits (`<id>.<name>`). */
  readonly events?: Readonly<Record<string, z.ZodType>>
  /** Ordinary tools, built per request; their names get the integration id as a namespace. */
  readonly tools?: (
    ctx: AgentToolContext,
    client: IntegrationClient
  ) => readonly Tool[] | Promise<readonly Tool[]>
  /**
   * Set by `defineIntegration({ kind: 'mcp', ... })`, never by hand: the integration is a vendor's
   * MCP server. Its health is the kit's (a session opens and every declared tool is still listed),
   * and its model tools are the declared ones (`client/tools.ts`).
   */
  readonly kind?: 'mcp'
  readonly mcp?: McpIntegrationSpec
}

/** Whether a person approves each model call of a declared MCP tool. */
export type McpToolApproval = 'ask' | 'never'

/** One tool of a declared MCP integration the app uses, by its name on the server. */
export interface McpIntegrationTool {
  /** The tool's name as the server lists it (`create_issue`). */
  readonly name: string
  /**
   * `ask`: a person approves every model call. `never`: the model calls it with no approval, a
   * reviewed choice made per tool. Absent: `never` only when the server marks the tool read-only,
   * else `ask`. Code that calls the tool itself (`ctx.integrations.mcp`) never asks.
   */
  readonly approval?: McpToolApproval
  /** Where the model is offered it; absent: chat and agent runs (never the app's own `/mcp`). */
  readonly surfaces?: readonly ToolSurface[]
}

/** The MCP half of a declared MCP integration, as `defineIntegration` stores it. */
export interface McpIntegrationSpec {
  /** The server's fixed address (https, its host on `hosts`); absent with `baseUrl`. */
  readonly url?: string
  /** With `baseUrl`: the server's path under the admin's address (`/mcp`). */
  readonly path?: string
  readonly tools: readonly McpIntegrationTool[]
}

/**
 * A vendor's MCP server, declared in code: `defineIntegration({ kind: 'mcp', ... })`. It is an
 * ordinary integration (an admin turns it on, connects it and can turn it off; it has a card, a
 * health and connections), with the trust of a declared one: its tools' egress is accepted naming
 * it, and what they answer is untrusted content. Its tools are the server's, named here, offered to
 * the model as `<id>_<tool>` with the approval each declares; code reaches any tool the server lists
 * with `ctx.integrations.mcp(id)`. `auth` is `noAuth`, `apiKeyAuth` or `oauth2Auth`.
 */
export interface McpIntegrationDeclaration<Settings extends z.ZodType = z.ZodType>
  extends Omit<IntegrationDefinition<Settings>, 'tools' | 'health' | 'kind' | 'mcp'> {
  readonly kind: 'mcp'
  /** The server's address (https, its host on `hosts`); or `baseUrl` with `path`. */
  readonly url?: string
  /** With `baseUrl`: the server's path under the admin's address; default `/`. */
  readonly path?: string
  readonly tools: readonly McpIntegrationTool[]
}

/** A declaration refused: every problem at once. */
export class IntegrationDefinitionError extends Error {
  constructor(
    readonly integrationId: string,
    readonly problems: readonly string[]
  ) {
    super(`integration "${integrationId}" is not valid:\n- ${problems.join('\n- ')}`)
    this.name = 'IntegrationDefinitionError'
  }
}

/** A hostname the client may be pinned to: lower-case labels, no scheme, port, path or wildcard. */
const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.hostname : null
  } catch {
    return null
  }
}

/** Every problem with a declaration; empty when it is sound. */
export function integrationProblems(def: IntegrationDefinition): string[] {
  const problems: string[] = []
  if (!INTEGRATION_ID_PATTERN.test(def.id)) problems.push(`id "${def.id}" is not a valid id`)
  if (def.id === MCP_INTEGRATION_ID) {
    problems.push(`id "${MCP_INTEGRATION_ID}" is reserved for the remote MCP servers`)
  }
  if (!def.title.trim()) problems.push('title is empty')
  if (!def.description.trim()) problems.push('description is empty')
  if (def.hosts.length === 0 && !def.baseUrl) {
    problems.push('hosts is empty: the client would refuse every call')
  }
  if (def.baseUrl && !def.baseUrl.label.trim()) {
    problems.push('baseUrl needs a label for the field')
  }
  for (const host of def.hosts) {
    if (!HOST_PATTERN.test(host)) {
      problems.push(`host "${host}" is not a bare lower-case hostname (no scheme, port or path)`)
    }
  }
  if (def.auth.length === 0)
    problems.push('auth is empty: declare apiKeyAuth, oauth2Auth or noAuth')
  const kinds = def.auth.map(a => a.kind)
  if (new Set(kinds).size !== kinds.length) problems.push('auth names one kind twice')
  for (const auth of def.auth) {
    if (auth.kind === 'api_key') {
      const names = auth.fields.map(f => f.name)
      if (names.length === 0) problems.push('apiKeyAuth has no fields')
      if (new Set(names).size !== names.length) problems.push('apiKeyAuth names a field twice')
      const keyField = auth.keyField ?? auth.fields.find(f => f.secret)?.name
      if (!keyField || !names.includes(keyField)) {
        problems.push('apiKeyAuth has no secret field to carry the key (set keyField)')
      }
      if (auth.place !== 'bearer' && !auth.name) {
        problems.push(`apiKeyAuth place "${auth.place}" needs a name (the header or parameter)`)
      }
    }
    if (auth.kind === 'oauth2' && auth.discover) {
      if (auth.pkce !== true) problems.push('oauth2Auth must set pkce: true')
      if (def.kind !== 'mcp') problems.push('oauth2Auth discover is for an MCP integration only')
      if (auth.flows.length !== 1 || auth.flows[0] !== 'auth_code') {
        problems.push('oauth2Auth discover signs in with the auth_code flow only')
      }
      for (const key of [
        'authorizeUrl',
        'tokenUrl',
        'revocationUrl',
        'adminConsentUrl',
        'operatorApp',
        'clientCredentialsScope',
      ] as const) {
        if (auth[key] !== undefined) {
          problems.push(`oauth2Auth discover finds its own endpoints and app: remove ${key}`)
        }
      }
    } else if (auth.kind === 'oauth2') {
      if (auth.pkce !== true) problems.push('oauth2Auth must set pkce: true')
      if (auth.flows.length === 0) problems.push('oauth2Auth has no flows')
      if (!auth.authorizeUrl || !auth.tokenUrl) {
        problems.push('oauth2Auth needs authorizeUrl and tokenUrl (or discover, for an MCP server)')
        continue
      }
      for (const [label, url] of [
        ['authorizeUrl', auth.authorizeUrl],
        ['tokenUrl', auth.tokenUrl],
        ...(auth.revocationUrl ? ([['revocationUrl', auth.revocationUrl]] as const) : []),
      ] as const) {
        if (!hostOf(url)) problems.push(`oauth2Auth ${label} is not an https URL`)
      }
      const tokenHost = hostOf(auth.tokenUrl)
      if (tokenHost && !def.hosts.includes(tokenHost)) {
        problems.push(`oauth2Auth tokenUrl host "${tokenHost}" is not in hosts`)
      }
      const revocationHost = auth.revocationUrl ? hostOf(auth.revocationUrl) : null
      if (revocationHost && !def.hosts.includes(revocationHost)) {
        problems.push(`oauth2Auth revocationUrl host "${revocationHost}" is not in hosts`)
      }
      if (auth.flows.includes('admin_consent') && !auth.adminConsentUrl) {
        problems.push('oauth2Auth flow admin_consent needs adminConsentUrl')
      }
      if (auth.adminConsentUrl && !hostOf(auth.adminConsentUrl)) {
        problems.push('oauth2Auth adminConsentUrl is not an https URL')
      }
    }
  }
  for (const name of Object.keys(def.events ?? {})) {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) problems.push(`event "${name}" is not snake_case`)
  }
  if (def.kind === 'mcp' || def.mcp) problems.push(...mcpProblems(def))
  return problems
}

/** An MCP tool name as MCP allows it. */
const MCP_TOOL = /^[A-Za-z0-9_.-]{1,128}$/

function mcpProblems(def: IntegrationDefinition): string[] {
  const problems: string[] = []
  const spec = def.mcp
  if (def.kind !== 'mcp' || !spec) return ['an MCP integration is declared with kind: "mcp"']
  if (def.tools || def.health) {
    problems.push(
      'an MCP integration takes its tools and health from the server: no tools() or health'
    )
  }
  if (spec.url && def.baseUrl) problems.push('an MCP integration takes url or baseUrl, not both')
  if (!spec.url && !def.baseUrl) problems.push('an MCP integration needs url or baseUrl')
  if (spec.url) {
    const host = hostOf(spec.url)
    if (!host) problems.push('url is not an https URL')
    else if (!def.hosts.includes(host)) problems.push(`url host "${host}" is not in hosts`)
  }
  if (spec.path !== undefined && (!def.baseUrl || !spec.path.startsWith('/'))) {
    problems.push('path is a path starting with / under baseUrl')
  }
  if (spec.tools.length === 0) problems.push('an MCP integration names the tools it uses')
  const names = spec.tools.map(t => t.name)
  if (new Set(names).size !== names.length) problems.push('tools names one tool twice')
  for (const tool of spec.tools) {
    if (!MCP_TOOL.test(tool.name)) problems.push(`tool "${tool.name}" is not an MCP tool name`)
    if (tool.approval !== undefined && tool.approval !== 'ask' && tool.approval !== 'never') {
      problems.push(`tool "${tool.name}" approval is ask or never`)
    }
  }
  return problems
}

/**
 * Declare an integration. Refused at start-up, naming every problem, when the declaration is not
 * sound; otherwise the same declaration, frozen.
 */
export function defineIntegration<Settings extends z.ZodType = z.ZodType>(
  def: IntegrationDefinition<Settings> | McpIntegrationDeclaration<Settings>
): IntegrationDefinition<Settings> {
  const normal: IntegrationDefinition<Settings> =
    def.kind === 'mcp' && !('mcp' in def && def.mcp)
      ? (() => {
          const { url, path, tools, ...rest } = def as McpIntegrationDeclaration<Settings>
          return {
            ...rest,
            kind: 'mcp' as const,
            mcp: Object.freeze({
              ...(url !== undefined && { url }),
              ...(path !== undefined && { path }),
              tools: Object.freeze(tools.map(t => Object.freeze({ ...t }))),
            }),
          }
        })()
      : (def as IntegrationDefinition<Settings>)
  const problems = integrationProblems(normal)
  if (problems.length > 0) throw new IntegrationDefinitionError(def.id, problems)
  return Object.freeze({ ...normal })
}
