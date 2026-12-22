/**
 * Connecting to a remote MCP server: the organisation (an admin) or a person, by the server's sign-in.
 *
 * - **None**: a connection with no credential, at once.
 * - **API key**: sealed in the vault (`apiKey`), then `initialize` with it; a key the server refuses
 *   never becomes a connection (422 `credential_refused`), and a reconnect it refuses is left
 *   `needs_reconnect`.
 * - **OAuth 2.1** (`startMcpConnectionAs` → the server's sign-in → `completeMcpConnectAs`):
 *   discovery (`client/mcp-oauth.ts`: RFC 9728, then RFC 8414, every URL guarded), stored on the
 *   server row so every later refresh is pinned to what was found. **The app's client id is its own
 *   metadata document** (`mcpClientMetadata`, a public URL); a registration (RFC 7591) only when the
 *   server takes no document (or the app's address cannot be one: a local http `APP_URL`) and
 *   advertises a registration endpoint, the client it gives sealed on the server row. PKCE S256,
 *   and the RFC 8707 `resource` on the authorization and every token request. The state is the
 *   foundation's (`connect.ts`: signed, ten minutes, bound to organisation, person and
 *   installation, the verifier sealed inside), and the callback is the foundation's too
 *   (`callback.ts`), which hands an MCP state here.
 *
 * The callback asks everything again: the same person in the same organisation, the server still
 * usable under the policy, the ability to connect. Nothing here returns a token, a key or the
 * verifier, and a failure says what to do, never what the server said.
 */
import type {
  IntegrationConnection,
  StartIntegrationConnectionResponse,
  StartIntegrationMcpConnectionRequest,
} from '@rocketflare/kit-contracts/integrations'
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import { isSameOriginPath } from '@rocketflare/kit-contracts/plugins/api'
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@rocketflare/kit-core/http/errors'
import { openSecret, sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq } from 'drizzle-orm'
import type { ClientEnv } from './client/env'
import { IntegrationError, OAuthGrantError } from './client/errors'
import {
  discoverMcpOAuth,
  type McpOAuthDiscovery,
  McpOAuthError,
  type McpRegisteredClient,
  registerMcpClient,
} from './client/mcp-oauth'
import { authorizationUrl, pkcePair, requestToken, type TokenGrant } from './client/oauth'
import { connectAad, readConnectState, signConnectState, storeGrant } from './connect'
import {
  admitIntegrations,
  type ConnectionRow,
  type IntegrationsScope,
  loadConnectionFor,
  recordConnectionActivity,
  tenantOf,
  toConnection,
} from './connections'
import { deleteCredentials, mcpOAuthClientAad, putCredential } from './internal/credentials'
import {
  assertMayConnectMcp,
  createMcpConnection,
  credentialRefused,
  ensureMcpInstallation,
  listToolsOnFirstConnection,
  loadUsableMcpServer,
  MCP_API_KEY_FIELD,
  type McpServerRow,
  mcpClientMetadataUrl,
  mcpClientMetadataUsable,
  mcpOAuthApp,
  mcpRedirectUri,
  mcpSessionFor,
} from './mcp'
import { integrationConnections, integrationMcpServers } from './schema'

function envOf(scope: IntegrationsScope): ClientEnv {
  return { ...scope.client, db: scope.db, cfg: scope.cfg, units: scope.units }
}

const SIGN_IN_UNAVAILABLE = (title: string) =>
  new ApiError(
    502,
    `${title} does not offer a sign-in this app can use. Ask its provider, or use an API key.`,
    'mcp_sign_in_unavailable'
  )

/** The connection `connectionId` to renew: the caller may change it, and it is this server's and owner's. */
async function reconnectTarget(
  scope: IntegrationsScope,
  server: McpServerRow,
  owner: 'org' | 'user',
  connectionId: string | undefined
): Promise<ConnectionRow | null> {
  if (!connectionId) return null
  const row = await loadConnectionFor(scope, connectionId, 'update')
  if (row.mcpServerId !== server.id || row.ownerType !== owner) {
    throw new NotFoundError('Not found: connection')
  }
  return row
}

/** Replace a connection's credentials and clear its problem. */
async function renew(
  scope: IntegrationsScope,
  row: ConnectionRow,
  store: (ids: { tenantId: string; connectionId: string }) => Promise<void>
): Promise<ConnectionRow> {
  const { db } = scope
  const ids = { tenantId: row.tenantId, connectionId: row.id }
  await deleteCredentials(db, ids)
  await store(ids)
  const [updated] = await db
    .update(integrationConnections)
    .set({ state: 'healthy', lastProblem: null })
    .where(
      and(eq(integrationConnections.tenantId, row.tenantId), eq(integrationConnections.id, row.id))
    )
    .returning()
  recordConnectionActivity(scope, 'integration.connected', updated ?? row)
  return updated ?? row
}

/** `initialize` with the connection's credential: whether the server refused it. */
async function refusedBy(
  scope: IntegrationsScope,
  server: McpServerRow,
  row: ConnectionRow
): Promise<boolean> {
  try {
    await mcpSessionFor(envOf(scope), server, row, {
      actor: actorOfAuth(scope.auth),
      userId: scope.auth.user.id,
      actingAs: 'person',
    }).initialize()
    return false
  } catch (error) {
    return credentialRefused(error)
  }
}

/**
 * The client identity an OAuth server will know the app by, and the discovery to keep. The app's
 * metadata document where the server takes one (and the app's address can be one); else a
 * registration, reused while the issuer is the same; else none.
 */
async function clientIdentity(
  scope: IntegrationsScope,
  server: McpServerRow,
  discovery: McpOAuthDiscovery
): Promise<{ clientId: string; sealed: string | null }> {
  const { cfg } = scope
  if (discovery.clientIdMetadataDocument && mcpClientMetadataUsable(cfg)) {
    return { clientId: mcpClientMetadataUrl(cfg), sealed: null }
  }
  if (!discovery.registrationEndpoint) throw SIGN_IN_UNAVAILABLE(server.title)
  if (server.oauthClientEnc && server.oauth?.issuer === discovery.issuer) {
    const app = await mcpOAuthApp(cfg, server)
    return { clientId: app.clientId, sealed: server.oauthClientEnc }
  }
  let registered: McpRegisteredClient
  try {
    registered = await registerMcpClient(scope.client?.fetch ?? fetch, discovery, {
      name: cfg.APP_NAME,
      uri: new URL('/', cfg.APP_URL).toString(),
      redirectUri: mcpRedirectUri(cfg),
    })
  } catch (error) {
    if (error instanceof McpOAuthError) throw SIGN_IN_UNAVAILABLE(server.title)
    throw error
  }
  const sealed = await sealSecret(cfg, JSON.stringify(registered), {
    aad: mcpOAuthClientAad(server.id),
  })
  return { clientId: registered.clientId, sealed }
}

/**
 * `POST /api/integrations/mcp/servers/:id/connections`: connect `owner` to a server the caller may
 * use. An API key or no sign-in connects at once; OAuth answers the server's sign-in URL.
 */
export async function startMcpConnectionAs(
  scope: IntegrationsScope,
  serverId: string,
  request: StartIntegrationMcpConnectionRequest
): Promise<StartIntegrationConnectionResponse> {
  const { db, cfg, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const server = await loadUsableMcpServer(scope, serverId)
  const owner = request.owner
  assertMayConnectMcp(scope, server, owner)
  const reconnect = await reconnectTarget(scope, server, owner, request.connectionId)

  if (server.auth.kind === 'none') {
    const row = reconnect
      ? await renew(scope, reconnect, async () => undefined)
      : await createMcpConnection(scope, server, { owner })
    await listToolsOnFirstConnection(scope, server.id, row)
    return { kind: 'connected', connection: toConnection(row) }
  }

  if (server.auth.kind === 'api_key') {
    const key = request.apiKey?.trim()
    if (!key) {
      throw new BadRequestError('Fill in: API key', 'invalid_credentials', {
        missing: [MCP_API_KEY_FIELD],
        unknown: [],
      })
    }
    const credentials = [{ name: MCP_API_KEY_FIELD, value: key }]
    const row = reconnect
      ? await renew(scope, reconnect, async ids => {
          await putCredential(db, cfg, ids, credentials[0] as (typeof credentials)[0])
        })
      : await createMcpConnection(scope, server, { owner, credentials })
    if (await refusedBy(scope, server, row)) {
      const where = and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.id, row.id)
      )
      if (reconnect) {
        await db
          .update(integrationConnections)
          .set({
            state: 'needs_reconnect',
            lastProblem: {
              code: 'credential_refused',
              message: `${server.title} refused that key. Enter a new one.`,
              at: new Date(),
            },
          })
          .where(where)
      } else {
        // A key the server refuses never becomes a connection: nothing to clean up by hand.
        await db.delete(integrationConnections).where(where)
      }
      throw new ApiError(422, 'The service refused that key', 'credential_refused')
    }
    await listToolsOnFirstConnection(scope, server.id, row)
    return { kind: 'connected', connection: toConnection(row) }
  }

  // OAuth: discover, identify the app, sign the state, send the person to the server's sign-in.
  let discovery: McpOAuthDiscovery
  try {
    discovery = await discoverMcpOAuth(
      scope.client?.fetch ?? fetch,
      server.url,
      (scope.client?.now ?? (() => new Date()))()
    )
  } catch (error) {
    if (error instanceof McpOAuthError) throw SIGN_IN_UNAVAILABLE(server.title)
    throw error
  }
  const identity = await clientIdentity(scope, server, discovery)
  await db
    .update(integrationMcpServers)
    .set({ oauth: discovery, oauthClientEnc: identity.sealed })
    .where(
      and(eq(integrationMcpServers.tenantId, tenantId), eq(integrationMcpServers.id, server.id))
    )
  const installation = await ensureMcpInstallation(scope)
  const pkce = await pkcePair()
  const redirectUri = mcpRedirectUri(cfg)
  const state = await signConnectState(cfg, {
    v: 1,
    tenantId,
    userId: auth.user.id,
    installationId: installation.id,
    integrationId: MCP_INTEGRATION_ID,
    owner,
    flow: 'auth_code',
    redirectUri,
    mcpServerId: server.id,
    ...(reconnect ? { reconnectId: reconnect.id } : {}),
    ...(request.returnTo && isSameOriginPath(request.returnTo)
      ? { returnTo: request.returnTo }
      : {}),
    vs: await sealSecret(cfg, pkce.verifier, { aad: connectAad(installation.id, auth.user.id) }),
  })
  const url = new URL(
    authorizationUrl({
      base: discovery.authorizationEndpoint,
      clientId: identity.clientId,
      redirectUri,
      state,
      challenge: pkce.challenge,
      scopes: discovery.scopes,
    })
  )
  url.searchParams.set('resource', discovery.resource)
  return { kind: 'redirect', url: url.toString() }
}

/** A server refusing a grant, as the person sees it. */
function refused(error: unknown, title: string): never {
  if (error instanceof OAuthGrantError) {
    throw new BadRequestError(
      `${title} did not accept the sign-in. Try connecting again.`,
      'grant_refused'
    )
  }
  if (error instanceof IntegrationError) {
    throw new ConflictError(
      `${title} could not be reached. Try again in a moment.`,
      'vendor_unavailable'
    )
  }
  throw error
}

/**
 * The server's sign-in called back with `params` (`code`, `iss`) and the `state`
 * `startMcpConnectionAs` signed. Same person, same organisation, the server still usable, the
 * ability asked again; the code exchanged at the token endpoint discovery found (pinned to its
 * host) with the verifier and the resource.
 */
export async function completeMcpConnectAs(
  scope: IntegrationsScope,
  input: { state: string; params: Readonly<Record<string, string>> }
): Promise<IntegrationConnection> {
  const { cfg, auth } = scope
  admitIntegrations(auth)
  const state = await readConnectState(cfg, input.state)
  const invalid = () =>
    new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  if (!state?.mcpServerId || state.integrationId !== MCP_INTEGRATION_ID) throw invalid()
  if (state.tenantId !== auth.tenantId || state.userId !== auth.user.id) {
    throw new ForbiddenError('This sign-in was started by someone else', 'state_mismatch')
  }
  const server = await loadUsableMcpServer(scope, state.mcpServerId)
  assertMayConnectMcp(scope, server, state.owner)
  const installation = await ensureMcpInstallation(scope)
  if (installation.id !== state.installationId) throw invalid()
  const oauth = server.oauth
  if (server.auth.kind !== 'oauth2' || !oauth) throw invalid()
  // RFC 9207: a server that names its issuer on the redirect must name the one discovery found.
  if (input.params.iss !== undefined && input.params.iss !== oauth.issuer) throw invalid()
  const code = input.params.code
  if (!code || !state.vs) {
    throw new BadRequestError('The sign-in did not finish. Try again.', 'no_code')
  }
  const reconnect = await reconnectTarget(scope, server, state.owner, state.reconnectId)
  const verifier = await openSecret(cfg, state.vs, {
    aad: connectAad(state.installationId, state.userId),
  })
  const app = await mcpOAuthApp(cfg, server)
  let grant: TokenGrant
  try {
    grant = await requestToken(
      scope.client?.fetch ?? fetch,
      oauth.tokenEndpoint,
      [new URL(oauth.tokenEndpoint).hostname],
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: state.redirectUri,
        client_id: app.clientId,
        code_verifier: verifier,
        resource: oauth.resource,
        ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
      },
      scope.client?.now?.()
    )
  } catch (error) {
    refused(error, server.title)
  }
  const store = (ids: { tenantId: string; connectionId: string }) =>
    storeGrant(scope, ids, grant, 'auth_code')
  const row = reconnect
    ? await renew(scope, reconnect, store)
    : await createMcpConnection(scope, server, { owner: state.owner })
  if (!reconnect) await store({ tenantId: row.tenantId, connectionId: row.id })
  await listToolsOnFirstConnection(scope, server.id, row)
  return toConnection(row)
}
