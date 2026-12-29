/**
 * Remote MCP servers, as an organisation manages them: its policy, the servers an admin adds, their
 * tools and the admin's choice for each (allow, ask, off), their logo, and removal. Behind the `/api/integrations/mcp/…`
 * routes. Connecting to a server is `mcp-connect.ts`; speaking to one is `client/mcp-transport.ts`
 * over the integrations client.
 *
 * **A server is an integration an admin adds at run time**, under the reserved id `mcp`: its
 * connections are ordinary `integration_connections` rows (one per owner per server, the slot is
 * the server's id), so the vault, the single-flight refresh, the counters, health and its notices
 * are the foundation's. `mcpRegistered` turns a server row into the registration the client reads:
 * its one host is the server's, its auth the row's, and an OAuth server brings its own client
 * (`oauthClient`) instead of an installation's app.
 *
 * **Who may do what is the role matrix's**, asked of `Integration { integrationId: 'mcp' }`: `read`
 * to list and read the policy, `create` to add, `update` to refresh, choose a tool's approval or
 * set the policy or edit a server, `delete` to remove. Never a role name. Every entry point asserts for itself in the order
 * `connections.ts` documents: the flag, the row by the caller's tenant (404), then the ability.
 *
 * - **The policy narrows, never grants**: `off` (no row) refuses every add and offers nothing;
 *   `trusted_only` (every tool asks first) turns every `allow` into `ask` (`mcpEffectiveApproval`).
 *   A member lists only servers they may use: the policy is on and at least one tool is not off.
 * - **Each tool has one choice**, a row by name (`approvalOf`): it starts as `mcpDefaultApproval`
 *   says (read-only: allow; else ask) when its server first lists it, and an admin changes it.
 * - **A change to a tool's choice writes `integration.mcp_exposure_changed`**, naming who made it,
 *   with the decisions before and after. Adding, editing and removing a server write it too.
 * - **An address is checked before it is kept** (`assertMcpServerAnswers`): on add and on a new
 *   address, something must answer it. Any HTTP answer counts, a 401 included.
 * - **No credential leaves**: an API key is sealed in the vault on the way in; a server on the wire
 *   says nothing of how it signs in beyond its kind.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  type AddIntegrationMcpServerRequest,
  addIntegrationMcpServerRequestSchema,
  DEFAULT_MCP_TOOLS_CACHE_MINUTES,
  type IntegrationMcpExposureChanged,
  type IntegrationMcpPolicy,
  type IntegrationMcpServer,
  type IntegrationMcpServerListResponse,
  type IntegrationMcpServerPolicy,
  type IntegrationMcpServerToolsResponse,
  type IntegrationMcpTool,
  type IntegrationMcpToolApproval,
  integrationMcpToolSchema,
  MCP_INTEGRATION_ID,
  mcpDefaultApproval,
  mcpLogoSchema,
  mcpToolSideEffects,
  type UpdateIntegrationMcpPolicyRequest,
  type UpdateIntegrationMcpServerRequest,
  type UpdateIntegrationMcpToolsRequest,
  updateIntegrationMcpServerRequestSchema,
} from '@rocketflare/kit-contracts/integrations'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { shipsCoreFeature } from '@rocketflare/kit-core/features/internal/resolve'
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isUniqueViolation,
  NotFoundError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { openSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, eq, inArray } from 'drizzle-orm'
import { type ActingParty, createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { IntegrationError } from './client/errors'
import { fetchMcpLogo } from './client/mcp-logo'
import { guardedUrl, registeredClientFor } from './client/mcp-oauth'
import { mcpToolShapes } from './client/mcp-tool-shape'
import {
  createMcpSession,
  McpClientError,
  type McpProtocolRecord,
  type McpSession,
  type McpToolList,
} from './client/mcp-transport'
import { listFresh, mcpSettingsOf, RELIST_CLAIM_MS } from './client/tool-lists'
import type { McpPolicyDefaults } from './config'
import {
  admitIntegrations,
  type ConnectionRow,
  INTEGRATIONS_FEATURE,
  type IntegrationsScope,
  recordConnectionActivity,
  tenantOf,
} from './connections'
import {
  apiKeyAuth,
  type IntegrationAuth,
  type IntegrationHealth,
  noAuth,
  oauth2Auth,
} from './define'
import { deleteCredentials, mcpOAuthClientAad, putCredential } from './internal/credentials'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, type RegisteredIntegration, registeredIntegration } from './registry'
import { revokeAtVendor } from './revoke'
import {
  integrationConnections,
  integrationCredentials,
  integrationInstallations,
  integrationMcpServers,
  integrationMcpToolExposures,
  integrationOrgSettings,
} from './schema'
import type { McpToolsCache } from './table-types'

/** A server as it is stored. */
export type McpServerRow = typeof integrationMcpServers.$inferSelect
type ExposureRow = typeof integrationMcpToolExposures.$inferSelect

/** The path the app's own client metadata document is served at (`mcpClientMetadata`). */
export const MCP_CLIENT_METADATA_PATH = '/api/integrations/client-metadata.json'

/** The credential name an MCP server's API key is kept under in the vault. */
export const MCP_API_KEY_FIELD = 'apiKey'

/** The credential name the issuer of a connection's OAuth grant is kept under, beside the tokens. */
export const MCP_GRANT_ISSUER_FIELD = 'issuer'

/** The `Integration` instance every MCP ability is asked of. */
export function mcpInstance(tenantId: string) {
  return tenantInstance('Integration', { tenantId, integrationId: MCP_INTEGRATION_ID }, tenantId)
}

/** Does `policy` let any server be added and used? Only `off` refuses. */
export function policyOn(policy: IntegrationMcpServerPolicy): boolean {
  return policy !== 'off'
}

/**
 * A tool's own choice: the admin's row, else the one it starts with (`mcpDefaultApproval`). The
 * organisation's policy is laid over it apart (`mcpEffectiveApproval`).
 */
export function approvalOf(
  tool: Pick<IntegrationMcpTool, 'readOnlyHint'>,
  row: Pick<ExposureRow, 'approval' | 'sideEffects'> | undefined
): IntegrationMcpToolApproval {
  return row?.approval ?? mcpDefaultApproval(tool, row?.sideEffects ?? null)
}

/**
 * The organisation's policy; no row is `INTEGRATIONS_MCP_SERVERS_DEFAULT` (`off` unless the app
 * set one).
 */
async function readMcpPolicy(
  db: IntegrationsDatabase,
  cfg: McpPolicyDefaults,
  tenantId: string
): Promise<IntegrationMcpPolicy> {
  const [row] = await db
    .select()
    .from(integrationOrgSettings)
    .where(eq(integrationOrgSettings.tenantId, tenantId))
  return row
    ? {
        mcpServers: row.mcpServers,
        toolsCacheMinutes: row.mcpToolsCacheMinutes,
        updatedAt: row.updatedAt,
        updatedByUserId: row.updatedByUserId,
      }
    : {
        mcpServers: cfg.INTEGRATIONS_MCP_SERVERS_DEFAULT,
        toolsCacheMinutes: DEFAULT_MCP_TOOLS_CACHE_MINUTES,
        updatedAt: null,
        updatedByUserId: null,
      }
}

/** The `mcp` installation the servers' connections hang off, made on first use by the caller. */
export async function ensureMcpInstallation(scope: Pick<IntegrationsScope, 'db' | 'auth'>) {
  const { db, auth } = scope
  const tenantId = tenantOf(auth)
  const userId = auth.user.id
  await db
    .insert(integrationInstallations)
    .values({
      tenantId,
      integrationId: MCP_INTEGRATION_ID,
      enabled: true,
      // Whose connection a server takes is the server's `ownership`, set by an admin.
      policy: { allowUserConnections: true, extraScopes: [] },
      updatedByUserId: userId,
    })
    .onConflictDoNothing()
  const [installation] = await db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, MCP_INTEGRATION_ID)
      )
    )
  if (!installation) throw new Error('the mcp installation could not be made')
  return installation
}

async function exposuresOf(
  db: IntegrationsDatabase,
  tenantId: string,
  serverIds: readonly string[]
): Promise<ExposureRow[]> {
  if (serverIds.length === 0) return []
  return db
    .select()
    .from(integrationMcpToolExposures)
    .where(
      and(
        eq(integrationMcpToolExposures.tenantId, tenantId),
        inArray(integrationMcpToolExposures.serverId, [...serverIds])
      )
    )
}

/** The tools the server lists that are not `off`. */
function exposedCount(row: McpServerRow, exposures: readonly ExposureRow[]): number {
  const byName = new Map(
    exposures.filter(e => e.serverId === row.id).map(e => [e.toolName, e] as const)
  )
  return row.tools.filter(t => approvalOf(t, byName.get(t.name)) !== 'off').length
}

/**
 * The servers the reader could link their own account to, for Home: the organisation's setting is
 * on, the reader may read AI tool connections, the server takes a personal account and offers at
 * least one tool that is not Off. Only what the reader's own request may see.
 */
export async function mcpServersForOwnAccounts(
  scope: Pick<IntegrationsScope, 'db' | 'auth'> & { cfg: McpPolicyDefaults }
): Promise<McpServerRow[]> {
  const { db, cfg, auth } = scope
  const tenantId = tenantOf(auth)
  if (!auth.ability.can('read', mcpInstance(tenantId))) return []
  if (!policyOn((await readMcpPolicy(db, cfg, tenantId)).mcpServers)) return []
  const rows = await db
    .select()
    .from(integrationMcpServers)
    .where(
      and(
        eq(integrationMcpServers.tenantId, tenantId),
        inArray(integrationMcpServers.ownership, ['user', 'both'])
      )
    )
    .orderBy(integrationMcpServers.slug)
  const exposures = await exposuresOf(
    db,
    tenantId,
    rows.map(r => r.id)
  )
  return rows.filter(row => exposedCount(row, exposures) > 0)
}

/** A server on the wire: never a credential, a discovery or a registered client. */
export function toMcpServer(
  row: McpServerRow,
  exposures: readonly ExposureRow[]
): IntegrationMcpServer {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    url: row.url,
    auth: row.auth,
    ownership: row.ownership,
    shareOrganisationAccount: row.shareOrganisationAccount,
    // A value written any other way than the logo fetch is not shown.
    logo: row.logo && mcpLogoSchema.safeParse(row.logo).success ? row.logo : null,
    toolsFetchedAt: row.toolsFetchedAt,
    toolCount: row.tools.length,
    exposedToolCount: exposedCount(row, exposures),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdByUserId: row.createdByUserId,
    updatedByUserId: row.updatedByUserId,
  }
}

function toToolsResponse(
  row: McpServerRow,
  exposures: readonly ExposureRow[]
): IntegrationMcpServerToolsResponse {
  const mine = exposures.filter(e => e.serverId === row.id)
  const byName = new Map(mine.map(e => [e.toolName, e]))
  const listed = new Set(row.tools.map(t => t.name))
  // What the tool loop would make of each: the name agents call it by, or why it never can be.
  const shapes = mcpToolShapes(row.slug, row.tools)
  return {
    server: toMcpServer(row, mine),
    fetchedAt: row.toolsFetchedAt,
    tools: row.tools.map(tool => {
      const decision = byName.get(tool.name)
      const sideEffects = decision?.sideEffects ?? null
      const shape = shapes.get(tool.name)
      return {
        ...tool,
        approval: approvalOf(tool, decision),
        sideEffects,
        effectiveSideEffects: mcpToolSideEffects(tool, sideEffects),
        agentName: shape?.ok ? shape.agentName : null,
        problem: shape && !shape.ok ? shape.problem : null,
      }
    }),
    missing: mine.filter(e => !listed.has(e.toolName)).map(e => e.toolName),
  }
}

/**
 * The server `id` of the caller's organisation, for an admin's `action`. 404 when it is not there
 * or the caller may not even read the organisation's MCP servers; 403 when they may read but not
 * `action`.
 */
export async function loadMcpServerFor(
  scope: Pick<IntegrationsScope, 'db' | 'auth'>,
  id: string,
  action: 'read' | 'create' | 'update' | 'delete'
): Promise<McpServerRow> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  requireUuid(id, 'MCP server')
  const [row] = await db
    .select()
    .from(integrationMcpServers)
    .where(and(eq(integrationMcpServers.tenantId, tenantId), eq(integrationMcpServers.id, id)))
  const instance = mcpInstance(tenantId)
  if (!row || !auth.ability.can('read', instance)) throw new NotFoundError('Not found: MCP server')
  if (action !== 'read') assertCanOn(auth.ability, action, instance)
  return row
}

/**
 * A server the caller may connect to or use. An admin (who may `update` the organisation's MCP
 * servers) reaches any, refused 409 while the policy is off; anyone else reaches only one they
 * could list (the policy is on and a tool is not off), else the 404 of an absent one.
 */
export async function loadUsableMcpServer(
  scope: Pick<IntegrationsScope, 'db' | 'cfg' | 'auth'>,
  id: string
): Promise<McpServerRow> {
  const row = await loadMcpServerFor(scope, id, 'read')
  const tenantId = tenantOf(scope.auth)
  const policy = await readMcpPolicy(scope.db, scope.cfg, tenantId)
  const admitted = policyOn(policy.mcpServers)
  if (scope.auth.ability.can('update', mcpInstance(tenantId))) {
    if (!admitted) {
      throw new ConflictError(
        "The organisation's policy does not allow this server",
        'mcp_policy_refused'
      )
    }
    return row
  }
  const exposures = await exposuresOf(scope.db, tenantId, [row.id])
  if (!admitted || exposedCount(row, exposures) === 0) {
    throw new NotFoundError('Not found: MCP server')
  }
  return row
}

/** `GET /api/integrations/mcp/policy`. */
export async function getMcpPolicyAs(scope: IntegrationsScope): Promise<IntegrationMcpPolicy> {
  const { db, cfg, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  if (!auth.ability.can('read', mcpInstance(tenantId))) {
    throw new NotFoundError('Not found: MCP policy')
  }
  return readMcpPolicy(db, cfg, tenantId)
}

/** `PUT /api/integrations/mcp/policy`: `off` stops every server's tools at once. */
export async function updateMcpPolicyAs(
  scope: IntegrationsScope,
  request: UpdateIntegrationMcpPolicyRequest
): Promise<IntegrationMcpPolicy> {
  const { db, cfg, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const instance = mcpInstance(tenantId)
  if (!auth.ability.can('read', instance)) throw new NotFoundError('Not found: MCP policy')
  assertCanOn(auth.ability, 'update', instance)
  const before = await readMcpPolicy(db, cfg, tenantId)
  const after = {
    mcpServers: request.mcpServers ?? before.mcpServers,
    toolsCacheMinutes: request.toolsCacheMinutes ?? before.toolsCacheMinutes,
  }
  const values = {
    mcpServers: after.mcpServers,
    mcpToolsCacheMinutes: after.toolsCacheMinutes,
    updatedByUserId: auth.user.id,
  }
  await db
    .insert(integrationOrgSettings)
    .values({ tenantId, ...values })
    .onConflictDoUpdate({ target: integrationOrgSettings.tenantId, set: values })
  const changed = (['mcpServers', 'toolsCacheMinutes'] as const).filter(
    key => before[key] !== after[key]
  )
  if (changed.length > 0) {
    await recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'integration.updated',
        subjectType: 'Integration',
        subjectId: null,
        metadata: {
          integrationId: MCP_INTEGRATION_ID,
          changed,
          ...(changed.includes('mcpServers') && {
            mcpServersFrom: before.mcpServers,
            mcpServersTo: after.mcpServers,
          }),
          ...(changed.includes('toolsCacheMinutes') && {
            toolsCacheMinutesFrom: before.toolsCacheMinutes,
            toolsCacheMinutesTo: after.toolsCacheMinutes,
          }),
        },
      },
      auth.actor
    )
  }
  return readMcpPolicy(db, cfg, tenantId)
}

/**
 * `GET /api/integrations/mcp/servers`: every server for whoever may change them, else only the
 * ones the caller may use (the policy is on, a tool is not off).
 */
export async function listMcpServersAs(
  scope: IntegrationsScope
): Promise<IntegrationMcpServerListResponse> {
  const { db, cfg, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const instance = mcpInstance(tenantId)
  if (!auth.ability.can('read', instance)) return { items: [] }
  const rows = await db
    .select()
    .from(integrationMcpServers)
    .where(eq(integrationMcpServers.tenantId, tenantId))
    .orderBy(integrationMcpServers.slug)
  const exposures = await exposuresOf(
    db,
    tenantId,
    rows.map(r => r.id)
  )
  if (auth.ability.can('update', instance)) {
    return { items: rows.map(row => toMcpServer(row, exposures)) }
  }
  const policy = await readMcpPolicy(db, cfg, tenantId)
  return {
    items: rows
      .filter(row => policyOn(policy.mcpServers) && exposedCount(row, exposures) > 0)
      .map(row => toMcpServer(row, exposures)),
  }
}

async function recordExposureChange(
  scope: Pick<IntegrationsScope, 'db' | 'auth'>,
  change: IntegrationMcpExposureChanged
): Promise<void> {
  const { db, auth } = scope
  await recordActivityAs(
    db,
    {
      tenantId: tenantOf(auth),
      userId: auth.user.id,
      type: 'integration.mcp_exposure_changed',
      subjectType: 'Integration',
      subjectId: change.serverId,
      metadata: change as unknown as Record<string, unknown>,
    },
    auth.actor
  )
}

/**
 * Make the connection of `owner` to `server`, with its sealed credentials: the ability to
 * `create` on the draft (a member only their own, by default), the server's ownership, then one
 * row per owner per server (409 `already_connected` for a second).
 */
export async function createMcpConnection(
  scope: IntegrationsScope,
  server: McpServerRow,
  input: {
    readonly owner: 'org' | 'user'
    readonly credentials?: readonly { name: string; value: string; expiresAt?: Date | null }[]
  }
): Promise<ConnectionRow> {
  const { db, cfg, auth } = scope
  const tenantId = tenantOf(auth)
  assertMayConnectMcp(scope, server, input.owner)
  const installation = await ensureMcpInstallation(scope)
  let row: ConnectionRow | undefined
  try {
    ;[row] = await db
      .insert(integrationConnections)
      .values({
        tenantId,
        installationId: installation.id,
        integrationId: MCP_INTEGRATION_ID,
        ownerType: input.owner,
        ownerUserId: input.owner === 'user' ? auth.user.id : null,
        slot: server.id,
        label: server.title,
        mcpServerId: server.id,
        createdByUserId: auth.user.id,
      })
      .returning()
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('This owner already has a connection', 'already_connected')
    }
    throw error
  }
  if (!row) throw new Error('mcp connection insert returned no row')
  for (const credential of input.credentials ?? []) {
    await putCredential(db, cfg, { tenantId, connectionId: row.id }, credential)
  }
  recordConnectionActivity(scope, 'integration.connected', row)
  return row
}

/** May the caller connect `owner` to `server`? The ability on the draft, then the server's ownership. */
export function assertMayConnectMcp(
  scope: Pick<IntegrationsScope, 'auth'>,
  server: McpServerRow,
  owner: 'org' | 'user'
): void {
  const { auth } = scope
  const tenantId = tenantOf(auth)
  assertCanOn(
    auth.ability,
    'create',
    tenantInstance(
      'IntegrationConnection',
      {
        tenantId,
        integrationId: MCP_INTEGRATION_ID,
        ownerType: owner,
        ownerUserId: owner === 'user' ? auth.user.id : null,
      },
      tenantId
    )
  )
  if (server.ownership !== 'both' && server.ownership !== owner) {
    throw new ForbiddenError(
      `${server.title} does not allow ${owner === 'user' ? 'personal' : 'organisation'} connections`,
      'user_connections_off'
    )
  }
}

/** How long the address check waits for any answer. */
export const MCP_ADDRESS_CHECK_TIMEOUT_MS = 5_000

/**
 * Does anything answer at `url`? One `HEAD`, no credential, no redirect followed (`manual`: workerd
 * throws on `error`), cut off after `MCP_ADDRESS_CHECK_TIMEOUT_MS`. Any HTTP answer counts, a 401,
 * a 405 or a redirect included: the address names a server, which is all this asks. A failure to
 * reach it (no such name, refused, no answer in time) is a 422 naming the host, so a mistyped
 * address is caught before it is kept. The URL guard is asked again first, so nothing private is
 * ever called, however the service is reached.
 */
async function assertMcpServerAnswers(
  scope: Pick<IntegrationsScope, 'client'>,
  url: string
): Promise<void> {
  const target = guardedUrl(url)
  if (!target) throw new BadRequestError('The address is not one the app may call', 'invalid_url')
  const fetchImpl = scope.client?.fetch ?? fetch
  try {
    const response = await fetchImpl(target, {
      method: 'HEAD',
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(MCP_ADDRESS_CHECK_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => {})
  } catch {
    throw new ApiError(
      422,
      `Nothing answered at ${target.hostname}. Check the address.`,
      'mcp_server_unreachable'
    )
  }
}

/**
 * `POST /api/integrations/mcp/servers` → 201. The request is checked again here (the URL's guard,
 * the slug), not only by the route, so a service called any other way holds the same rule. The
 * address must answer (`assertMcpServerAnswers`). An organisation server with no sign-in, or with
 * the organisation's key, is connected at once; nothing else reaches the server until its tools
 * are refreshed.
 */
export async function addMcpServerAs(
  scope: IntegrationsScope,
  request: AddIntegrationMcpServerRequest
): Promise<IntegrationMcpServer> {
  const { db, cfg, units, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const instance = mcpInstance(tenantId)
  if (!auth.ability.can('read', instance)) throw new NotFoundError('Not found: MCP servers')
  assertCanOn(auth.ability, 'create', instance)
  const parsed = addIntegrationMcpServerRequestSchema.safeParse(request)
  if (!parsed.success) throw new ValidationError(parsed.error.issues)
  const body = parsed.data
  const policy = await readMcpPolicy(db, cfg, tenantId)
  if (!policyOn(policy.mcpServers)) {
    throw new ConflictError(
      'The organisation does not allow MCP servers. Change the policy first.',
      'mcp_policy_refused'
    )
  }
  if (registeredIntegration(units, body.slug)) {
    throw new ConflictError(
      'An integration already names its tools with that slug',
      'mcp_slug_taken'
    )
  }
  if (body.apiKey !== undefined && body.ownership === 'user') {
    throw new BadRequestError(
      'An organisation key needs a server the organisation connects',
      'invalid_credentials'
    )
  }
  // The site's logo is fetched with the address check (no sign-in needed: its `<link rel=icon>`
  // and favicon), so a server shows its logo from the moment it is added.
  const [, logo] = await Promise.all([
    assertMcpServerAnswers(scope, body.url),
    siteLogo(scope, body.url),
  ])
  await ensureMcpInstallation(scope)
  let row: McpServerRow | undefined
  try {
    ;[row] = await db
      .insert(integrationMcpServers)
      .values({
        tenantId,
        slug: body.slug,
        title: body.title,
        url: body.url,
        auth: body.auth,
        ownership: body.ownership,
        shareOrganisationAccount: body.shareOrganisationAccount ?? false,
        logo,
        createdByUserId: auth.user.id,
        updatedByUserId: auth.user.id,
      })
      .returning()
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('The organisation has a server with that slug', 'mcp_slug_taken')
    }
    throw error
  }
  if (!row) throw new Error('mcp server insert returned no row')
  const organisationConnects =
    body.ownership !== 'user' &&
    (body.auth.kind === 'none' || (body.auth.kind === 'api_key' && body.apiKey !== undefined))
  if (organisationConnects) {
    await createMcpConnection(scope, row, {
      owner: 'org',
      credentials:
        body.apiKey !== undefined ? [{ name: MCP_API_KEY_FIELD, value: body.apiKey.trim() }] : [],
    })
  }
  await recordExposureChange(scope, {
    serverId: row.id,
    slug: row.slug,
    server: 'added',
    tools: [],
  })
  return toMcpServer(row, [])
}

/** The logo of the site an MCP server's address is on, best effort: null when none is found. */
async function siteLogo(scope: IntegrationsScope, url: string): Promise<string | null> {
  try {
    return await fetchMcpLogo(scope.client?.fetch ?? fetch, url, [])
  } catch {
    return null
  }
}

/** Is `a` the same way of signing in as `b`? The kind decides; a key's place is the same key. */
function sameSignIn(a: McpServerRow['auth'], b: McpServerRow['auth']): boolean {
  return a.kind === b.kind
}

/** Is `a` exactly `b`, the key's place and header included? Field by field: jsonb reorders keys. */
function sameAuth(a: McpServerRow['auth'], b: McpServerRow['auth']): boolean {
  if (a.kind !== 'api_key' || b.kind !== 'api_key') return a.kind === b.kind
  return a.place === b.place && (a.headerName ?? null) === (b.headerName ?? null)
}

/**
 * `PATCH /api/integrations/mcp/servers/:id`: change its name, address or how it signs in, checked
 * as the add is, asking `update`. The slug never changes: its tools keep their names.
 *
 * **A new address or a new kind of sign-in is another server as far as credentials go**: the
 * address must answer first (`assertMcpServerAnswers`), then each connection's sign-in is revoked
 * at the old server (best effort, before anything is deleted, as a removal does), and in one
 * transaction every connection is deleted (its credentials and its owner's own choices with it),
 * the admin's choices for its tools too, and what was found about the old server (its tools,
 * their caching hints, the protocol, the sign-in discovery and any registered client, the logo).
 * An organisation server with no sign-in is connected again at once, as the add does; its tools
 * are listed when they are next checked, and the organisation's account is not shared until an admin says
 * so again. A new name, or the sharing alone, keeps everything.
 */
export async function updateMcpServerAs(
  scope: IntegrationsScope,
  id: string,
  request: UpdateIntegrationMcpServerRequest
): Promise<IntegrationMcpServer> {
  const { db, auth } = scope
  const row = await loadMcpServerFor(scope, id, 'update')
  const parsed = updateIntegrationMcpServerRequestSchema.safeParse(request)
  if (!parsed.success) throw new ValidationError(parsed.error.issues)
  const body = parsed.data
  const fields: NonNullable<IntegrationMcpExposureChanged['fields']> = []
  if (body.title !== undefined && body.title !== row.title) fields.push('title')
  if (body.url !== undefined && body.url !== row.url) fields.push('url')
  if (body.auth !== undefined && !sameAuth(body.auth, row.auth)) {
    fields.push('auth')
  }
  const share = body.shareOrganisationAccount
  if (share && row.ownership !== 'both') {
    throw new BadRequestError(
      `Only a connection that takes either kind of account shares the organisation's`,
      'nothing_to_share'
    )
  }
  if (share !== undefined && share !== row.shareOrganisationAccount) fields.push('sharing')
  if (fields.length === 0) {
    return toMcpServer(row, await exposuresOf(db, row.tenantId, [row.id]))
  }
  const nextAuth = body.auth ?? row.auth
  const nextUrl = body.url ?? row.url
  const reset = nextUrl !== row.url || !sameSignIn(nextAuth, row.auth)
  const scoped = and(
    eq(integrationMcpServers.tenantId, row.tenantId),
    eq(integrationMcpServers.id, row.id)
  )
  if (!reset) {
    const [updated] = await db
      .update(integrationMcpServers)
      .set({
        title: body.title ?? row.title,
        auth: nextAuth,
        shareOrganisationAccount: share ?? row.shareOrganisationAccount,
        updatedByUserId: auth.user.id,
      })
      .where(scoped)
      .returning()
    if (!updated) throw new NotFoundError('Not found: MCP server')
    await recordExposureChange(scope, {
      serverId: row.id,
      slug: row.slug,
      server: 'edited',
      fields,
      tools: [],
    })
    return toMcpServer(updated, await exposuresOf(db, row.tenantId, [row.id]))
  }

  const policy = await readMcpPolicy(db, scope.cfg, row.tenantId)
  if (!policyOn(policy.mcpServers)) {
    throw new ConflictError(
      'The organisation does not allow MCP servers. Change the policy first.',
      'mcp_policy_refused'
    )
  }
  const [, nextLogo] =
    nextUrl !== row.url
      ? await Promise.all([assertMcpServerAnswers(scope, nextUrl), siteLogo(scope, nextUrl)])
      : [undefined, row.logo]
  const exposures = await exposuresOf(db, row.tenantId, [row.id])
  const connections = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, row.tenantId),
        eq(integrationConnections.mcpServerId, row.id)
      )
    )
  for (const connection of connections) {
    // Best effort, while the old server's sign-in and the credential still exist: a server that
    // cannot be told never blocks the change.
    await revokeAtVendor(scope, connection)
  }
  const updated = await db.transaction(async tx => {
    const ids = connections.map(c => c.id)
    if (ids.length > 0) {
      await tx
        .delete(integrationCredentials)
        .where(
          and(
            eq(integrationCredentials.tenantId, row.tenantId),
            inArray(integrationCredentials.connectionId, ids)
          )
        )
      // A person's own choices for their connection's tools go with it (cascade).
      await tx
        .delete(integrationConnections)
        .where(
          and(
            eq(integrationConnections.tenantId, row.tenantId),
            inArray(integrationConnections.id, ids)
          )
        )
    }
    await tx
      .delete(integrationMcpToolExposures)
      .where(
        and(
          eq(integrationMcpToolExposures.tenantId, row.tenantId),
          eq(integrationMcpToolExposures.serverId, row.id)
        )
      )
    const [saved] = await tx
      .update(integrationMcpServers)
      .set({
        title: body.title ?? row.title,
        url: nextUrl,
        auth: nextAuth,
        // Sharing was of the account that went with the old server.
        shareOrganisationAccount: share ?? false,
        tools: [],
        toolsFetchedAt: null,
        toolsCache: null,
        protocol: null,
        oauth: null,
        oauthClientEnc: null,
        logo: nextLogo,
        updatedByUserId: auth.user.id,
      })
      .where(scoped)
      .returning()
    return saved
  })
  if (!updated) throw new NotFoundError('Not found: MCP server')
  for (const connection of connections) {
    recordConnectionActivity(scope, 'integration.removed', connection)
  }
  if (updated.ownership !== 'user' && updated.auth.kind === 'none') {
    await createMcpConnection(scope, updated, { owner: 'org' })
  }
  await recordExposureChange(scope, {
    serverId: row.id,
    slug: row.slug,
    server: 'edited',
    fields,
    tools: exposures.map(e => ({
      name: e.toolName,
      before: { approval: e.approval, sideEffects: e.sideEffects },
      after: null,
    })),
  })
  return toMcpServer(updated, [])
}

/** `GET /api/integrations/mcp/servers/:id/tools`: the cache with the admin's decisions. */
export async function listMcpToolsAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationMcpServerToolsResponse> {
  const row = await loadMcpServerFor(scope, id, 'update')
  return toToolsResponse(row, await exposuresOf(scope.db, row.tenantId, [row.id]))
}

/**
 * The connection a server's calls use, for whoever acts: with a person (`acting.userId`), their own
 * (`user`, `both`), else the organisation's where the server allows it (`both`, and for a model's tool
 * only while an admin shares it: `shareOrganisationAccount`); with none (a cron, the hourly probe), the
 * organisation's only. A disconnected one is no connection.
 */
export async function resolveMcpConnection(
  env: Pick<ClientEnv, 'db'>,
  server: McpServerRow,
  acting: ActingParty
): Promise<ConnectionRow | null> {
  const rows = await env.db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, server.tenantId),
        eq(integrationConnections.mcpServerId, server.id)
      )
    )
  return mcpConnectionFrom(rows, server, acting)
}

/** {@link resolveMcpConnection} over rows already read, which may be those of several servers. */
export function mcpConnectionFrom(
  rows: readonly ConnectionRow[],
  server: McpServerRow,
  acting: Pick<ActingParty, 'userId' | 'modelCall'>
): ConnectionRow | null {
  const requesterUserId = acting.userId
  const live = rows.filter(r => r.mcpServerId === server.id && r.state !== 'disconnected')
  const own = requesterUserId
    ? live.find(r => r.ownerType === 'user' && r.ownerUserId === requesterUserId)
    : undefined
  const org = live.find(r => r.ownerType === 'org')
  if (requesterUserId && server.ownership !== 'org' && own) return own
  if (server.ownership === 'org') return org ?? null
  if (server.ownership === 'both') {
    const lent = !acting.modelCall || requesterUserId === null || server.shareOrganisationAccount
    return lent ? (org ?? null) : null
  }
  return null
}

/**
 * The client id and secret the server's current authorization server knows the app by: the app's
 * document where that server takes one (as `mcp-connect.ts` chose at sign-in), else the client it
 * registered, and only its own: a registration with another issuer is never offered.
 */
export async function mcpOAuthApp(
  cfg: IntegrationsScope['cfg'],
  server: Pick<McpServerRow, 'id' | 'oauthClientEnc' | 'oauth'>
): Promise<{ clientId: string; clientSecret: string | null }> {
  const oauth = server.oauth
  if (!oauth || (oauth.clientIdMetadataDocument && mcpClientMetadataUsable(cfg))) {
    return { clientId: mcpClientMetadataUrl(cfg), clientSecret: null }
  }
  const stored = server.oauthClientEnc
    ? JSON.parse(
        await openSecret(cfg as never, server.oauthClientEnc, { aad: mcpOAuthClientAad(server.id) })
      )
    : null
  const registered = registeredClientFor(stored, oauth.issuer)
  if (!registered) {
    throw new IntegrationError('credential_missing', 'The app is not registered with this server')
  }
  return { clientId: registered.clientId, clientSecret: registered.clientSecret }
}

/**
 * The app's integrations callback (`callback.ts`'s `callbackUrl`, repeated here because that file
 * hands an MCP sign-in to `mcp-connect.ts`, which reads this one).
 */
export function mcpRedirectUri(cfg: Pick<IntegrationsScope['cfg'], 'APP_URL'>): string {
  return new URL('/api/integrations/callback', cfg.APP_URL).toString()
}

/** The URL of the app's own client metadata document: its client id with a server that takes one. */
export function mcpClientMetadataUrl(cfg: Pick<IntegrationsScope['cfg'], 'APP_URL'>): string {
  return new URL(MCP_CLIENT_METADATA_PATH, cfg.APP_URL).toString()
}

/**
 * The server knows apps only by a metadata document at the app's own address, and this app's
 * address (`APP_URL`: localhost, http) is one the server cannot fetch.
 */
export const NEEDS_PUBLIC_ADDRESS = (title: string, appUrl: string) =>
  new ApiError(
    502,
    `${title} signs in apps by their public web address, and this app is at ${new URL(appUrl).origin}, which it cannot reach. Run the app on a public https address to connect.`,
    'mcp_sign_in_unavailable'
  )

/**
 * Whether the app's own address can be a client id: an https URL on a public host. A local
 * development address cannot, and a server is then asked to register the app instead.
 */
export function mcpClientMetadataUsable(cfg: Pick<IntegrationsScope['cfg'], 'APP_URL'>): boolean {
  return guardedUrl(mcpClientMetadataUrl(cfg)) !== null
}

/**
 * The app as an OAuth client (a Client ID Metadata Document): a public client by the code flow
 * with PKCE, redirected only to the app's own integrations callback. Served at
 * `MCP_CLIENT_METADATA_PATH`; `client_id` is that URL, as a server that fetches it requires.
 */
export function mcpClientMetadata(cfg: Pick<IntegrationsScope['cfg'], 'APP_URL' | 'APP_NAME'>) {
  return {
    client_id: mcpClientMetadataUrl(cfg),
    client_name: cfg.APP_NAME,
    client_uri: new URL('/', cfg.APP_URL).toString(),
    redirect_uris: [mcpRedirectUri(cfg)],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

/**
 * `GET /api/integrations/client-metadata.json`: `mcpClientMetadata`, or the 404 `feature_disabled`
 * when the deployment does not ship integrations. No session: the document is public.
 */
export function clientMetadataDocument(
  cfg: IntegrationsScope['cfg'],
  units: readonly IntegrationUnit[]
): ReturnType<typeof mcpClientMetadata> {
  if (!shipsCoreFeature(cfg as never, units as never, INTEGRATIONS_FEATURE)) {
    throw new NotFoundError('Not found', ERROR_CODES.featureDisabled)
  }
  return mcpClientMetadata(cfg)
}

/**
 * A server row as the registration the client reads: its one host is the server's (the token
 * endpoint's host is pinned apart, for the refresh only), its auth the row's. An OAuth server not
 * yet discovered has no credential to carry: its client refuses every call.
 */
export function mcpRegistered(
  cfg: IntegrationsScope['cfg'],
  server: McpServerRow
): RegisteredIntegration {
  const host = new URL(server.url).hostname
  const auth = server.auth
  const oauth = server.oauth
  const declared: IntegrationAuth[] =
    auth.kind === 'api_key'
      ? [
          apiKeyAuth({
            fields: [{ name: MCP_API_KEY_FIELD, label: 'API key', secret: true }],
            place: auth.place,
            ...(auth.headerName ? { name: auth.headerName } : {}),
          }),
        ]
      : auth.kind === 'oauth2' && oauth
        ? [
            oauth2Auth({
              authorizeUrl: oauth.authorizationEndpoint,
              tokenUrl: oauth.tokenEndpoint,
              scopes: [...oauth.scopes],
              pkce: true,
              flows: ['auth_code'],
            }),
          ]
        : [noAuth]
  return {
    unit: 'kit-integrations',
    definition: {
      id: MCP_INTEGRATION_ID,
      title: server.title,
      description: 'A remote MCP server the organisation added.',
      hosts: [host],
      auth: declared,
      ownership: server.ownership,
    },
    ...(auth.kind === 'oauth2' && oauth
      ? {
          oauthClient: {
            app: () => mcpOAuthApp(cfg, server),
            issuer: oauth.issuer,
            issuerCredential: MCP_GRANT_ISSUER_FIELD,
            tokenParams: { resource: oauth.resource },
            tokenHosts: [new URL(oauth.tokenEndpoint).hostname],
          },
        }
      : {}),
  }
}

/** The integrations client for one connection to `server`, acting as `acting`. */
export function mcpClientFor(
  env: ClientEnv,
  server: McpServerRow,
  row: ConnectionRow,
  acting: ActingParty
) {
  if (server.auth.kind === 'oauth2' && !server.oauth) {
    throw new IntegrationError('credential_missing', 'The connection has no credential')
  }
  return createIntegrationClient(env, {
    registered: mcpRegistered(env.cfg, server),
    row,
    acting,
    baseUrl: null,
    product: server.slug,
  })
}

/**
 * A session with `server` over one connection's client, pinned and recorded. It starts from the era
 * the row remembers and writes back what it learns (`client/mcp-transport.ts`: the probe, the
 * fallback, the daily re-check of a legacy server).
 */
export function mcpSessionFor(
  env: ClientEnv,
  server: McpServerRow,
  row: ConnectionRow,
  acting: ActingParty
): McpSession {
  return createMcpSession(mcpClientFor(env, server, row, acting).fetch, server.url, env.mcpLimits, {
    known: server.protocol,
    now: env.now,
    clientName: env.cfg.APP_NAME,
    onProtocol: record => rememberProtocol(env, server, record),
  })
}

/** Keep what a session learned of the server's era on its row (by the row's tenant). */
async function rememberProtocol(
  env: Pick<ClientEnv, 'db'>,
  server: Pick<McpServerRow, 'tenantId' | 'id'>,
  record: McpProtocolRecord
): Promise<void> {
  await env.db
    .update(integrationMcpServers)
    .set({ protocol: record })
    .where(
      and(
        eq(integrationMcpServers.tenantId, server.tenantId),
        eq(integrationMcpServers.id, server.id)
      )
    )
}

/** Did a failure mean the server refused the credential? */
export function credentialRefused(error: unknown): boolean {
  return (
    (error instanceof McpClientError && error.code === 'unauthorized') ||
    (error instanceof IntegrationError &&
      (error.code === 'needs_reconnect' || error.code === 'token_refused'))
  )
}

/**
 * Health, for a server's connection: a session opens (`server/discover`, or a legacy server's
 * `initialize`). A refused credential needs a
 * reconnect; anything else is the server not answering. Never the server's text. With `logo` (a
 * person's Test connection, never the hourly check), the hello's icons fetch the logo again, best
 * effort: none found, or a failure, keeps the one there was. The hourly check (`scheduled`) lists the
 * tools instead when the kept list is older than the organisation keeps it.
 */
export async function probeMcpConnection(
  env: ClientEnv,
  row: ConnectionRow,
  acting: ActingParty,
  options: { readonly logo?: boolean; readonly scheduled?: boolean } = {}
): Promise<IntegrationHealth> {
  const server = await serverOfConnection(env, row)
  if (!server) return { ok: true }
  try {
    if (options.scheduled) {
      const { keepMs } = await mcpSettingsOf(env, row.tenantId)
      const due = relistDue(server, keepMs, (env.now ?? (() => new Date()))())
      if (due && relistConnectionId(server, row.id) === row.id) {
        // Listing opens a session too, so it is the check.
        await listAndCache(env, server, row, acting)
        return { ok: true }
      }
    }
    const hello = await mcpSessionFor(env, server, row, acting).open()
    if (options.logo) await refreshLogo(env, server, hello.icons)
    return { ok: true }
  } catch (error) {
    if (credentialRefused(error)) {
      return {
        ok: false,
        code: 'credential_refused',
        message: `${server.title} no longer accepts this sign-in. Reconnect to carry on.`,
        needsReconnect: true,
      }
    }
    return {
      ok: false,
      code: 'mcp_unreachable',
      message: `${server.title} did not answer. Try again, or check the server's address.`,
    }
  }
}

/** The server's logo fetched again from `icons` and its site; kept as it was when none is found. */
async function refreshLogo(
  env: ClientEnv,
  server: McpServerRow,
  icons: Parameters<typeof fetchMcpLogo>[2]
): Promise<void> {
  try {
    const logo = await fetchMcpLogo(env.fetch ?? fetch, server.url, icons)
    if (!logo || logo === server.logo) return
    await env.db
      .update(integrationMcpServers)
      .set({ logo })
      .where(
        and(
          eq(integrationMcpServers.tenantId, server.tenantId),
          eq(integrationMcpServers.id, server.id)
        )
      )
  } catch (err) {
    loggerFor(env.cfg as never, {}).warn({ err, server: server.slug }, 'MCP logo not refreshed')
  }
}

function envOf(scope: IntegrationsScope): ClientEnv {
  return { ...scope.client, db: scope.db, cfg: scope.cfg, units: scope.units }
}

/**
 * Every page of `tools/list` over `connection`, cached on the row with its caching hints. A tool
 * listed for the first time over the organisation's connection, or by someone who may manage the
 * servers (`byAdmin`), gets its starting choice as a row (`mcpDefaultApproval`), so a later change
 * of the server's hint never changes what the admin found. A listing over a member's own
 * connection writes no choice: the organisation's choices never start from what one person's
 * account was shown, and an unrecorded tool keeps its starting choice. With `logo`, the session's
 * hello names the server's icons and the logo is fetched again (`client/mcp-logo.ts`); none found
 * keeps the one there was.
 */
async function listAndCache(
  env: ClientEnv,
  server: McpServerRow,
  connection: ConnectionRow,
  acting: ActingParty,
  options: { readonly logo?: boolean; readonly byAdmin?: boolean } = {}
): Promise<McpServerRow> {
  const session = mcpSessionFor(env, server, connection, acting)
  const hello = options.logo ? await session.open() : null
  const list: McpToolList = await session.listTools()
  if (list.dropped.length > 0) {
    loggerFor(env.cfg as never, {}).warn(
      {
        integration: MCP_INTEGRATION_ID,
        server: server.slug,
        tools: list.dropped
          .slice(0, 20)
          .map(d => ({ name: d.name.slice(0, 128), reason: d.reason })),
      },
      'remote MCP tools left out: their definition is invalid'
    )
  }
  const tools = list.tools.flatMap(tool => {
    const parsed = integrationMcpToolSchema.safeParse(tool)
    return parsed.success ? [parsed.data] : []
  })
  const fetchedAt = (env.now ?? (() => new Date()))()
  const logo = hello ? await fetchMcpLogo(env.fetch ?? fetch, server.url, hello.icons) : null
  if (tools.length > 0 && (connection.ownerType === 'org' || options.byAdmin === true)) {
    await env.db
      .insert(integrationMcpToolExposures)
      .values(
        tools.map(tool => ({
          tenantId: server.tenantId,
          serverId: server.id,
          toolName: tool.name,
          approval: mcpDefaultApproval(tool, null),
        }))
      )
      .onConflictDoNothing()
  }
  const [updated] = await env.db
    .update(integrationMcpServers)
    .set({
      tools,
      ...(logo ? { logo } : {}),
      toolsFetchedAt: fetchedAt,
      toolsCache: {
        ttlMs: list.ttlMs,
        cacheScope: list.cacheScope,
        connectionId: connection.id,
        retryAt: null,
      },
    })
    .where(
      and(
        eq(integrationMcpServers.tenantId, server.tenantId),
        eq(integrationMcpServers.id, server.id)
      )
    )
    .returning()
  return updated ?? server
}

/** @deprecated No replacement: the organisation says how long a list is kept (`mcp_tools_cache_minutes`). */
export const MCP_TOOLS_MIN_FRESH_MS = 60_000

/**
 * Whose connection may fetch this server's list again: any, when the server said the list is
 * `public`; else only the one that fetched it, so one caller's list never replaces the shared one by
 * another's credential. Null: nobody's, and an admin's refresh fetches it.
 */
export function relistConnectionId(
  server: Pick<McpServerRow, 'toolsCache'>,
  using: string | null
): string | null {
  const cache = server.toolsCache
  if (!cache) return null
  return cache.cacheScope === 'public' && using ? using : cache.connectionId
}

/** Is the server's list one to ask for again: older than the organisation keeps it, and not just asked for? */
export function relistDue(
  server: Pick<McpServerRow, 'toolsCache' | 'toolsFetchedAt'>,
  keepMs: number,
  now: Date
): boolean {
  if (!server.toolsCache || !server.toolsFetchedAt) return false
  if (listFresh(server.toolsFetchedAt, keepMs, now)) return false
  const { retryAt } = server.toolsCache
  return !retryAt || Date.parse(retryAt) <= now.getTime()
}

/**
 * The server with its list fetched again now if it is due, for code that waits for it
 * (`client/mcp-direct.ts`); an answer never does (`client/tool-lists.ts`). When the fetch fails the
 * kept list stands, and it is not tried again for a while.
 */
export async function withFreshMcpTools(
  env: ClientEnv,
  server: McpServerRow,
  acting: ActingParty
): Promise<McpServerRow> {
  const now = (env.now ?? (() => new Date()))()
  const { keepMs } = await mcpSettingsOf(env, server.tenantId)
  if (!relistDue(server, keepMs, now)) return server
  const connection = await resolveMcpConnection(env, server, acting)
  if (!connection || connection.state === 'needs_reconnect') return server
  if (relistConnectionId(server, connection.id) !== connection.id) return server
  try {
    return await listAndCache(env, server, connection, acting)
  } catch (error) {
    if (!(error instanceof McpClientError || error instanceof IntegrationError)) throw error
    const toolsCache = {
      ...(server.toolsCache as McpToolsCache),
      retryAt: new Date(now.getTime() + RELIST_CLAIM_MS).toISOString(),
    }
    await env.db
      .update(integrationMcpServers)
      .set({ toolsCache })
      .where(
        and(
          eq(integrationMcpServers.tenantId, server.tenantId),
          eq(integrationMcpServers.id, server.id)
        )
      )
    return { ...server, toolsCache }
  }
}

/**
 * Fetch the list of the server `row` is a connection to, if it is still old and this connection may
 * (the `integrations.list-tools` job). Throws what the server answered; the kept list stands.
 */
export async function relistMcpServer(
  env: ClientEnv,
  row: ConnectionRow,
  acting: ActingParty
): Promise<void> {
  const server = await serverOfConnection(env, row)
  if (!server || relistConnectionId(server, row.id) !== row.id) return
  const [{ keepMs }, now] = [await mcpSettingsOf(env, row.tenantId), env.now?.() ?? new Date()]
  if (listFresh(server.toolsFetchedAt, keepMs, now)) return
  await listAndCache(env, server, row, acting)
}

async function serverOfConnection(
  env: Pick<ClientEnv, 'db'>,
  row: Pick<ConnectionRow, 'tenantId' | 'mcpServerId'>
): Promise<McpServerRow | undefined> {
  if (!row.mcpServerId) return undefined
  const [server] = await env.db
    .select()
    .from(integrationMcpServers)
    .where(
      and(
        eq(integrationMcpServers.tenantId, row.tenantId),
        eq(integrationMcpServers.id, row.mcpServerId)
      )
    )
  return server
}

/**
 * `POST /api/integrations/mcp/servers/:id/tools/refresh`: every page of `tools/list` (after the
 * probe or `initialize` the server's era needs), cached as the server gave them (a tool the cache's
 * schema refuses, or whose `x-mcp-header` is invalid, is left out) with its caching hints. Run as
 * the admin who asked, on their own connection where the server allows one, else the
 * organisation's. The logo is fetched again with it.
 */
export async function refreshMcpToolsAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationMcpServerToolsResponse> {
  const { auth } = scope
  const row = await loadMcpServerFor(scope, id, 'update')
  const acting: ActingParty = { actor: actorOfAuth(auth), userId: auth.user.id, actingAs: 'person' }
  const connection = await resolveMcpConnection(scope, row, acting)
  if (!connection) {
    throw new ConflictError('Connect to the server first', 'not_connected')
  }
  let updated: McpServerRow
  try {
    updated = await listAndCache(envOf(scope), row, connection, acting, {
      logo: true,
      byAdmin: true,
    })
  } catch (error) {
    if (error instanceof McpClientError || error instanceof IntegrationError) {
      throw new ApiError(
        502,
        credentialRefused(error)
          ? `${row.title} refused the sign-in. Reconnect it, then refresh.`
          : `${row.title} did not answer with its tools. Try again in a moment.`,
        'mcp_server_unreachable'
      )
    }
    throw error
  }
  return toToolsResponse(updated, await exposuresOf(scope.db, row.tenantId, [row.id]))
}

/**
 * The first connection to a server whose tools nobody has listed yet lists them (and fetches its
 * logo), as the person who connected, so an admin finds them with their starting choices. Best
 * effort: a failure leaves the list empty for Check for new tools, and never undoes the connection.
 */
export async function listToolsOnFirstConnection(
  scope: IntegrationsScope,
  serverId: string,
  connection: ConnectionRow
): Promise<void> {
  try {
    const [row] = await scope.db
      .select()
      .from(integrationMcpServers)
      .where(
        and(
          eq(integrationMcpServers.tenantId, connection.tenantId),
          eq(integrationMcpServers.id, serverId)
        )
      )
    if (!row || row.toolsFetchedAt !== null) return
    const acting: ActingParty = {
      actor: actorOfAuth(scope.auth),
      userId: scope.auth.user.id,
      actingAs: 'person',
    }
    await listAndCache(envOf(scope), row, connection, acting, {
      logo: true,
      byAdmin: scope.auth.ability.can('update', mcpInstance(connection.tenantId)),
    })
  } catch (err) {
    loggerFor(scope.cfg, {}).warn(
      { err, integration: MCP_INTEGRATION_ID, server: serverId },
      'mcp: could not list a server’s tools on its first connection'
    )
  }
}

/**
 * `PUT /api/integrations/mcp/servers/:id/tools`: set the tools named to `allow`, `ask` or `off`, and
 * set or clear their side-effect override; a field left out keeps its value. A name the server
 * never listed and nobody decided on is a 400. A write set to `allow` is recorded as asked: the
 * screen confirms it first. An override that makes an `allow` tool a write, with no approval in
 * the same entry, moves it to `ask`: nobody chose to let that write run unasked.
 */
export async function updateMcpToolsAs(
  scope: IntegrationsScope,
  id: string,
  request: UpdateIntegrationMcpToolsRequest
): Promise<IntegrationMcpServerToolsResponse> {
  const { db, auth } = scope
  const row = await loadMcpServerFor(scope, id, 'update')
  const before = await exposuresOf(db, row.tenantId, [row.id])
  const byName = new Map(before.map(e => [e.toolName, e]))
  const listedByName = new Map(row.tools.map(t => [t.name, t]))
  const known = new Set([...listedByName.keys(), ...byName.keys()])
  const unknown = request.tools.map(t => t.name).filter(name => !known.has(name))
  if (unknown.length > 0) {
    throw new BadRequestError(`${row.title} has no tool of that name`, 'unknown_tool', {
      unknown: unknown.slice(0, 20),
    })
  }
  const changed: IntegrationMcpExposureChanged['tools'] = []
  for (const tool of request.tools) {
    const was = byName.get(tool.name)
    const listed = listedByName.get(tool.name) ?? { readOnlyHint: null }
    const wasApproval = approvalOf(listed, was)
    const wasSideEffects = was?.sideEffects ?? null
    const sideEffects = tool.sideEffects === undefined ? wasSideEffects : tool.sideEffects
    const nowWrites =
      mcpToolSideEffects(listed, sideEffects) === 'write' &&
      mcpToolSideEffects(listed, wasSideEffects) === 'read'
    const approval =
      tool.approval ?? (nowWrites && wasApproval === 'allow' ? ('ask' as const) : wasApproval)
    const values = { approval, sideEffects, updatedByUserId: auth.user.id }
    await db
      .insert(integrationMcpToolExposures)
      .values({ tenantId: row.tenantId, serverId: row.id, toolName: tool.name, ...values })
      .onConflictDoUpdate({
        target: [
          integrationMcpToolExposures.tenantId,
          integrationMcpToolExposures.serverId,
          integrationMcpToolExposures.toolName,
        ],
        set: values,
      })
    if (!was || wasApproval !== approval || wasSideEffects !== sideEffects) {
      changed.push({
        name: tool.name,
        before: was ? { approval: wasApproval, sideEffects: wasSideEffects } : null,
        after: { approval, sideEffects },
      })
    }
  }
  if (changed.length > 0) {
    await db
      .update(integrationMcpServers)
      .set({ updatedByUserId: auth.user.id })
      .where(
        and(eq(integrationMcpServers.tenantId, row.tenantId), eq(integrationMcpServers.id, row.id))
      )
    await recordExposureChange(scope, {
      serverId: row.id,
      slug: row.slug,
      server: null,
      tools: changed,
    })
  }
  return toToolsResponse(row, await exposuresOf(db, row.tenantId, [row.id]))
}

/**
 * `DELETE /api/integrations/mcp/servers/:id` → 204: each connection's sign-in revoked at the server
 * (best effort, `revoke.ts`), then the server, its connections with their credentials, and its
 * decisions, in the database (cascades). The audit names every tool's decision as it was.
 */
export async function removeMcpServerAs(scope: IntegrationsScope, id: string): Promise<void> {
  const { db } = scope
  const row = await loadMcpServerFor(scope, id, 'delete')
  const exposures = await exposuresOf(db, row.tenantId, [row.id])
  const connections = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, row.tenantId),
        eq(integrationConnections.mcpServerId, row.id)
      )
    )
  for (const connection of connections) {
    // Best effort, as a disconnect: a server that cannot be told never blocks the removal.
    await revokeAtVendor(scope, connection)
    await deleteCredentials(db, { tenantId: row.tenantId, connectionId: connection.id })
  }
  await db
    .delete(integrationMcpServers)
    .where(
      and(eq(integrationMcpServers.tenantId, row.tenantId), eq(integrationMcpServers.id, row.id))
    )
  await recordExposureChange(scope, {
    serverId: row.id,
    slug: row.slug,
    server: 'removed',
    tools: exposures.map(e => ({
      name: e.toolName,
      before: { approval: e.approval, sideEffects: e.sideEffects },
      after: null,
    })),
  })
}
