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
 * Inbound webhooks are the `webhooks` slot (`IntegrationWebhooks`): how deliveries are routed,
 * verified and deduplicated, and the declared `events` they become. Outbound webhooks are the
 * `outbound` slot: the developer names each one, the event it follows and the handler that shapes
 * what is sent; an admin may only turn each on or off. The shape grows by adding optional slots,
 * never by changing these. A remote MCP server an admin adds at run time is not declared: it lives
 * under the reserved id `mcp` (`MCP_INTEGRATION_ID`). A vendor's MCP server the app's own code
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
  IntegrationSettingField,
  IntegrationWebhookMode,
} from '@rocketflare/kit-contracts/integrations'
import {
  INTEGRATION_ID_PATTERN,
  INTEGRATION_OUTBOUND_KEY_PATTERN,
  INTEGRATION_OUTBOUND_TARGETS,
  INTEGRATION_WEBHOOK_MODES,
  type IntegrationOutboundTarget,
  MCP_INTEGRATION_ID,
} from '@rocketflare/kit-contracts/integrations'
import type { JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import type { z } from 'zod'
import { placementProblems } from './placement'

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
  /**
   * One key, for whichever provider the admin picked: `setting` is a choice on `settingsForm`, and
   * each of its options says where that provider's key goes. A key belongs to the option it was
   * given for: it is sent to that option's hosts alone, and choosing another deletes it and asks
   * for a new one. The integration's only `auth`; `hosts` is then usually empty.
   */
  readonly follows?: {
    readonly setting: string
    readonly values: Readonly<Record<string, ApiKeyTarget>>
  }
}

/** Where the key of one option goes (`ApiKeyAuth.follows`). */
export interface ApiKeyTarget {
  /** Every host this provider is called on, as `hosts` is written. */
  readonly hosts: readonly string[]
  /** Where its key goes, with `name`, when that differs from the `apiKeyAuth`'s own. */
  readonly place?: ApiKeyPlacement
  readonly name?: string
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
   * access token) and the client authentication the token endpoint uses: the id and secret in the body.
   * An https URL on `hosts`. A vendor that wants them as HTTP Basic: the integration's `revoke`, no URL here.
   */
  readonly revocationUrl?: string
  /** The scopes the integration needs; the installation's policy may add, never remove. */
  readonly scopes: readonly string[]
  /**
   * What the vendor wants between scopes, where it is not a space (RFC 6749). One scope an entry in
   * `scopes` still, so a product's and an installation's own scopes are joined the same way.
   */
  readonly scopeSeparator?: ','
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

/** One environment of a vendor whose sandbox and production are different addresses. */
export interface IntegrationEnvironment {
  /** Its API's address: `client.baseUrl`, so `client.fetch('/v2/company')` reaches the right one. */
  readonly baseUrl: string
  /** Every host of it, as `hosts` is written. No host may be in two environments. */
  readonly hosts: readonly string[]
  /** Its sign-in, over what `oauth2Auth` declares. */
  readonly oauth?: Partial<
    Pick<
      OAuth2Auth,
      'authorizeUrl' | 'tokenUrl' | 'revocationUrl' | 'adminConsentUrl' | 'operatorApp'
    >
  >
}

/** The environments of a vendor, by name, and the config key whose value names one. */
export interface IntegrationEnvironments {
  /** In the integration's `shared` contract. With no value, or one not named here, nothing connects. */
  readonly configKey: string
  readonly options: Readonly<Record<string, IntegrationEnvironment>>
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

/** A request to the vendor: what `fetch` takes, and whether its failure speaks for the connection. */
export interface IntegrationRequestInit extends RequestInit {
  /**
   * `false`: a 5xx, a timeout or a rate limit here says nothing about the connection, so it does not
   * mark it as failing. For a call to one product of several behind a sign-in (its file search), where
   * the rest still works; the tool's answer says what failed. A refused sign-in always counts.
   */
  countsForHealth?: false
  /** Which product of the integration this calls (`drive`), for the call's span. Never a person's text. */
  product?: string
}

/**
 * What an integration's code is handed to call the vendor, implemented by the client
 * (`client.ts`). Every call is pinned to `hosts` and carries the credential; `credentials()` is
 * the explicit way to get the raw token for a vendor SDK, and host pinning is then the caller's.
 */
export interface IntegrationClient {
  /** `fetch`, with the credential attached and the host pinned. */
  fetch(input: string | URL, init?: IntegrationRequestInit): Promise<Response>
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
   * The organisation's address for this vendor as the admin entered it (`https://jira.acme.com`,
   * or a full URL such as `https://hooks.slack.com/services/T0/B0/x`, query included), when the
   * integration declares `baseUrl` and an admin has entered one; else null. Calls are pinned to its
   * host as well as to `hosts`. One rule: `fetch(client.baseUrl, ...)` posts to the URL exactly as
   * entered, and `fetch('/rest/api/2/myself')` appends a path to the entered path (its query is not
   * carried). `health` and tools build their URLs from it, never from a literal. Never log it: a
   * query or path may hold a token. With `environments`, the address of the connection's own.
   */
  readonly baseUrl: string | null
  /** The environment the connection was made in (`environments`); null for a vendor with one. */
  readonly environment: string | null
  /** The installation's settings as they are now, read through the integration's schema. */
  settings(): Promise<Readonly<Record<string, unknown>>>
}

/** What a vendor tells the kit about the account a connection was made for. */
export interface IntegrationIdentity {
  readonly label?: string
  readonly externalAccountId?: string
}

/** The account a sign-in was made with, as the vendor's `id_token` names it. */
export interface IntegrationAccount {
  /** The vendor's id for it. */
  readonly id?: string
  /** What a person knows it by (its address). */
  readonly label?: string
  /** The organisation's domain it belongs to; absent or null for a personal account. */
  readonly domain?: string | null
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
  /**
   * The OAuth app a sign-in was made with, the operator's or the organisation's own, for a vendor that
   * takes a revocation from the app itself (Basic auth over `fetch`). Never log it. Null for a
   * connection made with a key, and for a sign-in with no app of its own (`discover`). Reading it throws
   * when the app is no longer set up: let it, and the connection says the vendor could not be told.
   */
  readonly app: { readonly clientId: string; readonly clientSecret?: string } | null
  /** `fetch` pinned to the integration's `hosts`, with no credential attached. */
  readonly fetch: typeof fetch
  /** Aborts at the revocation timeout; pass it to `client.fetch` or `fetch`. */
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

/** The events an integration declares: `<name>` → its zod contract, emitted as `<id>.<name>`. */
export type IntegrationEvents = Readonly<Record<string, z.ZodType>>

/**
 * One event `toEvents` hands back: a declared name and a payload its contract accepts. The kit
 * emits it as `<integration id>.<name>`, validated, with the delivery as its idempotency key, so
 * `eventTrigger` starts runs from it with no new mechanism.
 */
export type IntegrationWebhookEvent<Events extends IntegrationEvents = IntegrationEvents> = {
  readonly [Name in keyof Events & string]: {
    readonly name: Name
    readonly payload: z.input<Events[Name]>
  }
}[keyof Events & string]

/**
 * A vendor's request as the webhook hooks see it: what it was sent to and its headers. The body is
 * handed beside it, as the bytes the signature covers (`rawBody`) or parsed (`payload`).
 */
export interface IntegrationWebhookRequest {
  readonly method: string
  readonly url: URL
  readonly headers: Headers
}

/** A verifier's answer: the signature holds, or why not (logged, never shown to the sender). */
export type IntegrationWebhookVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string }

/**
 * A provider's own signature check (an HMAC of its making), in place of Standard Webhooks.
 * `secrets` are those that may have signed it, newest first: the endpoint's secret and, while a
 * rotation overlaps, the one before; in `app` mode, the operator's app secret. Compare in constant
 * time (`crypto.subtle.verify`), and refuse a stale timestamp when the vendor sends one.
 */
export type IntegrationWebhookVerifier = (
  request: IntegrationWebhookRequest,
  rawBody: string,
  secrets: readonly string[]
) => IntegrationWebhookVerdict | Promise<IntegrationWebhookVerdict>

/**
 * What a handshake answers the vendor, as the vendor asked: Graph's `validationToken` echoed as
 * `text/plain`, Slack's `challenge`, Zoom's `plainToken` with its HMAC as JSON. The kit sends it
 * with no other header and caps its size.
 */
export interface IntegrationWebhookHandshakeAnswer {
  /** Default 200. */
  readonly status?: number
  readonly contentType: 'text/plain' | 'application/json'
  readonly body: string
}

/**
 * A vendor's URL validation, answered before the signature is verified: return the answer when the
 * request is one, else null and the delivery goes on to `verify`. `secrets` as for the verifier,
 * for a vendor whose challenge is signed (Zoom's `encryptedToken`). Nothing is stored and no event
 * is emitted for a handshake.
 */
export type IntegrationWebhookHandshake = (
  request: IntegrationWebhookRequest,
  rawBody: string,
  secrets: readonly string[]
) => IntegrationWebhookHandshakeAnswer | null | Promise<IntegrationWebhookHandshakeAnswer | null>

/** What `toEvents` is handed with a verified delivery's payload. */
export interface IntegrationWebhookContext {
  /** The organisation the delivery is for. */
  readonly tenantId: string
  /** The inbox row; each event carries it, so a run leads back to the delivery. */
  readonly inboxId: string
  /** The vendor's delivery id (the inbox's dedupe key). */
  readonly deliveryId: string
  /** The connection it is for; null for an `app` delivery with no organisation connection. */
  readonly connection: IntegrationConnection | null
  /**
   * The connection's client, pinned to `hosts`, acting as the integration's unit: for a vendor
   * whose notification only names what changed (Graph), fetch the change here. Null with no
   * connection.
   */
  readonly client: IntegrationClient | null
}

/** What `subscribe` and `renew` are handed. */
export interface IntegrationWebhookSubscribeContext {
  /** The connection's client, pinned to `hosts`. */
  readonly client: IntegrationClient
  readonly connection: IntegrationConnection
  /** The endpoint's public URL, to register with the vendor. */
  readonly url: string
  /** The endpoint's current secret, for a vendor that echoes one back (Graph's `clientState`). */
  readonly secret: string
}

/** What the vendor answered a subscribe or a renew: its id for the subscription, and its expiry. */
export interface IntegrationWebhookSubscription {
  readonly subscriptionId: string
  /** Null: it never expires. */
  readonly expiresAt: Date | null
}

/**
 * Inbound webhooks: how a vendor's deliveries reach the app and what they become. The kit holds the
 * endpoints, their sealed secrets, the inbox, deduplication, Replay and the receiving route; the
 * declaration holds only what differs per vendor.
 *
 * Receiving runs in this order: rate limit, `handshake`, `verify` (with a body-size cap), the inbox
 * row deduplicated on `deliveryId`, a `202`, then a job that calls `toEvents` and emits each event.
 */
export interface IntegrationWebhooks<Events extends IntegrationEvents = IntegrationEvents> {
  /**
   * `endpoint`: a URL and a secret per connection, which the kit makes. `app`: one URL for the
   * integration, signed with the operator's app secret (`appSecretKey`); the organisation is the one
   * whose installation is bound to the account `resolveInstallation` names. Zoom needs `app`.
   */
  readonly mode: IntegrationWebhookMode
  /**
   * `app` mode only: the name of the operator's secret that signs every delivery (a config key in
   * the integration's `shared` contract, like `operatorApp`'s). Never the value.
   */
  readonly appSecretKey?: string
  /** Absent: Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`). */
  readonly verify?: IntegrationWebhookVerifier
  readonly handshake?: IntegrationWebhookHandshake
  /**
   * The vendor's id for a delivery, the same on every retry: the inbox's dedupe key and the events'
   * idempotency key. Required with a provider `verify`; absent with Standard Webhooks, `webhook-id`.
   * Null when the vendor sends none: the kit uses the SHA-256 of the raw body.
   */
  readonly deliveryId?: (request: IntegrationWebhookRequest, payload: unknown) => string | null
  /**
   * The events a verified delivery becomes, each a name in `events` with a payload its contract
   * accepts; none is fine. Runs in the job, not the request, and may call the vendor through
   * `ctx.client`. A throw fails the delivery, with Replay; never put the payload in the message.
   */
  readonly toEvents: (
    payload: unknown,
    ctx: IntegrationWebhookContext
  ) =>
    | readonly IntegrationWebhookEvent<Events>[]
    | Promise<readonly IntegrationWebhookEvent<Events>[]>
  /**
   * `app` mode only, and required there: the vendor's id for the account a verified delivery is
   * about (Zoom's `account_id`), matched to an installation's `externalTenantId`. Null: no account,
   * and the delivery is refused like an unknown one.
   */
  readonly resolveInstallation?: (payload: unknown) => string | null
  /**
   * `endpoint` mode, for a vendor whose subscriptions are made by API and expire (Graph): register
   * the endpoint's URL with the vendor. Called when an endpoint is made; `unsubscribe` is then
   * required, so removing a connection stops the vendor sending.
   */
  readonly subscribe?: (
    ctx: IntegrationWebhookSubscribeContext
  ) => Promise<IntegrationWebhookSubscription>
  /** Extend a subscription before it expires; the hourly cron calls it well ahead. Needs `subscribe`. */
  readonly renew?: (
    ctx: IntegrationWebhookSubscribeContext & { readonly subscriptionId: string }
  ) => Promise<IntegrationWebhookSubscription>
  /** End a subscription at the vendor, best effort, when its endpoint or connection goes. */
  readonly unsubscribe?: (ctx: {
    readonly client: IntegrationClient
    readonly subscriptionId: string
  }) => Promise<void>
}

/**
 * `webhooks: defineWebhooks(events, { mode, toEvents, ... })`: the slot, with `toEvents` typed by
 * the integration's `events` (pass the same object as its `events`), so an undeclared name or a
 * payload its contract refuses does not compile. The declaration keeps the slot untyped: the kit
 * validates each event against its contract when it emits it.
 */
export function defineWebhooks<Events extends IntegrationEvents>(
  _events: Events,
  webhooks: IntegrationWebhooks<Events>
): IntegrationWebhooks {
  // A typed event (`name: 'changed'`) is an untyped one (`name: string`); TypeScript cannot see
  // that through the generic `keyof Events`, so the slot is widened here, once.
  return webhooks as unknown as IntegrationWebhooks
}

/** The event an outbound handler is run for, read back from the event log. */
export interface IntegrationOutboundEvent {
  /** The `plugin_events` row: the id on the delivery row and the span. */
  readonly id: string
  /** The declared event name, such as `shop.order_placed`. */
  readonly name: string
  /** The payload its declaration's contract accepts. */
  readonly payload: unknown
}

/** What an outbound handler is handed beside the event. */
export interface IntegrationOutboundContext {
  /**
   * The connection's client, pinned to `hosts` (and to the admin's address for `target: 'admin'`),
   * acting as the integration's unit. Send only through `client.fetch`.
   */
  readonly client: IntegrationClient
  readonly connectionId: string
  /** The webhook's key, as declared. */
  readonly key: string
  /** The delivery row: the same on every retry, so a target can deduplicate on it. */
  readonly deliveryId: string
}

/**
 * One outbound webhook: the event it follows, its title in plain words, and the handler that sends.
 * The handler shapes the payload in reviewed code and sends it with `ctx.client.fetch`; a throw, or
 * a response the handler throws on, is a failed try. **A handler for an event about a restrictable
 * row runs as the system actor: send no more than the connected party may see.**
 */
export interface IntegrationOutboundWebhook {
  /** The event it follows: a name the app declares (a plugin's, or an integration's `<id>.<name>`). */
  readonly on: string
  /** What an admin sees beside the switch, such as "When an order is placed". */
  readonly title: string
  readonly handler: (
    event: IntegrationOutboundEvent,
    ctx: IntegrationOutboundContext
  ) => Promise<void>
  /**
   * Where it is sent. `hosts` (the default): a host the integration declares. `admin`: the address
   * an admin entered for the installation (`baseUrl`), which the integration must declare. There is
   * one address per installation, not one per webhook. A handler posts to `client.baseUrl`, the URL
   * as entered, or passes a path starting with `/` that is appended to its path.
   */
  readonly target?: IntegrationOutboundTarget
}

/**
 * `outbound: { order_placed: on('shop.order_placed', 'When an order is placed', handler) }`:
 * writes one webhook declaration, so the slot reads as a list of what is sent and when.
 */
export function on(
  event: string,
  title: string,
  handler: IntegrationOutboundWebhook['handler'],
  options: { readonly target?: IntegrationOutboundTarget } = {}
): IntegrationOutboundWebhook {
  return { on: event, title, handler, ...options }
}

/**
 * An integration's ordinary tools, for whoever asks. `client` works only while a tool's `handler` runs. A
 * tool's `approvalCard` runs before anybody approved, so it asks for its own:
 * `await toolCtx(ctx).integrations.client({ integration: '<id>' })`, to read with and nothing else.
 */
export type IntegrationToolBuilder = (
  ctx: AgentToolContext,
  client: IntegrationClient
) => readonly Tool[] | Promise<readonly Tool[]>

/** One product of an integration with ordinary tools (`IntegrationDefinition.products`). */
export interface IntegrationProduct {
  /** Its name under the integration's: "Calendar" of "Microsoft 365". */
  readonly title: string
  /**
   * The scopes it needs, beside `oauth2Auth`'s own: asked for only while it is on. The vendor must name
   * them in its answer exactly as here, or the product counts as not permitted; one it grants and never
   * names (`offline_access`) belongs to `oauth2Auth`.
   */
  readonly scopes?: readonly string[]
  /** What it may do, as plain sentences. */
  readonly permissions?: readonly string[]
  readonly tools: IntegrationToolBuilder
  /** On until an admin says otherwise; `false` starts it off. */
  readonly startsOn?: boolean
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
   * user name, a public host, no fragment) and kept whole, path and query included (a webhook
   * address is a full URL). `by: 'admin'` is the only source; `label` names the field.
   */
  readonly baseUrl?: { readonly by: 'admin'; readonly label: string; readonly help?: string }
  /** One or more ways to connect. */
  readonly auth: readonly IntegrationAuth[]
  /** Who may own a connection: the organisation, one person, or either. */
  readonly ownership: IntegrationOwnership
  /** Several connections per owner (two workspaces), or one. */
  readonly many?: boolean
  /**
   * The vendor's named environments (a sandbox and production on different hosts). A config key
   * picks the one new connections are made in; a connection keeps its own for good, refreshes
   * included, whatever the config says later. Hosts and sign-in addresses go in each; `hosts` is
   * for what they share, usually nothing.
   */
  readonly environments?: IntegrationEnvironments
  /** Validates an installation's `settings` on write. Absent: no settings. */
  readonly settings?: Settings
  /**
   * The settings an admin sees on the integration's page, in this order, each a key of `settings`.
   * Code reads them with `client.settings()`. Absent: no form.
   */
  readonly settingsForm?: readonly IntegrationSettingField[]
  /**
   * Names the account a connection was just made for (its label, the vendor's id for it), called
   * with the new connection's client. Absent or failing: the label is the integration's title.
   */
  readonly identify?: (client: IntegrationClient) => Promise<IntegrationIdentity>
  /**
   * Names the account from the `id_token` the vendor's token endpoint sent with a code sign-in (ask
   * for `openid`), before anything is stored; the token itself is never kept. With it an admin may
   * say which domains' accounts connect (`policy.allowedDomains`): another is refused at the
   * sign-in, and one connected earlier stops being used. A throw is an account with no name, which
   * such a list refuses. Take `domain` from the vendor's own claim for it (Google's `hd`), never
   * from an address: a personal account can have any.
   */
  readonly account?: (input: {
    readonly idToken: string
  }) => IntegrationAccount | Promise<IntegrationAccount>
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
   * blocks the disconnect. `client` is pinned to `hosts` and carries the connection's credential;
   * `app` with `fetch` is for a vendor that has the app itself ask. After `revocationUrl`, when both
   * are set.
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
  readonly events?: IntegrationEvents
  /**
   * Inbound webhooks: how the vendor's deliveries arrive and the `events` they become. Write it
   * with `defineWebhooks(events, {...})` for a typed `toEvents`.
   */
  readonly webhooks?: IntegrationWebhooks
  /**
   * Outbound webhooks, by key: what the app sends to the vendor when an event happens. Declared
   * here and nowhere else; an admin may only turn each on or off (off until they do). Write each
   * with `on(event, title, handler)`.
   */
  readonly outbound?: Readonly<Record<string, IntegrationOutboundWebhook>>
  /**
   * Ordinary tools, built per request; their names get the integration id as a namespace. An admin
   * chooses Always allow, Needs approval or Off for each, and a person for their own account; until
   * then each works as it is written here. Settings reads the list too, with a client that calls
   * nothing: only read while building it, and never call the vendor.
   */
  readonly tools?: IntegrationToolBuilder
  /**
   * In place of `tools`, for a vendor whose products an admin turns on one by one (Calendar, Mail)
   * under one sign-in, by a short key (`calendar`): the sign-in asks for the scopes of those that are
   * on, and one that is off offers no tool. Its tools are named `<id>_<key>_<tool>`.
   */
  readonly products?: Readonly<Record<string, IntegrationProduct>>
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
   * else `ask`. Where the tool starts: an admin may choose otherwise. Code that calls the tool itself (`ctx.integrations.mcp`) never asks.
   */
  readonly approval?: McpToolApproval
  /**
   * With `approval: 'never'`: `ask` has a person approve each call in an agent run, until an admin
   * chooses for the tool. For a server that asks the person itself before most changes but not all: in
   * a run nobody may be watching, so one it does not question must not go through unseen.
   */
  readonly approvalInRuns?: 'ask'
  /**
   * It only reads, so Settings can say so before anyone has connected and the server been asked. Shown,
   * never trusted: a call goes by what the server lists.
   */
  readonly reads?: true
  /** As a tool's own (`Tool.alwaysAllowWarning`): what to read before choosing Always allow for it. */
  readonly alwaysAllowWarning?: string
  /** Where the model is offered it; absent: chat and agent runs (never the app's own `/mcp`). */
  readonly surfaces?: readonly ToolSurface[]
}

/** The MCP half of a declared MCP integration, as `defineIntegration` stores it. */
export interface McpIntegrationSpec {
  /** The server's fixed address (https, its host on `hosts`); absent with `baseUrl`. */
  readonly url?: string
  /** With `baseUrl`: the server's path under the admin's address (`/mcp`). */
  readonly path?: string
  /** With `servers`, every server's tools, each named `<server>.<tool>` (`mcp-servers.ts`). */
  readonly tools: readonly McpIntegrationTool[]
  readonly servers?: Readonly<Record<string, Omit<McpIntegrationServer, 'tools'>>>
}

/** One of several MCP servers of a vendor behind one sign-in: a product an admin turns on or off. */
export interface McpIntegrationServer {
  /** Its name under the integration's: "Calendar" of "Google" is spoken of as "Google Calendar". */
  readonly title: string
  /** Its address (https, its host on `hosts`). */
  readonly url: string
  /** The scopes it needs, beside `oauth2Auth`'s own: asked for only while it is on. */
  readonly scopes?: readonly string[]
  /** What it may do, as plain sentences. */
  readonly permissions?: readonly string[]
  readonly tools: readonly McpIntegrationTool[]
  /** On until an admin says otherwise; `false` starts it off. */
  readonly startsOn?: boolean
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
  extends Omit<IntegrationDefinition<Settings>, 'tools' | 'products' | 'health' | 'kind' | 'mcp'> {
  readonly kind: 'mcp'
  /** The server's address (https, its host on `hosts`); or `baseUrl` with `path`. */
  readonly url?: string
  /** With `baseUrl`: the server's path under the admin's address; default `/`. */
  readonly path?: string
  /** The server's tools the app uses; with `servers`, each server has its own. */
  readonly tools?: readonly McpIntegrationTool[]
  /**
   * Several servers behind one sign-in, by key (`calendar`), instead of `url` and `tools`: a person
   * connects once, and an admin turns each on or off. The model calls a tool
   * `<id>_<server>_<tool>`, code reaches a server with `ctx.integrations.mcp('<id>/<server>')`. One
   * that fails, or whose permission a person did not give, never takes the others with it.
   */
  readonly servers?: Readonly<Record<string, McpIntegrationServer>>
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
  return placementProblems(def, declarationProblems)
}

/** The problems of a declaration with one place: an ordinary one, or one of its places. */
function declarationProblems(def: IntegrationDefinition): string[] {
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
  if (def.account && !def.auth.some(a => a.kind === 'oauth2' && a.flows.includes('auth_code'))) {
    problems.push('account needs an oauth2Auth with the auth_code flow, whose id_token names it')
  }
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
  if (def.webhooks) problems.push(...webhookProblems(def.webhooks, def))
  if (def.outbound) problems.push(...outboundProblems(def.outbound, def))
  problems.push(...nativeProductProblems(def))
  if (def.kind === 'mcp' || def.mcp) problems.push(...mcpProblems(def))
  return problems
}

/** Every problem with an `outbound` slot that needs no knowledge of the app's events. */
function outboundProblems(
  outbound: Readonly<Record<string, IntegrationOutboundWebhook>>,
  def: IntegrationDefinition
): string[] {
  const problems: string[] = []
  const seen = new Map<string, string>()
  for (const [key, hook] of Object.entries(outbound)) {
    if (!INTEGRATION_OUTBOUND_KEY_PATTERN.test(key)) {
      problems.push(`outbound key "${key}" is not a valid key: lower case, "_" or "-" inside`)
    }
    // `order-placed` and `order_placed` would be two switches that read as one.
    const folded = key.replaceAll('-', '_')
    const clash = seen.get(folded)
    if (clash !== undefined) problems.push(`outbound keys "${clash}" and "${key}" are the same key`)
    else seen.set(folded, key)
    if (!hook || typeof hook !== 'object') {
      problems.push(`outbound ${key} is not a declaration: write it with on(event, title, handler)`)
      continue
    }
    if (typeof hook.on !== 'string' || !hook.on.trim())
      problems.push(`outbound ${key} needs an event`)
    if (typeof hook.title !== 'string' || !hook.title.trim()) {
      problems.push(`outbound ${key} needs a title, the words an admin sees beside its switch`)
    }
    if (typeof hook.handler !== 'function') problems.push(`outbound ${key} needs a handler`)
    const target = hook.target ?? 'hosts'
    if (!(INTEGRATION_OUTBOUND_TARGETS as readonly string[]).includes(target)) {
      problems.push(`outbound ${key} target "${String(target)}" is not hosts or admin`)
    } else if (target !== 'hosts' && !def.baseUrl) {
      problems.push(
        `outbound ${key} sends to the admin's address, and the integration declares no baseUrl`
      )
    } else if (target === 'hosts' && def.hosts.length === 0) {
      problems.push(`outbound ${key} sends to hosts, and the integration declares none`)
    }
  }
  return problems
}

/**
 * The outbound webhooks that follow an event the app does not declare: the other half of the
 * declaration's check, which needs the app's events (`isEvent`), so the registry runs it.
 */
export function outboundEventProblems(
  def: IntegrationDefinition,
  isEvent: (name: string) => boolean
): string[] {
  return Object.entries(def.outbound ?? {})
    .filter(([, hook]) => typeof hook?.on === 'string' && hook.on.trim() && !isEvent(hook.on))
    .map(([key, hook]) => `outbound ${key} follows "${hook.on}", an event the app does not declare`)
}

/** A config key naming a secret: the shape `operatorApp`'s keys take. */
const SECRET_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/

/** Every problem with a `webhooks` slot. */
function webhookProblems(hooks: IntegrationWebhooks, def: IntegrationDefinition): string[] {
  const problems: string[] = []
  const fn = (value: unknown) => typeof value === 'function'
  if (!(INTEGRATION_WEBHOOK_MODES as readonly string[]).includes(hooks.mode)) {
    problems.push(`webhooks mode "${String(hooks.mode)}" is not endpoint or app`)
  }
  if (Object.keys(def.events ?? {}).length === 0) {
    problems.push('webhooks needs events: declare the events toEvents emits')
  }
  if (!fn(hooks.toEvents)) problems.push('webhooks needs toEvents')
  for (const key of [
    'verify',
    'handshake',
    'deliveryId',
    'resolveInstallation',
    'subscribe',
    'renew',
    'unsubscribe',
  ] as const) {
    if (hooks[key] !== undefined && !fn(hooks[key]))
      problems.push(`webhooks ${key} is not a function`)
  }
  if (hooks.verify && !hooks.deliveryId) {
    problems.push('webhooks with its own verify needs deliveryId (Standard Webhooks alone has one)')
  }
  if (hooks.mode === 'app') {
    if (!hooks.resolveInstallation) {
      problems.push('webhooks mode app needs resolveInstallation, to find the organisation')
    }
    if (!hooks.appSecretKey || !SECRET_KEY_PATTERN.test(hooks.appSecretKey)) {
      problems.push(
        "webhooks mode app needs appSecretKey, the name of the operator's signing secret"
      )
    }
    if (hooks.subscribe || hooks.renew || hooks.unsubscribe) {
      problems.push(
        'webhooks mode app takes no subscribe, renew or unsubscribe: the operator registers the app once'
      )
    }
  }
  if (hooks.mode === 'endpoint') {
    if (hooks.resolveInstallation) {
      problems.push(
        'webhooks mode endpoint takes no resolveInstallation: the endpoint names the connection'
      )
    }
    if (hooks.appSecretKey) {
      problems.push(
        'webhooks mode endpoint takes no appSecretKey: each endpoint has its own secret'
      )
    }
  }
  if ((hooks.renew || hooks.unsubscribe) && !hooks.subscribe) {
    problems.push('webhooks renew and unsubscribe need subscribe')
  }
  if (hooks.subscribe && !hooks.unsubscribe) {
    problems.push(
      'webhooks subscribe needs unsubscribe, so removing a connection stops the vendor sending'
    )
  }
  return problems
}

/** An MCP tool name as MCP allows it. */
const MCP_TOOL = /^[A-Za-z0-9_.-]{1,128}$/

function mcpProblems(def: IntegrationDefinition): string[] {
  const problems: string[] = []
  const spec = def.mcp
  if (def.kind !== 'mcp' || !spec) return ['an MCP integration is declared with kind: "mcp"']
  if (def.tools || def.products || def.health) {
    problems.push(
      'an MCP integration takes its tools and health from the server: no tools(), products or health'
    )
  }
  if (spec.servers) problems.push(...mcpServersProblems(def, spec))
  if (spec.url && def.baseUrl) problems.push('an MCP integration takes url or baseUrl, not both')
  if (!spec.url && !def.baseUrl && !spec.servers)
    problems.push('an MCP integration needs url or baseUrl')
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

const MCP_SERVER_KEY = /^[a-z][a-z0-9]{0,23}$/

/** Scopes a vendor grants and never names in its answer, so a product could never see them granted. */
const NEVER_RETURNED_SCOPES: ReadonlySet<string> = new Set(['offline_access'])

/** What a set of products or servers is checked for alike. */
function productProblems(
  def: IntegrationDefinition,
  what: 'server' | 'product',
  entries: Readonly<Record<string, { title: string; scopes?: readonly string[] }>>
): string[] {
  const problems: string[] = []
  if (Object.keys(entries).length === 0) problems.push(`${what}s is empty`)
  const oauth = def.auth.some(a => a.kind === 'oauth2')
  for (const [key, entry] of Object.entries(entries)) {
    if (!MCP_SERVER_KEY.test(key)) problems.push(`${what} "${key}" is not a key (a-z, 0-9)`)
    if (!entry.title.trim()) problems.push(`${what} "${key}" has no title`)
    if (entry.scopes?.length && !oauth)
      problems.push(`${what} "${key}" has scopes but no oauth2Auth`)
  }
  return problems
}

function nativeProductProblems(def: IntegrationDefinition): string[] {
  if (!def.products) return []
  const problems = productProblems(def, 'product', def.products)
  if (def.tools) problems.push('an integration takes products, or tools, not both')
  for (const [key, { scopes = [] }] of Object.entries(def.products)) {
    for (const scope of scopes.filter(s => NEVER_RETURNED_SCOPES.has(s))) {
      problems.push(
        `product "${key}" asks for ${scope}, which no vendor names in its answer: put it on oauth2Auth`
      )
    }
  }
  return problems
}

function mcpServersProblems(def: IntegrationDefinition, spec: McpIntegrationSpec): string[] {
  const problems: string[] = []
  const servers = Object.entries(spec.servers ?? {})
  if (spec.url || spec.path !== undefined || def.baseUrl) {
    problems.push('an MCP integration takes servers, or its one address, not both')
  }
  problems.push(...productProblems(def, 'server', spec.servers ?? {}))
  if (def.auth.some(a => a.kind === 'oauth2' && a.discover)) {
    problems.push('servers share one declared sign-in: discover is for one server')
  }
  for (const [key, server] of servers) {
    const host = hostOf(server.url)
    if (!host) problems.push(`server "${key}" url is not an https URL`)
    else if (!def.hosts.includes(host)) {
      problems.push(`server "${key}" url host "${host}" is not in hosts`)
    }
    if (!spec.tools.some(t => t.name.startsWith(`${key}.`))) {
      problems.push(`server "${key}" names no tools`)
    }
  }
  for (const tool of spec.tools) {
    // The model's name is cut at 64 (`mcp-tool-shape.ts`): cut, two tools could become one.
    if (`${def.id}_${tool.name}`.length > 64)
      problems.push(`tool "${tool.name}" has too long a name`)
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
          const { url, path, servers, ...declared } = def as McpIntegrationDeclaration<Settings>
          const { tools: own = [], ...rest } = declared
          const tools = [
            ...own,
            ...Object.entries(servers ?? {}).flatMap(([key, server]) =>
              server.tools.map(t => ({ ...t, name: `${key}.${t.name}` }))
            ),
          ]
          return {
            ...rest,
            kind: 'mcp' as const,
            mcp: Object.freeze({
              ...(url !== undefined && { url }),
              ...(path !== undefined && { path }),
              tools: Object.freeze(tools.map(t => Object.freeze({ ...t }))),
              ...(servers && {
                servers: Object.freeze(
                  Object.fromEntries(
                    Object.entries(servers).map(([key, { tools: _, ...server }]) => [
                      key,
                      Object.freeze(server),
                    ])
                  )
                ),
              }),
            }),
          }
        })()
      : (def as IntegrationDefinition<Settings>)
  const problems = integrationProblems(normal)
  if (problems.length > 0) throw new IntegrationDefinitionError(def.id, problems)
  return Object.freeze({ ...normal })
}
