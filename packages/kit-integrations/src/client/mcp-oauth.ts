/**
 * How the app learns to sign in to a remote MCP server that takes OAuth, pure of the database:
 *
 * 1. **Protected-resource metadata (RFC 9728).** An unauthenticated request (a modern
 *    `server/discover`, else a legacy `initialize`) is answered 401 with
 *    `WWW-Authenticate: Bearer resource_metadata="…"`; else the well-known URLs on the server's own
 *    origin (`/.well-known/oauth-protected-resource<path>`, then the root). It names the resource
 *    (the RFC 8707 indicator every grant carries) and its authorization server.
 * 2. **Authorization-server metadata (RFC 8414**, then OpenID discovery): the endpoints, whether it
 *    takes a client metadata document as a client id, whether it names itself on the redirect (RFC
 *    9207), and PKCE S256, which is required. The document must name exactly the issuer it was
 *    fetched for, or it is not used.
 * 3. **Dynamic client registration (RFC 7591)**, deprecated by MCP 2026-07-28 and kept for an
 *    authorization server that takes no metadata document but advertises a registration endpoint
 *    (`registerMcpClient`), with the `application_type` OpenID registration expects. A registered
 *    client belongs to the issuer that registered it: they are kept per issuer
 *    (`registeredClientFor`) and never offered to another.
 * 4. **The redirect back** (`authorizationResponseIssuerOk`): RFC 9207's `iss`, compared as a plain
 *    string with the issuer recorded when the sign-in started, before the code goes anywhere.
 *
 * **Every URL is guarded.** The resource metadata must be on the MCP server's own host. A host
 * other than the server's is allowed only as the authorization server and the endpoints its
 * metadata declares, each an https URL on the default port, with no user name, query or fragment,
 * on a public host (`publicHttpsUrlProblem`). What was found is stored on the server row and the
 * token requests are pinned to the token endpoint's host from then on: a later answer cannot move
 * them. No redirect is followed, every fetch has a deadline and a size cap, and an error is a fixed
 * sentence, never the server's text.
 */

import { publicHttpsUrlProblem } from '@rocketflare/kit-contracts/integrations'

/** What discovery found: everything the sign-in and every refresh are pinned to. */
export interface McpOAuthDiscovery {
  /** The RFC 8707 resource indicator: the protected resource's own identifier. */
  readonly resource: string
  readonly issuer: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly revocationEndpoint: string | null
  readonly registrationEndpoint: string | null
  /** What to ask for: the challenge's `scope`, else the resource's `scopes_supported`. */
  readonly scopes: readonly string[]
  /** The server takes a client metadata document URL as a client id. */
  readonly clientIdMetadataDocument: boolean
  /**
   * The server says it names itself on the redirect back (RFC 9207
   * `authorization_response_iss_parameter_supported`): a redirect without `iss` is then refused.
   * Absent on a discovery stored before it was read, which counts as false.
   */
  readonly issParameterSupported?: boolean
  readonly discoveredAt: string
}

/** A client the authorization server registered for the app (RFC 7591). Sealed at rest. */
export interface McpRegisteredClient {
  readonly issuer: string
  readonly clientId: string
  readonly clientSecret: string | null
}

export type McpOAuthErrorCode =
  /** The server answered, and nothing usable was found. */
  | 'discovery_failed'
  /** The server's address did not answer at all (no such host, refused, timed out). */
  | 'unreachable'
  /** Something was found that the guard refuses: a host, a scheme, an issuer that does not match. */
  | 'discovery_refused'
  /** The server takes neither a metadata document nor a registration. */
  | 'no_client_identity'
  | 'registration_failed'

export class McpOAuthError extends Error {
  constructor(
    readonly code: McpOAuthErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'McpOAuthError'
  }
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export const MCP_DISCOVERY_TIMEOUT_MS = 10_000
export const MCP_DISCOVERY_MAX_BYTES = 64 * 1024

/** `value` as a URL the guard admits (https, default port, public host, no user, query or fragment), or null. */
export function guardedUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  if (publicHttpsUrlProblem(value) !== null) return null
  const url = new URL(value)
  if (url.search || url.hash) return null
  return url
}

function refused(): never {
  throw new McpOAuthError(
    'discovery_refused',
    'The server pointed its sign-in somewhere not allowed'
  )
}

async function readBody(response: Response, max: number): Promise<string | null> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

/** GET a JSON document from a guarded URL; null when it is not there or not usable. */
async function getJson(fetchImpl: FetchLike, url: URL): Promise<Record<string, unknown> | null> {
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(MCP_DISCOVERY_TIMEOUT_MS),
    })
  } catch {
    return null
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const type = (response.headers.get('content-type') ?? '').toLowerCase()
  if (!/^application\/([a-z0-9.+-]*\+)?json\b/.test(type)) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const text = await readBody(response, MCP_DISCOVERY_MAX_BYTES)
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** The parameters of a `WWW-Authenticate: Bearer k="v", …` challenge. */
export function bearerChallenge(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header || !/^\s*bearer\b/i.test(header)) return out
  const re = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g
  for (const match of header.replace(/^\s*bearer\s*/i, '').matchAll(re)) {
    const key = match[1]?.toLowerCase()
    if (key) out[key] = (match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1')
  }
  return out
}

/**
 * The challenge an unauthenticated request gets, or an empty one: a modern `server/discover`
 * first, then a legacy `initialize` for a server that answers the first with anything but a 401.
 */
async function challengeOf(fetchImpl: FetchLike, server: URL): Promise<Record<string, string>> {
  const probes: { headers: Record<string, string>; body: unknown }[] = [
    {
      headers: {
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'server/discover',
      },
      body: {
        jsonrpc: '2.0',
        id: 0,
        method: 'server/discover',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'integrations-client', version: '1' },
          },
        },
      },
    },
    {
      headers: {},
      body: {
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'integrations-client', version: '1' },
        },
      },
    },
  ]
  let answered = false
  for (const probe of probes) {
    try {
      const response = await fetchImpl(server, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...probe.headers,
        },
        body: JSON.stringify(probe.body),
        redirect: 'manual',
        signal: AbortSignal.timeout(MCP_DISCOVERY_TIMEOUT_MS),
      })
      answered = true
      await response.body?.cancel().catch(() => {})
      if (response.status === 401) return bearerChallenge(response.headers.get('www-authenticate'))
      // A server that answers at all without a 401 will not challenge the other era either.
      if (response.status < 400 || response.status >= 500) return {}
    } catch {
      if (!answered) throw new McpOAuthError('unreachable', 'The server could not be reached')
      return {}
    }
  }
  return {}
}

const trimSlash = (path: string) => path.replace(/\/+$/, '')

/** The resource metadata, from the challenge's URL or the well-known ones, on the server's host. */
async function resourceMetadata(
  fetchImpl: FetchLike,
  server: URL,
  challenge: Record<string, string>
): Promise<Record<string, unknown>> {
  const candidates: URL[] = []
  if (challenge.resource_metadata) {
    const named = guardedUrl(challenge.resource_metadata)
    // Only the server itself may say where its metadata is.
    if (!named || named.host !== server.host) refused()
    candidates.push(named)
  }
  const path = trimSlash(server.pathname)
  if (path) candidates.push(new URL(`/.well-known/oauth-protected-resource${path}`, server.origin))
  candidates.push(new URL('/.well-known/oauth-protected-resource', server.origin))
  for (const url of candidates) {
    const doc = await getJson(fetchImpl, url)
    if (doc) return doc
  }
  throw new McpOAuthError('discovery_failed', 'The server does not say how to sign in to it')
}

/** RFC 8414's and OpenID's well-known URLs for an issuer, in the order the MCP spec tries them. */
function metadataUrls(issuer: URL): URL[] {
  const path = trimSlash(issuer.pathname)
  if (!path) {
    return [
      new URL('/.well-known/oauth-authorization-server', issuer.origin),
      new URL('/.well-known/openid-configuration', issuer.origin),
    ]
  }
  return [
    new URL(`/.well-known/oauth-authorization-server${path}`, issuer.origin),
    new URL(`/.well-known/openid-configuration${path}`, issuer.origin),
    new URL(`${path}/.well-known/openid-configuration`, issuer.origin),
  ]
}

function strings(value: unknown, max = 50): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.length <= 200).slice(0, max)
    : []
}

/**
 * Discover how to sign in to the MCP server at `serverUrl`: its resource metadata, then its
 * authorization server's. Throws `McpOAuthError`; never follows a redirect.
 */
export async function discoverMcpOAuth(
  fetchImpl: FetchLike,
  serverUrl: string,
  now: Date = new Date()
): Promise<McpOAuthDiscovery> {
  const server = guardedUrl(serverUrl)
  if (!server) refused()
  const challenge = await challengeOf(fetchImpl, server)
  const prm = await resourceMetadata(fetchImpl, server, challenge)

  // The resource is the server, or a path above it on the same origin (RFC 9728 §3.3).
  const resource = guardedUrl(prm.resource)
  if (!resource || resource.origin !== server.origin) refused()
  const resourcePath = trimSlash(resource.pathname)
  const serverPath = trimSlash(server.pathname)
  if (resourcePath && serverPath !== resourcePath && !serverPath.startsWith(`${resourcePath}/`)) {
    refused()
  }

  const servers = strings(prm.authorization_servers)
  if (servers.length === 0) {
    throw new McpOAuthError('discovery_failed', 'The server names no authorization server')
  }
  const issuer = servers[0] as string
  const issuerUrl = guardedUrl(issuer)
  if (!issuerUrl) refused()

  let asMeta: Record<string, unknown> | null = null
  for (const url of metadataUrls(issuerUrl)) {
    asMeta = await getJson(fetchImpl, url)
    if (asMeta) break
  }
  if (!asMeta) {
    throw new McpOAuthError('discovery_failed', 'The authorization server does not describe itself')
  }
  // RFC 8414 §3.3: the document must name, identically, the issuer it was fetched for.
  if (asMeta.issuer !== issuer) refused()
  const authorize = guardedUrl(asMeta.authorization_endpoint)
  const token = guardedUrl(asMeta.token_endpoint)
  if (!authorize || !token) refused()
  const optional = (value: unknown): string | null => {
    if (value === undefined || value === null) return null
    const url = guardedUrl(value)
    if (!url) refused()
    return url.href
  }
  const revocation = optional(asMeta.revocation_endpoint)
  const registration = optional(asMeta.registration_endpoint)
  if (!strings(asMeta.code_challenge_methods_supported).includes('S256')) {
    throw new McpOAuthError('discovery_refused', 'The authorization server does not support PKCE')
  }
  const challengeScopes = challenge.scope ? challenge.scope.split(/\s+/).filter(Boolean) : []
  return {
    // Exactly as the server named it: the authorization server compares it as a string.
    resource: prm.resource as string,
    issuer,
    authorizationEndpoint: authorize.href,
    tokenEndpoint: token.href,
    revocationEndpoint: revocation,
    registrationEndpoint: registration,
    scopes: challengeScopes.length > 0 ? challengeScopes : strings(prm.scopes_supported),
    clientIdMetadataDocument: asMeta.client_id_metadata_document_supported === true,
    issParameterSupported: asMeta.authorization_response_iss_parameter_supported === true,
    discoveredAt: now.toISOString(),
  }
}

/**
 * Register the app with an authorization server that requires it (RFC 7591): a public client by
 * the code flow with PKCE, redirected only to the app's own callback. `application_type` is `web`
 * for an app on a public host, `native` for one on `localhost` (OpenID registration, which MCP
 * 2026-07-28 requires a client to send).
 */
export async function registerMcpClient(
  fetchImpl: FetchLike,
  discovery: Pick<McpOAuthDiscovery, 'registrationEndpoint' | 'issuer'>,
  client: { readonly name: string; readonly uri: string; readonly redirectUri: string }
): Promise<McpRegisteredClient> {
  const endpoint = guardedUrl(discovery.registrationEndpoint)
  if (!endpoint) {
    throw new McpOAuthError('no_client_identity', 'The server offers no way to identify the app')
  }
  let response: Response
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: client.name,
        client_uri: client.uri,
        redirect_uris: [client.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: applicationType(client.redirectUri),
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(MCP_DISCOVERY_TIMEOUT_MS),
    })
  } catch {
    throw new McpOAuthError('registration_failed', 'The server could not register the app')
  }
  const text = response.ok ? await readBody(response, MCP_DISCOVERY_MAX_BYTES) : null
  if (!response.ok) await response.body?.cancel().catch(() => {})
  let doc: Record<string, unknown> = {}
  try {
    doc = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    // refused below
  }
  if (typeof doc.client_id !== 'string' || !doc.client_id || doc.client_id.length > 500) {
    throw new McpOAuthError('registration_failed', 'The server could not register the app')
  }
  return {
    issuer: discovery.issuer,
    clientId: doc.client_id,
    clientSecret:
      typeof doc.client_secret === 'string' && doc.client_secret ? doc.client_secret : null,
  }
}

/** `native` for a redirect to this machine (a local app), else `web`. */
export function applicationType(redirectUri: string): 'native' | 'web' {
  try {
    const host = new URL(redirectUri).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' ? 'native' : 'web'
  } catch {
    return 'web'
  }
}

/**
 * The clients registrations gave the app, as they are sealed on the server row: one per issuer,
 * newest last, at most `MCP_REGISTERED_CLIENTS_KEPT`. Reads the earlier one-client shape too.
 */
export const MCP_REGISTERED_CLIENTS_KEPT = 5

export function registeredClients(stored: unknown): McpRegisteredClient[] {
  const valid = (c: unknown): c is McpRegisteredClient =>
    !!c &&
    typeof c === 'object' &&
    typeof (c as McpRegisteredClient).issuer === 'string' &&
    typeof (c as McpRegisteredClient).clientId === 'string'
  if (valid(stored)) return [stored]
  const list = (stored as { clients?: unknown } | null)?.clients
  return Array.isArray(list) ? list.filter(valid) : []
}

/** The client registered with `issuer`, and only that issuer: never another's (MCP 2026-07-28). */
export function registeredClientFor(stored: unknown, issuer: string): McpRegisteredClient | null {
  return registeredClients(stored).find(c => c.issuer === issuer) ?? null
}

/** `stored` with `client` as its issuer's, the oldest dropped past the cap. */
export function withRegisteredClient(
  stored: unknown,
  client: McpRegisteredClient
): { clients: McpRegisteredClient[] } {
  const others = registeredClients(stored).filter(c => c.issuer !== client.issuer)
  return { clients: [...others, client].slice(-MCP_REGISTERED_CLIENTS_KEPT) }
}

/**
 * RFC 9207 §2.4 as MCP 2026-07-28 applies it, before the code is sent anywhere: a present `iss`
 * must equal the issuer recorded when the sign-in started, as a plain string with no
 * normalisation; an absent one is refused only when the server said it sends one.
 */
export function authorizationResponseIssuerOk(
  iss: string | undefined,
  expected: { readonly issuer: string; readonly issParameterSupported?: boolean }
): boolean {
  if (iss === undefined) return expected.issParameterSupported !== true
  return iss === expected.issuer
}
