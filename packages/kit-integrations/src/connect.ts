/**
 * The connect flows: how a connection comes to hold a credential.
 *
 * - **API key** (`connectApiKeyAs`): the person fills the integration's form; each field is sealed.
 * - **OAuth, authorization code with PKCE S256** (`startConnectAs` → the vendor → `completeConnectAs`).
 *   The `state` is signed (`signState`, purpose `integrations:connect`, ten minutes) and binds
 *   tenant, person and installation; the PKCE verifier rides in it SEALED (the browser carries the
 *   state but cannot read the verifier). The callback re-verifies the state, requires the same
 *   person in the same organisation, and asks the ability again before anything is stored.
 * - **OAuth, admin consent** (`completeConnectAs` with the provider's `completeConsent` hook): the
 *   vendor conversation the kit cannot know stays in the provider; the kit verifies the state,
 *   hands the hook what the vendor sent, and binds the tenant id it returns to the installation.
 * - **OAuth, client credentials** (`connectClientCredentialsAs`): the app's own identity; nobody signs in.
 *
 * A reconnect (`reconnectId`) replaces the credentials of an existing connection and clears its
 * problem, so a `needs_reconnect` connection keeps its data and its place.
 *
 * Nothing here returns a token, a secret or the verifier. A failure says what to do, never what
 * the vendor said.
 */

import type {
  IntegrationConnection,
  IntegrationOAuthFlow,
} from '@rocketflare/kit-contracts/integrations'
import type { JobInput } from '@rocketflare/kit-contracts/registry/jobs'
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isUniqueViolation,
  NotFoundError,
} from '@rocketflare/kit-core/http/errors'
import { openSecret, sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import {
  signState,
  verifyState,
} from '@rocketflare/kit-core/identity/providers/internal/signed-state'
import { jobsActingAs } from '@rocketflare/kit-core/jobs/internal/job-actor'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { mayRenewOwner } from './access'
import { installationBaseUrl } from './base-url'
import { appCredentials } from './client/app'
import { createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { IntegrationError, OAuthGrantError } from './client/errors'
import { discoverDeclaredOAuth } from './client/mcp-declared-oauth'
import { authorizationResponseIssuerOk } from './client/mcp-oauth'
import {
  authorizationUrl,
  declaredEndpoints,
  fillTenant,
  pkcePair,
  requestToken,
  type TokenGrant,
} from './client/oauth'
import { oauthOf } from './client/tokens'
import { hostAllowed } from './client/url-guard'
import {
  assertMayConnect,
  type ConnectionRow,
  createConnectionAs,
  type IntegrationsScope,
  loadConnectionFor,
  placeNewConnection,
  recordConnectionActivity,
  tenantOf,
  toConnection,
} from './connections'
import type { IntegrationAccount, IntegrationDefinition } from './define'
import { deleteCredentials, putCredential } from './internal/credentials'
import { MCP_GRANT_ISSUER_FIELD, NEEDS_PUBLIC_ADDRESS } from './mcp'
import { accountAllowed, declaredServers, scopesOf, serversOn } from './mcp-servers'
import type { Placement } from './placement'
import type { RegisteredIntegration } from './registry'
import { integrationConnections, integrationInstallations, integrationNotices } from './schema'
import { ensureEndpoint, reconcileSubscription } from './webhook-subscriptions'

export const CONNECT_STATE_PURPOSE = 'integrations:connect'
export const CONNECT_STATE_TTL_SECONDS = 600
/** A consent's further step is signed for less: the person is already at the vendor. */
export const CONSENT_STEP_TTL_SECONDS = 300

const connectStateSchema = z.object({
  v: z.literal(1),
  tenantId: z.string().uuid(),
  userId: z.string().uuid(),
  installationId: z.string().uuid(),
  integrationId: z.string(),
  owner: z.enum(['org', 'user']),
  flow: z.enum(['auth_code', 'admin_consent']),
  redirectUri: z.string().url(),
  label: z.string().max(200).optional(),
  reconnectId: z.string().uuid().optional(),
  /** A same-origin path to come back to after the callback. */
  returnTo: z.string().max(500).optional(),
  /** The PKCE verifier, sealed. Absent for admin consent. */
  vs: z.string().optional(),
  /** A remote MCP server's sign-in (`mcp-connect.ts`): the server it is for. */
  mcpServerId: z.string().uuid().optional(),
  /** That sign-in's authorization server, as discovery recorded it (RFC 9207's expected `iss`). */
  iss: z.string().max(2048).optional(),
  /** That server said it names itself on the redirect: one without `iss` is refused. */
  issReq: z.literal(true).optional(),
  /** The products (`servers`) whose permissions this sign-in asked for. */
  srv: z.array(z.string().max(24)).optional(),
  /** The vendor's environment it was started in: the code is exchanged there and nowhere else. */
  env: z.string().max(32).optional(),
  /** A consent's second step: its single-use id, the nonce and what the hook asked to have back. */
  cont: z
    .object({
      id: z.string().uuid(),
      nonce: z.string(),
      data: z.record(z.string(), z.string()),
    })
    .optional(),
})

/** What a signed connect state carries. */
export type ConnectState = z.infer<typeof connectStateSchema>

/** What the scope's `fetch` and clock are: the same seams the client uses. */
export type ConnectScope = IntegrationsScope

/** Sign a connect state: ten minutes, for the callback. */
export function signConnectState(cfg: IntegrationsScope['cfg'], state: ConnectState) {
  return signState(cfg, CONNECT_STATE_PURPOSE, state, { ttlSeconds: CONNECT_STATE_TTL_SECONDS })
}

/** A connect state the callback was handed, verified; null when forged, expired or malformed. */
export async function readConnectState(
  cfg: IntegrationsScope['cfg'],
  token: string
): Promise<ConnectState | null> {
  const parsed = connectStateSchema.safeParse(await verifyState(cfg, CONNECT_STATE_PURPOSE, token))
  return parsed.success ? parsed.data : null
}

function envOf(scope: ConnectScope): ClientEnv {
  return { ...scope.client, db: scope.db, cfg: scope.cfg, units: scope.units }
}

/** The AAD the PKCE verifier is sealed with inside a state. */
export const connectAad = (installationId: string, userId: string) =>
  `integrations:connect:${installationId}:${userId}`

/**
 * What a callback may know before it has proved anything else: the signed state's integration and
 * return path, or null for a state that is forged, expired or of another purpose. Reads, writes
 * nothing; `completeConnectAs` verifies it again and asks the abilities.
 */
export async function peekConnectState(
  cfg: IntegrationsScope['cfg'],
  token: string
): Promise<{
  integrationId: string
  returnTo?: string
  mcpServerId?: string
  iss?: string
  issReq?: true
} | null> {
  const state = await readConnectState(cfg, token)
  if (!state) return null
  return {
    integrationId: state.integrationId,
    ...(state.returnTo ? { returnTo: state.returnTo } : {}),
    ...(state.mcpServerId ? { mcpServerId: state.mcpServerId } : {}),
    ...(state.iss ? { iss: state.iss } : {}),
    ...(state.issReq ? { issReq: state.issReq } : {}),
  }
}

/** `fetch` that refuses any host the integration did not declare, and any redirect. */
function pinnedFetch(fetchImpl: typeof fetch, hosts: readonly string[]): typeof fetch {
  return (input, init) => {
    const raw = typeof input === 'string' || input instanceof URL ? input : input.url
    let url: URL | null = null
    try {
      url = new URL(raw)
    } catch {
      // refused below
    }
    if (!url || !hostAllowed(url, hosts)) {
      throw new IntegrationError('host_not_allowed', "The URL is not on this integration's hosts")
    }
    // 'manual', never 'error' (workerd refuses it): a 3xx comes back as a refusal, never followed.
    return fetchImpl(input, { ...init, redirect: 'manual' }).then(response => {
      if (response.status >= 300 && response.status < 400) {
        void response.body?.cancel().catch(() => {})
        throw new IntegrationError('host_not_allowed', 'The vendor answered with a redirect')
      }
      return response
    })
  }
}

/**
 * Spend a one-time marker for this organisation: true for the first caller, false for any other.
 * The marker is a row of `integration_notices` (unique per subject), pruned by the retention job.
 */
async function consumeOnce(scope: ConnectScope, subject: string): Promise<boolean> {
  const inserted = await scope.db
    .insert(integrationNotices)
    .values({ tenantId: tenantOf(scope.auth), subject })
    .onConflictDoNothing()
    .returning({ id: integrationNotices.id })
  return inserted.length > 0
}

/**
 * Existing connection to reconnect, loaded under the caller's ability to change it. It must be of
 * the owner asked for, and a person's own connection is reconnected only by that person: changing
 * a connection never lets anyone put their credential behind someone else's account.
 */
async function reconnectTarget(
  scope: IntegrationsScope,
  integrationId: string,
  owner: 'org' | 'user',
  reconnectId: string | undefined
): Promise<ConnectionRow | null> {
  if (!reconnectId) return null
  const row = await loadConnectionFor(scope, reconnectId, 'update')
  if (row.integrationId !== integrationId) throw new BadRequestError('Not that integration')
  if (row.ownerType !== owner || !mayRenewOwner(row, scope.auth.user.id)) {
    throw new NotFoundError('Not found: connection')
  }
  return row
}

/**
 * The owner's connection that has ended (disconnected, or refused by the vendor), for an integration
 * that allows one: its row stays and holds the only slot, so a fresh connect renews it.
 */
export async function endedConnection(
  scope: IntegrationsScope,
  registered: RegisteredIntegration,
  owner: 'org' | 'user'
): Promise<ConnectionRow | null> {
  const { definition } = registered
  if (definition.many) return null
  const [row] = await scope.db
    .select({ id: integrationConnections.id })
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantOf(scope.auth)),
        eq(integrationConnections.integrationId, definition.id),
        eq(integrationConnections.ownerType, owner),
        owner === 'user' ? eq(integrationConnections.ownerUserId, scope.auth.user.id) : undefined,
        eq(integrationConnections.slot, 'default'),
        inArray(integrationConnections.state, ['disconnected', 'needs_reconnect'])
      )
    )
  return reconnectTarget(scope, definition.id, owner, row?.id)
}

function oauthFor(definition: IntegrationDefinition, flow: IntegrationOAuthFlow) {
  const oauth = oauthOf({ definition })
  if (!oauth.flows.includes(flow)) {
    throw new BadRequestError(
      `${definition.title} cannot be connected this way`,
      'flow_not_allowed'
    )
  }
  return oauth
}

/**
 * Begin an OAuth connect: the URL to send the person to. `redirectUri` is the app's own callback
 * (the route that calls `completeConnectAs`); the vendor must have it registered.
 */
export async function startConnectAs(
  scope: ConnectScope,
  input: {
    integrationId: string
    owner: 'org' | 'user'
    flow: 'auth_code' | 'admin_consent'
    redirectUri: string
    label?: string
    reconnectId?: string
    returnTo?: string
  }
): Promise<{ url: string }> {
  const { auth } = scope
  const { tenantId, installation, registered } = await assertMayConnect(
    scope,
    input.integrationId,
    input.owner
  )
  await reconnectTarget(scope, input.integrationId, input.owner, input.reconnectId)
  const { definition, placement } = placeNewConnection(scope, registered, installation)
  const oauth = oauthFor(definition, input.flow)
  if (input.flow === 'admin_consent' && input.owner !== 'org') {
    throw new BadRequestError('Admin consent connects the organisation', 'flow_not_allowed')
  }
  // A declared MCP server's sign-in is found from the server, as an admin-added one's is.
  const found = oauth.discover ? await discoverSignIn(scope, registered, installation) : null
  let app: Awaited<ReturnType<typeof appCredentials>>
  try {
    app = found
      ? { clientId: found.clientId, clientSecret: null }
      : await appCredentials(scope.cfg as never, installation, oauth)
  } catch (error) {
    if (error instanceof IntegrationError) {
      throw new ConflictError('This integration is not set up yet', 'integration_unavailable')
    }
    throw error
  }
  const pkce = input.flow === 'auth_code' ? await pkcePair() : null
  const products = serversOn(registered.definition, installation.policy).filter(s => s.key)
  const state = await signState(
    scope.cfg,
    CONNECT_STATE_PURPOSE,
    {
      v: 1,
      tenantId,
      userId: auth.user.id,
      installationId: installation.id,
      integrationId: input.integrationId,
      owner: input.owner,
      flow: input.flow,
      redirectUri: input.redirectUri,
      ...(input.label ? { label: input.label } : {}),
      ...(input.reconnectId ? { reconnectId: input.reconnectId } : {}),
      ...(input.returnTo ? { returnTo: input.returnTo } : {}),
      ...(placement.environment ? { env: placement.environment } : {}),
      ...(products.length > 0 ? { srv: products.map(s => s.key as string) } : {}),
      ...(found
        ? {
            iss: found.discovery.issuer,
            ...(found.discovery.issParameterSupported ? { issReq: true as const } : {}),
          }
        : {}),
      ...(pkce
        ? {
            vs: await sealSecret(scope.cfg, pkce.verifier, {
              aad: connectAad(installation.id, auth.user.id),
            }),
          }
        : {}),
    },
    { ttlSeconds: CONNECT_STATE_TTL_SECONDS }
  )
  const base = found
    ? found.discovery.authorizationEndpoint
    : input.flow === 'admin_consent'
      ? (oauth.adminConsentUrl as string)
      : fillTenant(declaredEndpoints(oauth).authorizeUrl, installation.externalTenantId)
  const url = new URL(
    authorizationUrl({
      base,
      clientId: app.clientId,
      redirectUri: input.redirectUri,
      state,
      challenge: pkce?.challenge,
      scopes: [
        ...(found && oauth.scopes.length === 0 ? found.discovery.scopes : oauth.scopes),
        ...scopesOf(products),
        ...installation.policy.extraScopes,
      ],
    })
  )
  // RFC 8707: the grant is for this server.
  if (found) url.searchParams.set('resource', found.discovery.resource)
  return { url: url.toString() }
}

/** The sign-in a declared MCP server offers, or the fixed sentence saying it offers none this app can use. */
async function discoverSignIn(
  scope: ConnectScope,
  registered: RegisteredIntegration,
  installation: { readonly baseUrl: string | null }
) {
  try {
    return await discoverDeclaredOAuth(
      scope.client?.fetch ? { cfg: scope.cfg, fetch: scope.client.fetch } : { cfg: scope.cfg },
      registered.definition,
      installation.baseUrl,
      (scope.client?.now ?? (() => new Date()))()
    )
  } catch (error) {
    if (error instanceof IntegrationError && error.code === 'sign_in_needs_public_address') {
      throw NEEDS_PUBLIC_ADDRESS(registered.definition.title, scope.cfg.APP_URL)
    }
    if (error instanceof IntegrationError && error.code === 'sign_in_unavailable') {
      throw new ApiError(
        502,
        `${registered.definition.title} does not offer a sign-in this app can use. Ask its provider.`,
        'mcp_sign_in_unavailable'
      )
    }
    if (error instanceof IntegrationError && error.code === 'base_url_missing') {
      throw new ConflictError('Enter the address first', 'integration_unavailable')
    }
    throw error
  }
}

/** Store a grant's tokens on a connection. The refresh token goes first (see `tokens.ts`). */
export async function storeGrant(
  scope: ConnectScope,
  ids: { tenantId: string; connectionId: string },
  grant: TokenGrant,
  mode: 'auth_code' | 'client_credentials'
): Promise<void> {
  if (grant.refreshToken)
    await putCredential(scope.db, scope.cfg, ids, { name: 'refresh', value: grant.refreshToken })
  await putCredential(scope.db, scope.cfg, ids, { name: 'grant', value: mode })
  await putCredential(scope.db, scope.cfg, ids, {
    name: 'access',
    value: grant.accessToken,
    expiresAt: grant.expiresAt,
  })
}

/** A vendor refusing a grant, as the person sees it: what to do, not what the vendor said. */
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

interface NewConnectionParts {
  owner: 'org' | 'user'
  label: string
  scopes: readonly string[]
  /** The account the vendor's `id_token` named (`account`); null when nothing did. */
  account?: IntegrationAccount | null
  reconnect: ConnectionRow | null
  /** Seals the credential, through the database it is handed (a renewal's transaction). */
  store: (
    ids: { tenantId: string; connectionId: string },
    db: IntegrationsScope['db']
  ) => Promise<void>
  credentialExpiresAt?: Date | null
  /** Where the credential was given (`placeNewConnection`). */
  placement: Placement
}

/**
 * Make the connection (or renew the one being reconnected), store its credentials through `store`,
 * then let the provider name the account (`identify`). The ability is asked inside
 * (`createConnectionAs`, or `update` for a reconnect).
 */
async function finishConnect(
  scope: ConnectScope,
  registered: RegisteredIntegration,
  parts: NewConnectionParts
): Promise<IntegrationConnection> {
  const { db, auth } = scope
  const tenantId = tenantOf(auth)
  const { definition } = registered
  let row: ConnectionRow
  const renew = parts.reconnect ?? (await endedConnection(scope, registered, parts.owner))
  if (renew) {
    const target = await loadConnectionFor(scope, renew.id, 'update')
    // One transaction, the row first: its new credential is never read beside its old place.
    ;[row] = await db.transaction(async tx => {
      const renewed = await tx
        .update(integrationConnections)
        .set({
          state: 'healthy',
          lastProblem: null,
          scopes: [...parts.scopes],
          environment: parts.placement.environment,
          keySetting: parts.placement.keySetting,
        })
        .where(
          and(
            eq(integrationConnections.tenantId, tenantId),
            eq(integrationConnections.id, target.id)
          )
        )
        .returning()
      await deleteCredentials(tx, { tenantId, connectionId: target.id })
      await parts.store({ tenantId, connectionId: target.id }, tx)
      return renewed as [ConnectionRow]
    })
    recordConnectionActivity(scope, 'integration.connected', row)
  } else {
    const made = await createConnectionAs(scope, {
      integrationId: definition.id,
      owner: parts.owner,
      label: parts.label,
      scopes: parts.scopes,
      credentialExpiresAt: parts.credentialExpiresAt,
      placement: parts.placement,
    })
    row = await loadConnectionFor(scope, made.id, 'read')
    await parts.store({ tenantId, connectionId: row.id }, db)
  }
  if (definition.account) {
    const { account } = parts
    const [named] = await db
      .update(integrationConnections)
      .set({
        // Always: a renewed connection may be to another account than before.
        accountDomain: account?.domain?.toLowerCase().slice(0, 253) || null,
        externalAccountId: account?.id?.slice(0, 200) || null,
        ...(account?.label ? { label: account.label.slice(0, 200) } : {}),
      })
      .where(
        and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
      )
      .returning()
    if (named) row = named
  }
  return finishConnected(scope, registered, row)
}

/**
 * What follows any new or renewed connection, however its credential was given: the vendor names the
 * account (`identify`), its webhook endpoint is made, and `onConnected` is deferred. A failure here
 * never undoes the connection.
 */
export async function finishConnected(
  scope: ConnectScope,
  registered: RegisteredIntegration,
  made: ConnectionRow
): Promise<IntegrationConnection> {
  const { db, auth } = scope
  const tenantId = tenantOf(auth)
  const { definition } = registered
  const logger = scope.logger ?? loggerFor(scope.cfg as never, {})
  let row = made
  if (definition.identify) {
    try {
      const client = createIntegrationClient(envOf(scope), {
        registered,
        row,
        acting: { actor: actorOfAuth(auth), userId: auth.user.id, actingAs: 'person' },
        baseUrl: await installationBaseUrl(db, row),
      })
      const who = await definition.identify(client)
      const [named] = await db
        .update(integrationConnections)
        .set({
          ...(who.label ? { label: who.label.slice(0, 200) } : {}),
          ...(who.externalAccountId
            ? { externalAccountId: who.externalAccountId.slice(0, 200) }
            : {}),
        })
        .where(
          and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
        )
        .returning()
      if (named) row = named
    } catch {
      // The provider could not name the account: the default label stands.
    }
  }
  const connection = toConnection(row)
  if (definition.webhooks?.mode === 'endpoint') {
    // The endpoint is made now; the vendor is told after the answer, and a failure there leaves the
    // connection connected and degraded (`webhook-subscriptions.ts`).
    const subs = {
      db,
      cfg: scope.cfg,
      units: scope.units,
      actor: actorOfAuth(auth),
      ...(scope.client && { client: scope.client }),
      logger,
    }
    const connected = row
    try {
      await ensureEndpoint(subs, connected)
      if (definition.webhooks.subscribe) {
        scope.defer(async () => {
          try {
            await reconcileSubscription(subs, connected, {
              actor: actorOfAuth(auth),
              userId: auth.user.id,
              actingAs: 'person',
            })
          } catch {
            // Test connection tries again.
          }
        })
      }
    } catch (error) {
      logger.warn(
        {
          tenantId,
          connectionId: row.id,
          integrationId: definition.id,
          name: (error as Error)?.name,
        },
        'integrations: could not make the webhook endpoint; the connection stands'
      )
    }
  }
  if (definition.onConnected) {
    const hook = definition.onConnected
    const client = createIntegrationClient(envOf(scope), {
      registered,
      row,
      acting: { actor: actorOfAuth(auth), userId: auth.user.id, actingAs: 'person' },
      baseUrl: await installationBaseUrl(db, row),
    })
    // The producer stamps the person who connected, as the hook's client acts as them.
    const jobs = scope.jobs ? jobsActingAs(scope.jobs, actorOfAuth(auth)) : null
    const enqueue = async (input: JobInput): Promise<void> => {
      const payload = { ...(input.payload as object), tenantId }
      await enqueueJob(jobs, { ...input, payload } as JobInput)
    }
    scope.defer(async () => {
      try {
        await hook({ tenantId, client, logger, enqueue }, connection)
      } catch (error) {
        // Never the error itself: a vendor's message may carry a URL or a token.
        logger.warn(
          {
            tenantId,
            connectionId: row.id,
            integrationId: definition.id,
            name: (error as Error)?.name,
          },
          'integrations: onConnected failed; the connection stands'
        )
      }
    })
  }
  return connection
}

/** The account the sign-in's `id_token` names, or null: none sent, or the provider could not read it. */
async function accountOf(
  definition: IntegrationDefinition,
  idToken: string | null
): Promise<IntegrationAccount | null> {
  if (!definition.account || !idToken) return null
  try {
    return await definition.account({ idToken })
  } catch {
    return null
  }
}

/** What a callback step came to: a connection, or one more place to send the browser. */
export type ConnectStep =
  | { readonly connected: IntegrationConnection }
  | { readonly continueAt: string }

/**
 * The vendor called back, for a connect that finishes in one step. `params` is what it put on the
 * URL (`code`, or the consent's own); `state` is the one `startConnectAs` signed. Same person, same
 * organisation, ability asked again. A consent that asks for a further step is refused here: the
 * callback route uses `stepConnectAs`.
 */
export async function completeConnectAs(
  scope: ConnectScope,
  input: { state: string; params: Readonly<Record<string, string>> }
): Promise<IntegrationConnection> {
  const step = await stepConnectAs(scope, input)
  if ('connected' in step) return step.connected
  throw new BadRequestError('This connection needs a further sign-in', 'consent_refused')
}

/** `completeConnectAs`, for a callback that may answer "go on to the vendor again". */
export async function stepConnectAs(
  scope: ConnectScope,
  input: { state: string; params: Readonly<Record<string, string>> }
): Promise<ConnectStep> {
  const { auth, db, cfg } = scope
  const verified = connectStateSchema.safeParse(
    await verifyState(cfg, CONNECT_STATE_PURPOSE, input.state)
  )
  if (!verified.success) {
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  const state = verified.data
  // A remote MCP server's sign-in finishes in `mcp-connect.ts`, never here.
  if (state.mcpServerId) {
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  if (state.tenantId !== auth.tenantId || state.userId !== auth.user.id) {
    throw new ForbiddenError('This sign-in was started by someone else', 'state_mismatch')
  }
  const { installation, registered } = await assertMayConnect(
    scope,
    state.integrationId,
    state.owner
  )
  if (installation.id !== state.installationId) {
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  const reconnect = await reconnectTarget(
    scope,
    state.integrationId,
    state.owner,
    state.reconnectId
  )
  const { definition, placement } = placeNewConnection(scope, registered, installation, state.env)
  const oauth = oauthFor(definition, state.flow)
  const title = registered.definition.title
  const env = envOf(scope)
  const fetchImpl = env.fetch ?? fetch
  const found =
    state.flow === 'auth_code' && oauth.discover
      ? await discoverSignIn(scope, registered, installation)
      : null
  if (found && state.iss !== found.discovery.issuer) {
    // The sign-in was sent to the issuer the state recorded; the server must still name it.
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  if (
    found &&
    !authorizationResponseIssuerOk(input.params.iss, {
      issuer: found.discovery.issuer,
      issParameterSupported:
        state.issReq === true || found.discovery.issParameterSupported === true,
    })
  ) {
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  const app = found
    ? { clientId: found.clientId, clientSecret: null }
    : await appCredentials(cfg as never, installation, oauth).catch(() => {
        throw new ConflictError('This integration is not set up yet', 'integration_unavailable')
      })
  const withSecret = (body: Record<string, string>) =>
    app.clientSecret ? { ...body, client_secret: app.clientSecret } : body
  const label = state.label || title

  if (state.flow === 'auth_code') {
    const code = input.params.code
    if (!code || !state.vs)
      throw new BadRequestError('The sign-in did not finish. Try again.', 'no_code')
    const verifier = await openSecret(cfg, state.vs, {
      aad: connectAad(state.installationId, state.userId),
    })
    let grant: TokenGrant
    try {
      grant = await requestToken(
        fetchImpl,
        found
          ? found.discovery.tokenEndpoint
          : fillTenant(declaredEndpoints(oauth).tokenUrl, installation.externalTenantId),
        found ? [new URL(found.discovery.tokenEndpoint).hostname] : definition.hosts,
        withSecret({
          grant_type: 'authorization_code',
          code,
          redirect_uri: state.redirectUri,
          client_id: app.clientId,
          code_verifier: verifier,
          ...(found ? { resource: found.discovery.resource } : {}),
        }),
        env.now?.()
      )
    } catch (error) {
      refused(error, title)
    }
    const account = await accountOf(registered.definition, grant.idToken)
    if (!accountAllowed(installation.policy, { accountDomain: account?.domain })) {
      // Nothing is stored. The grant is not revoked: a vendor may end every other one with it.
      throw new ForbiddenError(
        `Your organisation does not allow that ${title} account`,
        'account_not_allowed'
      )
    }
    const asked = declaredServers(registered.definition).filter(
      s => s.key !== null && state.srv?.includes(s.key)
    )
    return {
      connected: await finishConnect(scope, registered, {
        owner: state.owner,
        label,
        // A vendor that names no scope granted what was asked (RFC 6749, 5.1).
        scopes: grant.scopes.length > 0 ? grant.scopes : scopesOf(asked),
        account,
        reconnect,
        placement,
        store: async (ids, db) => {
          await storeGrant({ ...scope, db }, ids, grant, 'auth_code')
          // The grant belongs to the issuer that gave it: a refresh never takes it elsewhere.
          if (found) {
            await putCredential(db, cfg, ids, {
              name: MCP_GRANT_ISSUER_FIELD,
              value: found.discovery.issuer,
            })
          }
        },
      }),
    }
  }

  // admin_consent: the provider proves the consent (in one step or two), the kit binds the tenant it names.
  const hook = registered.definition.completeConsent
  if (!hook) throw new BadRequestError(`${title} cannot be connected this way`, 'flow_not_allowed')
  const { hosts } = definition
  const exchange = async (tenant: string) => {
    const granted = await requestToken(
      fetchImpl,
      fillTenant(declaredEndpoints(oauth).tokenUrl, tenant),
      hosts,
      withSecret({
        grant_type: 'client_credentials',
        client_id: app.clientId,
        scope: oauth.clientCredentialsScope ?? oauth.scopes.join(' '),
      }),
      env.now?.()
    )
    return { accessToken: granted.accessToken }
  }
  if (state.cont && !(await consumeOnce(scope, `consent:${state.cont.id}`))) {
    // The same continuation twice: the second use proves nothing and binds nothing.
    throw new BadRequestError(
      'This sign-in link is invalid or has expired. Start again.',
      'invalid_state'
    )
  }
  const nonce = state.cont?.nonce ?? crypto.randomUUID()
  let consent: Awaited<ReturnType<NonNullable<typeof hook>>>
  try {
    consent = await hook({
      params: input.params,
      exchange,
      redirectUri: state.redirectUri,
      app: {
        clientId: app.clientId,
        ...(app.clientSecret ? { clientSecret: app.clientSecret } : {}),
      },
      fetch: pinnedFetch(fetchImpl, hosts),
      nonce,
      ...(state.cont ? { continuation: state.cont.data } : {}),
    })
  } catch (error) {
    if (error instanceof IntegrationError || error instanceof OAuthGrantError) refused(error, title)
    throw new BadRequestError(
      `${title} could not confirm the consent. Try again.`,
      'consent_refused'
    )
  }
  if ('continue' in consent) {
    // One further step at most, and only to a host the integration declared.
    const target = consent.continue.url
    let next: URL | null = null
    try {
      next = new URL(target)
    } catch {
      // refused below
    }
    if (state.cont || !next || !hostAllowed(next, hosts)) {
      throw new BadRequestError(
        `${title} could not confirm the consent. Try again.`,
        'consent_refused'
      )
    }
    next.searchParams.set(
      'state',
      await signState(
        cfg,
        CONNECT_STATE_PURPOSE,
        { ...state, cont: { id: crypto.randomUUID(), nonce, data: { ...consent.continue.state } } },
        { ttlSeconds: CONSENT_STEP_TTL_SECONDS }
      )
    )
    return { continueAt: next.toString() }
  }
  let grant: TokenGrant
  try {
    grant = await requestToken(
      fetchImpl,
      fillTenant(declaredEndpoints(oauth).tokenUrl, consent.externalTenantId),
      hosts,
      withSecret({
        grant_type: 'client_credentials',
        client_id: app.clientId,
        scope: oauth.clientCredentialsScope ?? oauth.scopes.join(' '),
      }),
      env.now?.()
    )
  } catch (error) {
    refused(error, title)
  }
  try {
    await db
      .update(integrationInstallations)
      .set({ externalTenantId: consent.externalTenantId, updatedByUserId: auth.user.id })
      .where(
        and(
          eq(integrationInstallations.tenantId, state.tenantId),
          eq(integrationInstallations.id, installation.id)
        )
      )
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError(
        `That ${title} account is already connected to another organisation`,
        'tenant_already_bound'
      )
    }
    throw error
  }
  return {
    connected: await finishConnect(scope, registered, {
      owner: 'org',
      label: consent.label ?? label,
      scopes: grant.scopes,
      reconnect,
      placement,
      store: (ids, db) => storeGrant({ ...scope, db }, ids, grant, 'client_credentials'),
    }),
  }
}

/** An integration with the `client_credentials` flow, connected by the app's own identity. */
export async function connectClientCredentialsAs(
  scope: ConnectScope,
  input: { integrationId: string; label?: string; reconnectId?: string }
): Promise<IntegrationConnection> {
  const { installation, registered } = await assertMayConnect(scope, input.integrationId, 'org')
  const reconnect = await reconnectTarget(scope, input.integrationId, 'org', input.reconnectId)
  const { definition, placement } = placeNewConnection(scope, registered, installation)
  const oauth = oauthFor(definition, 'client_credentials')
  const env = envOf(scope)
  const title = registered.definition.title
  const app = await appCredentials(scope.cfg as never, installation, oauth).catch(() => {
    throw new ConflictError('This integration is not set up yet', 'integration_unavailable')
  })
  let grant: TokenGrant
  try {
    grant = await requestToken(
      env.fetch ?? fetch,
      fillTenant(declaredEndpoints(oauth).tokenUrl, installation.externalTenantId),
      definition.hosts,
      {
        grant_type: 'client_credentials',
        client_id: app.clientId,
        ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
        scope: oauth.clientCredentialsScope ?? oauth.scopes.join(' '),
      },
      env.now?.()
    )
  } catch (error) {
    refused(error, title)
  }
  return finishConnect(scope, registered, {
    owner: 'org',
    label: input.label || title,
    scopes: grant.scopes,
    reconnect,
    placement,
    store: (ids, db) => storeGrant({ ...scope, db }, ids, grant, 'client_credentials'),
  })
}

/** An API-key connection: the integration's form, each field sealed. */
export async function connectApiKeyAs(
  scope: ConnectScope,
  input: {
    integrationId: string
    owner: 'org' | 'user'
    label?: string
    fields: Readonly<Record<string, string>>
    reconnectId?: string
    credentialExpiresAt?: Date | null
  }
): Promise<IntegrationConnection> {
  const { installation, registered } = await assertMayConnect(
    scope,
    input.integrationId,
    input.owner
  )
  const { placement } = placeNewConnection(scope, registered, installation)
  const reconnect = await reconnectTarget(
    scope,
    input.integrationId,
    input.owner,
    input.reconnectId
  )
  const auth = registered.definition.auth.find(a => a.kind === 'api_key')
  if (auth?.kind !== 'api_key') {
    throw new BadRequestError(
      `${registered.definition.title} does not use an API key`,
      'flow_not_allowed'
    )
  }
  const known = new Set(auth.fields.map(f => f.name))
  for (const name of Object.keys(input.fields)) {
    if (!known.has(name))
      throw new BadRequestError(`Unknown field "${name.slice(0, 50)}"`, 'unknown_field')
  }
  for (const field of auth.fields) {
    if (!input.fields[field.name]?.trim()) {
      throw new BadRequestError(`${field.label} is required`, 'field_required')
    }
  }
  return finishConnect(scope, registered, {
    owner: input.owner,
    label: input.label || registered.definition.title,
    scopes: [],
    reconnect,
    credentialExpiresAt: input.credentialExpiresAt,
    placement,
    store: async (ids, db) => {
      for (const field of auth.fields) {
        await putCredential(db, scope.cfg, ids, {
          name: field.name,
          value: (input.fields[field.name] as string).trim(),
        })
      }
    },
  })
}
