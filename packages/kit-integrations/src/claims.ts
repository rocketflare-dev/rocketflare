/**
 * Single-flight claims for refreshing a connection's token. A claim is a row, never a `Map`: the
 * caller whose insert wins refreshes, the rest wait and read the new token. A holder that died is
 * outlasted by `expiresAt`: the next caller takes the expired row over in one statement, so two
 * callers never both win.
 */
import { and, eq, lt } from 'drizzle-orm'
import type { IntegrationsDatabase } from './internal/database'
import { integrationRefreshClaims } from './schema'

/** A claim the caller holds; hand it back to `releaseRefreshClaim`. */
export interface RefreshClaim {
  readonly connectionId: string
  readonly claimedBy: string
}

/**
 * Try to claim the refresh of one connection of `tenantId`. Returns the claim, or `null` when
 * someone else's live claim holds it.
 */
export async function claimRefresh(
  db: IntegrationsDatabase,
  scope: { tenantId: string; connectionId: string },
  ttlSeconds: number,
  now = new Date()
): Promise<RefreshClaim | null> {
  const claimedBy = crypto.randomUUID()
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000)
  const inserted = await db
    .insert(integrationRefreshClaims)
    .values({ tenantId: scope.tenantId, connectionId: scope.connectionId, claimedBy, expiresAt })
    .onConflictDoNothing()
    .returning({ id: integrationRefreshClaims.id })
  if (inserted.length > 0) return { connectionId: scope.connectionId, claimedBy }
  // Someone holds it. Take it over only if their claim has lapsed: one conditional update, so of
  // two callers that both see the lapse, exactly one's update matches.
  const taken = await db
    .update(integrationRefreshClaims)
    .set({ claimedBy, claimedAt: now, expiresAt })
    .where(
      and(
        eq(integrationRefreshClaims.tenantId, scope.tenantId),
        eq(integrationRefreshClaims.connectionId, scope.connectionId),
        lt(integrationRefreshClaims.expiresAt, now)
      )
    )
    .returning({ id: integrationRefreshClaims.id })
  return taken.length > 0 ? { connectionId: scope.connectionId, claimedBy } : null
}

/** Release a claim the caller holds. A claim someone took over after it lapsed is left alone. */
export async function releaseRefreshClaim(
  db: IntegrationsDatabase,
  scope: { tenantId: string },
  claim: RefreshClaim
): Promise<void> {
  await db
    .delete(integrationRefreshClaims)
    .where(
      and(
        eq(integrationRefreshClaims.tenantId, scope.tenantId),
        eq(integrationRefreshClaims.connectionId, claim.connectionId),
        eq(integrationRefreshClaims.claimedBy, claim.claimedBy)
      )
    )
}
