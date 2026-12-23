/**
 * Who is calling `/mcp`: an access token → its grant → the person, as a member of the grant's
 * organisation, right now.
 *
 * Every check is re-read on every call, because each can change between two calls and none of
 * them may be cached on the grant: the membership and its role, the block, the tenant's status,
 * the tenant's MCP switch and its "who can connect" policy, the groups (visibility), the feature
 * flags. The answer is the same `AuthContext` a cookie request gets, with one deliberate
 * narrowing: **`isGlobalAdmin` is always false**. A client acts as the person's MEMBERSHIP — a
 * platform admin's cross-tenant reach never leaves the app through an AI client.
 *
 * Failure modes, which a client treats differently, so they are never mixed up:
 * - **401 `invalid_token`** + the `WWW-Authenticate` challenge — the TOKEN is the problem (none,
 *   unknown, expired, revoked, lapsed, or issued for another URL). The client signs in again.
 * - **403** — the token is fine and the PERSON may not use it here (blocked, not a member, support,
 *   outside the policy, the tenant suspended, MCP off). Signing in again would change nothing, so
 *   it must not send the client round the authorization loop.
 */

import { unitAutonomyLimits } from '@rocketflare/kit-ai/tool-loop/internal/surface-limits'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { McpScope, McpSettings } from '@rocketflare/kit-contracts/mcp'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { listFeatureFlagRows } from '@rocketflare/kit-core/features/internal/features'
import { ForbiddenError, UnauthorizedError } from '@rocketflare/kit-core/http/errors'
import { tenantAuthContext } from '@rocketflare/kit-core/http/middleware/auth'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { emailDomainAllowed } from '@rocketflare/kit-core/identity/admission'
import { listUserDomainGrants } from '@rocketflare/kit-core/org/internal/domain-grants'
import { listDomainSettings } from '@rocketflare/kit-core/org/internal/domain-settings'
import { listUserGroups } from '@rocketflare/kit-core/org/internal/groups'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { roleProperties } from '@rocketflare/kit-core/permissions/roles'
import { tenants, tenantUsers, users } from '@rocketflare/kit-core/schema'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import type { McpConfig } from '../config'
import type { McpGrantRow } from '../schema'
import type { McpDatabase } from './database'
import { getMcpSettings, mayConnect } from './settings'
import { findMcpAccessToken, mcpResourceMetadataUrl } from './tokens'

export interface McpCaller {
  grant: McpGrantRow
  scopes: McpScope[]
  auth: AuthContext & { tenantId: string; tenant: { id: string; name: string; slug: string } }
  settings: McpSettings
}

/**
 * The 401 a client acts on: RFC 6750 `Bearer` with RFC 9728's `resource_metadata`, which is how
 * it finds the authorization server. `scope` is the baseline a client should ask for.
 */
export class McpChallengeError extends UnauthorizedError {
  readonly challenge: string
  constructor(resource: string, description?: string) {
    super(description ?? 'An access token is required', ERROR_CODES.invalidToken)
    const parts = [`resource_metadata="${mcpResourceMetadataUrl(resource)}"`, `scope="mcp:read"`]
    if (description) parts.push(`error="invalid_token"`, `error_description="${description}"`)
    this.challenge = `Bearer ${parts.join(', ')}`
  }
}

function bearerOf(header: string | undefined): string | undefined {
  const match = header ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null
  return match?.[1]
}

export interface ResolveMcpCallerInput {
  db: McpDatabase
  cfg: McpConfig
  authorization: string | undefined
  /** The URL this request arrived on — `/mcp` or `/mcp/t/<slug>`; the grant must be for it. */
  resource: string
  /** The app's units (`unitsOf(c)`): the member's grants, features and open units are built over them. */
  units: readonly CoreUnit[]
  contracts: KitContracts
  now?: Date
  /**
   * The message lists or calls tools (`tools/list`, `tools/call`): the organisation's unit limits
   * are read with the member, so the tool list's read of them is free.
   */
  forTools?: boolean
}

export async function resolveMcpCaller(input: ResolveMcpCallerInput): Promise<McpCaller> {
  const { db, cfg, resource } = input
  const now = input.now ?? new Date()
  const token = bearerOf(input.authorization)
  if (!token) throw new McpChallengeError(resource)
  // API keys, CLI keys and session tokens all miss here: only an access token minted for a grant
  // is looked up, and anything else answers exactly like an unknown token.
  const grant = await findMcpAccessToken(db, cfg, token, now)
  if (!grant) throw new McpChallengeError(resource, 'The access token is invalid or expired')
  if (grant.resource !== resource) {
    throw new McpChallengeError(resource, 'The access token was issued for another server URL')
  }

  const member = await resolveMcpMember(db, cfg, {
    units: input.units,
    contracts: input.contracts,
    userId: grant.userId,
    tenantId: grant.tenantId,
    sessionId: `mcp:${grant.id}`,
    ...(input.forTools && { autonomyLimits: true }),
  })
  if (!member) throw new McpChallengeError(resource, 'The access token is invalid or expired')
  const { auth, settings } = member
  return {
    grant,
    scopes: grant.scopes.filter((s): s is McpScope => s === 'mcp:read' || s === 'mcp:write'),
    auth,
    settings,
  }
}

export interface McpMember {
  auth: McpCaller['auth']
  settings: McpSettings
  role: MembershipRole
}

/**
 * The person as a member who may use an AI client in this organisation RIGHT NOW, or a 403 naming
 * why not — the one admission rule, shared by `/mcp` (every call) and the consent screen (which
 * organisations it offers, and again when it approves). `null` only when the user row is gone.
 */
export async function resolveMcpMember(
  db: McpDatabase,
  cfg: McpConfig,
  input: {
    units: readonly CoreUnit[]
    contracts: KitContracts
    userId: string
    tenantId: string
    sessionId: string
    /**
     * Read the organisation's unit limits with the rest (`unitAutonomyLimits`, remembered for the
     * invocation): the caller is about to build the tool list, which reads them.
     */
    autonomyLimits?: boolean
  }
): Promise<McpMember | null> {
  // Every read starts together: the member's row and what their access is built from. The row is
  // judged first, so a blocked person, a non-member or a suspended organisation is refused exactly
  // as before; the other reads are then simply not used.
  const [[row], groups, flagRows, settings, domainGrants, domainSettings] = await Promise.all([
    db
      .select({ user: users, role: tenantUsers.role, tenant: tenants })
      .from(users)
      .leftJoin(
        tenantUsers,
        and(eq(tenantUsers.userId, users.id), eq(tenantUsers.tenantId, input.tenantId))
      )
      .leftJoin(tenants, eq(tenants.id, input.tenantId))
      .where(eq(users.id, input.userId))
      .limit(1),
    listUserGroups(db, input.tenantId, input.userId),
    listFeatureFlagRows(db, input.tenantId),
    getMcpSettings(db, input.tenantId, cfg),
    listUserDomainGrants(db, input.tenantId, input.userId),
    listDomainSettings(db, input.tenantId),
    input.autonomyLimits ? unitAutonomyLimits(db, input.tenantId) : undefined,
  ])
  if (!row) return null
  if (row.user.blockedAt) throw new ForbiddenError('Account is blocked', ERROR_CODES.blocked)
  // A grant outlives the sign-in that made it: `ALLOWED_EMAIL_DOMAINS` holds at every call, and
  // the consent screen offers (and approves) nothing to a person outside it.
  if (!emailDomainAllowed(cfg, row.user.email)) {
    throw new ForbiddenError(
      'This email address is not in a domain this app accepts',
      ERROR_CODES.emailDomainNotAllowed
    )
  }
  if (!row.role || !row.tenant) {
    throw new ForbiddenError(
      'You are no longer a member of this organisation',
      ERROR_CODES.mcpNotAllowed
    )
  }
  if (row.tenant.status === 'suspended') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
  if (roleProperties(roleMatrixOf(input.units), row.role).platform) {
    throw new ForbiddenError(
      'A support role cannot use an AI client in an organisation',
      ERROR_CODES.mcpNotAllowed
    )
  }

  const tenant = { id: row.tenant.id, name: row.tenant.name, slug: row.tenant.slug }
  const auth = await tenantAuthContext(cfg, {
    units: input.units,
    contracts: input.contracts,
    user: row.user,
    tenant,
    role: row.role,
    groups,
    flagRows,
    domainGrants,
    domainSettings,
    sessionId: input.sessionId,
    isGlobalAdmin: false,
    actorKind: 'mcp',
  })
  if (!auth.features.includes('mcp') || !settings.enabled) {
    throw new ForbiddenError(
      'AI clients are turned off for this organisation',
      ERROR_CODES.mcpDisabled
    )
  }
  if (
    !mayConnect(
      settings,
      row.role,
      groups.map(g => g.id),
      roleMatrixOf(input.units)
    )
  ) {
    throw new ForbiddenError(
      'You are not among the people this organisation lets connect an AI client',
      ERROR_CODES.mcpNotAllowed
    )
  }
  return { auth: { ...auth, tenantId: tenant.id, tenant }, settings, role: row.role }
}
