/**
 * Connections (grants) as people see them: an admin lists and revokes every connection in their
 * organisation; a person lists and revokes their own across organisations. And the lifecycle rule
 * — a person removed from an organisation, or blocked, loses their connections there in the same
 * transaction, the way their pending invitations end.
 *
 * Revocation is a column (`revoked_at`), read on every `/mcp` call and every refresh, so it takes
 * effect on the client's next request. A connection that has ended stays in the list with how it
 * ended, so an admin can still see who connected what.
 */
import type { McpScope } from '@rocketflare/kit-contracts/mcp'
import type { McpConnection } from '@rocketflare/kit-contracts/oauth'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ownerDatabase } from '@rocketflare/kit-core/db/client'
import { NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { tenants, users } from '@rocketflare/kit-core/schema'
import { and, count, desc, eq, gte, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { McpConfig } from './config'
import type { McpDatabase } from './internal/database'
import { mcpGrantLapsed } from './internal/tokens'
import { mcpGrants, mcpToolCalls, oauthClients } from './schema'

const DAY_MS = 24 * 60 * 60 * 1000

export type ConnectionStatusFilter = 'live' | 'all'

function statusOf(
  cfg: McpConfig,
  grant: { revokedAt: Date | null; expiresAt: Date; lastUsedAt: Date },
  now: Date
): McpConnection['status'] {
  if (grant.revokedAt) return 'revoked'
  if (grant.expiresAt.getTime() <= now.getTime()) return 'expired'
  return mcpGrantLapsed(cfg, grant, now) ? 'idle' : 'live'
}

/** Connections in one organisation (`tenantId`) or of one person (`userId`), newest first. */
export async function listMcpConnections(
  db: McpDatabase,
  cfg: McpConfig,
  filter: { tenantId?: string; userId?: string; status: ConnectionStatusFilter },
  now = new Date()
): Promise<McpConnection[]> {
  const rows = await db
    .select({
      grant: mcpGrants,
      tenant: { id: tenants.id, name: tenants.name, slug: tenants.slug },
      user: { id: users.id, email: users.email, name: users.name },
    })
    .from(mcpGrants)
    .innerJoin(tenants, eq(tenants.id, mcpGrants.tenantId))
    .innerJoin(users, eq(users.id, mcpGrants.userId))
    .where(
      and(
        isNotNull(mcpGrants.activatedAt),
        filter.tenantId ? eq(mcpGrants.tenantId, filter.tenantId) : undefined,
        filter.userId ? eq(mcpGrants.userId, filter.userId) : undefined,
        filter.status === 'live' ? isNull(mcpGrants.revokedAt) : undefined
      )
    )
    .orderBy(desc(mcpGrants.createdAt))
    .limit(500)
  const ids = rows.map(r => r.grant.id)
  // The registered clients are the deployment's, in a table the app role may not read.
  const clientIds = [...new Set(rows.map(r => r.grant.clientId))]
  const names = new Map(
    clientIds.length === 0
      ? []
      : (
          await ownerDatabase(db)
            .select({ id: oauthClients.clientId, name: oauthClients.clientName })
            .from(oauthClients)
            .where(inArray(oauthClients.clientId, clientIds))
        ).map(client => [client.id, client.name] as const)
  )
  const counts = new Map<string, number>()
  if (ids.length > 0) {
    const tenantIds = [...new Set(rows.map(r => r.grant.tenantId))]
    const calls = await db
      .select({ grantId: mcpToolCalls.grantId, calls: count() })
      .from(mcpToolCalls)
      .where(
        and(
          inArray(mcpToolCalls.tenantId, tenantIds),
          inArray(mcpToolCalls.grantId, ids),
          gte(mcpToolCalls.createdAt, new Date(now.getTime() - 30 * DAY_MS))
        )
      )
      .groupBy(mcpToolCalls.grantId)
    for (const c of calls) if (c.grantId) counts.set(c.grantId, Number(c.calls))
  }
  return rows
    .map(({ grant, tenant, user }) => ({
      id: grant.id,
      tenant,
      user,
      client: {
        clientId: grant.clientId,
        name: names.get(grant.clientId) ?? null,
        verifiedHost: hostOf(grant.clientId),
      },
      scopes: grant.scopes as McpScope[],
      resource: grant.resource,
      createdAt: grant.createdAt,
      lastUsedAt: grant.lastUsedAt,
      expiresAt: grant.expiresAt,
      calls30d: counts.get(grant.id) ?? 0,
      status: statusOf(cfg, grant, now),
      revokedAt: grant.revokedAt,
      revokeReason: grant.revokeReason,
    }))
    .filter(c => filter.status === 'all' || c.status === 'live')
}

function hostOf(clientId: string): string {
  try {
    return new URL(clientId).host
  } catch {
    return clientId
  }
}

type Revoker = {
  byUserId: string | null
  reason: string
  by: 'admin' | 'self' | 'lifecycle'
  /** What each row is written as: the admin or the person; none for the lifecycle rule. */
  actor: Actor | null | undefined
}

/** Revoke the given live grants, one activity row each. Answers how many ended. */
async function revokeWhere(
  db: McpDatabase,
  where: ReturnType<typeof and>,
  revoker: Revoker,
  now: Date
): Promise<number> {
  const ended = await db
    .update(mcpGrants)
    .set({ revokedAt: now, revokedByUserId: revoker.byUserId, revokeReason: revoker.reason })
    .where(and(where, isNull(mcpGrants.revokedAt)))
    .returning({
      id: mcpGrants.id,
      tenantId: mcpGrants.tenantId,
      clientId: mcpGrants.clientId,
      userId: mcpGrants.userId,
    })
  for (const grant of ended) {
    await recordActivityAs(
      db,
      {
        tenantId: grant.tenantId,
        userId: revoker.byUserId,
        type: 'mcp.client_revoked',
        subjectType: 'McpGrant',
        subjectId: grant.id,
        metadata: {
          clientId: grant.clientId,
          userId: grant.userId,
          reason: revoker.reason,
          by: revoker.by,
        },
      },
      revoker.actor
    )
  }
  return ended.length
}

/** An admin revokes one connection in their organisation; 404 for one that is not in it. */
export async function revokeTenantConnection(
  db: McpDatabase,
  input: { tenantId: string; grantId: string; actorUserId: string; actor: Actor | undefined },
  now = new Date()
): Promise<void> {
  const [grant] = await db
    .select({ id: mcpGrants.id })
    .from(mcpGrants)
    .where(and(eq(mcpGrants.tenantId, input.tenantId), eq(mcpGrants.id, input.grantId)))
  if (!grant) throw new NotFoundError('Connection not found')
  await revokeWhere(
    db,
    and(eq(mcpGrants.tenantId, input.tenantId), eq(mcpGrants.id, input.grantId)),
    { byUserId: input.actorUserId, reason: 'revoked_by_admin', by: 'admin', actor: input.actor },
    now
  )
}

/** "Revoke all" — every live connection in the organisation. */
export function revokeAllTenantConnections(
  db: McpDatabase,
  input: { tenantId: string; actorUserId: string; actor: Actor | undefined },
  now = new Date()
): Promise<number> {
  return revokeWhere(
    db,
    and(eq(mcpGrants.tenantId, input.tenantId)),
    { byUserId: input.actorUserId, reason: 'revoked_by_admin', by: 'admin', actor: input.actor },
    now
  )
}

/** A person revokes one of their own connections (any organisation); 404 for anyone else's. */
export async function revokeOwnConnection(
  db: McpDatabase,
  input: { userId: string; grantId: string; actor: Actor | undefined },
  now = new Date()
): Promise<void> {
  // The person's own grant, in whichever organisation it was made: found by owner, then revoked
  // under that organisation's id like every other write to a tenant table.
  const [grant] = await db
    .select({ id: mcpGrants.id, tenantId: mcpGrants.tenantId })
    .from(mcpGrants)
    .where(and(eq(mcpGrants.userId, input.userId), eq(mcpGrants.id, input.grantId)))
  if (!grant) throw new NotFoundError('Connection not found')
  await revokeWhere(
    db,
    and(
      eq(mcpGrants.tenantId, grant.tenantId),
      eq(mcpGrants.userId, input.userId),
      eq(mcpGrants.id, grant.id)
    ),
    { byUserId: input.userId, reason: 'revoked_by_user', by: 'self', actor: input.actor },
    now
  )
}

/**
 * The lifecycle rule, for the caller's transaction: removing someone from an organisation
 * (`tenantId`) or blocking them (every organisation) ends their connections there. Role, group
 * and policy changes need nothing — every call re-reads them.
 */
export function revokeMcpGrantsOf(
  tx: McpDatabase,
  input: {
    userId: string
    tenantId?: string
    reason: 'member_removed' | 'blocked'
    actorUserId?: string
  },
  now = new Date()
): Promise<number> {
  return revokeWhere(
    tx,
    and(
      eq(mcpGrants.userId, input.userId),
      input.tenantId ? eq(mcpGrants.tenantId, input.tenantId) : undefined
    ),
    // A unit's membership-ended hook carries the acting person's id, not an actor.
    { byUserId: input.actorUserId ?? null, reason: input.reason, by: 'lifecycle', actor: null },
    now
  )
}
