/**
 * How a declared MCP integration (`oauth2Auth({ discover: true })`) signs in: exactly as an
 * admin-added server does (`mcp-connect.ts`), without a declared endpoint.
 *
 * - **Discovery** (`mcp-oauth.ts`: RFC 9728, then RFC 8414, every URL guarded) from the server's own
 *   address, asked again at the sign-in, at the callback and at every refresh, never kept: what a
 *   later answer may change is bounded by the issuer the grant was made with. A grant stores its
 *   issuer beside the tokens, and a refresh that finds another issuer flags the connection
 *   `needs_reconnect` and sends the token nowhere.
 * - **The app is known by its own client metadata document** (`mcpClientMetadataUrl`), a public
 *   client with PKCE S256. There is no registration here: a server that takes no metadata document,
 *   or an app address that cannot be one (a local http `APP_URL`), is "no sign-in this app can use".
 * - **The resource indicator** (RFC 8707) is the server's own identifier, on the authorization and
 *   every token request; the token requests are pinned to the token endpoint's host.
 */
import type { IntegrationsConfig } from '../config'
import type { IntegrationDefinition, OAuth2Auth } from '../define'
import { mcpClientMetadataUrl, mcpClientMetadataUsable } from '../mcp'
import { IntegrationError } from './errors'
import { declaredMcpUrl, isDeclaredMcp } from './mcp-declared'
import { discoverMcpOAuth, type McpOAuthDiscovery, McpOAuthError } from './mcp-oauth'

/** Does this declaration sign in by discovery? */
export function discoversOAuth(oauth: OAuth2Auth | undefined): boolean {
  return oauth?.discover === true
}

/** What discovery found and the app's identity to the authorization server it found. */
export interface DeclaredOAuth {
  readonly discovery: McpOAuthDiscovery
  readonly clientId: string
}

/**
 * Discover the sign-in of `definition`'s server (`baseUrl` is the installation's address, for a
 * per-organisation server). `sign_in_unavailable` when nothing usable is found or the server cannot
 * know the app by its metadata document; the server's own words are never kept.
 */
export async function discoverDeclaredOAuth(
  env: { readonly cfg: Pick<IntegrationsConfig, 'APP_URL'>; readonly fetch?: typeof fetch },
  definition: IntegrationDefinition,
  baseUrl: string | null,
  now: Date
): Promise<DeclaredOAuth> {
  if (!isDeclaredMcp(definition)) {
    throw new IntegrationError('credential_missing', 'This integration has no MCP server')
  }
  let discovery: McpOAuthDiscovery
  try {
    discovery = await discoverMcpOAuth(env.fetch ?? fetch, declaredMcpUrl(definition, baseUrl), now)
  } catch (error) {
    if (error instanceof McpOAuthError) {
      throw new IntegrationError('sign_in_unavailable', `${definition.title} has no usable sign-in`)
    }
    throw error
  }
  if (discovery.clientIdMetadataDocument && !mcpClientMetadataUsable(env.cfg)) {
    throw new IntegrationError('sign_in_needs_public_address', 'The app has no public address')
  }
  if (!discovery.clientIdMetadataDocument) {
    throw new IntegrationError(
      'sign_in_unavailable',
      `${definition.title} cannot know this app by its metadata document`
    )
  }
  return { discovery, clientId: mcpClientMetadataUrl(env.cfg) }
}
