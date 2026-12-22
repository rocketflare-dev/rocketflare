/**
 * What happens to connections when a person's membership ends or they are blocked, in the
 * transaction that ended it:
 *
 * - **Their own connections are deleted**, credentials with them. (A removed membership already
 *   cascades them in the database, through the composite foreign key; this covers a block, which
 *   ends access without deleting the membership.)
 * - **Organisation connections they made are flagged `needs_reconnect`, not deleted**: the
 *   organisation's integration keeps its data and an admin reconnects it with a service account.
 *
 * **A removed membership revokes first.** Deleting the membership cascades the person's
 * connections away in the database, credentials with them, before `onMembershipEnded` runs, so the
 * unit's `beforeMembershipEnded` (`revokeConnectionsOf`) asks each vendor to revoke while the
 * credentials still exist. It runs BEFORE the operation's transaction, on the database: a vendor
 * call never holds a transaction open, and the credential is kept until the vendor has answered or
 * the attempt has failed. Every path that deletes a membership calls it (removal, leaving, an
 * identity provider's sync, a support row ending). Best effort and under the revocation timeout
 * (`./revoke.ts`): a vendor that does not answer never keeps the person in. A block deletes nothing, so `onMembershipEnded`
 * deletes (without a revocation call: a blocked person may be reinstated and the credentials are
 * the organisation's to clean up with Disconnect).
 */
import type {
  BeforeMembershipEndedContext,
  MembershipEnded,
} from '@rocketflare/kit-core/units/units'
import { and, eq, ne } from 'drizzle-orm'
import type { IntegrationsConfig } from './config'
import type { IntegrationsDatabase } from './internal/database'
import type { IntegrationUnit } from './registry'
import { revokeAtVendor } from './revoke'
import { integrationConnections } from './schema'

/**
 * Revoke at the vendor every connection of the person whose membership is about to end, one after
 * another. Returns how many it asked and how many the vendor did not take. Never throws.
 */
export async function revokeConnectionsOf(
  db: IntegrationsDatabase,
  ctx: BeforeMembershipEndedContext,
  event: MembershipEnded,
  client?: Parameters<typeof revokeAtVendor>[0]['client']
): Promise<{ revoked: number; failed: number }> {
  if (!event.tenantId) return { revoked: 0, failed: 0 }
  const rows = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, event.tenantId),
        eq(integrationConnections.ownerType, 'user'),
        eq(integrationConnections.ownerUserId, event.userId),
        ne(integrationConnections.state, 'disconnected')
      )
    )
  let failed = 0
  for (const row of rows) {
    const note = await revokeAtVendor(
      {
        db,
        cfg: ctx.config as unknown as IntegrationsConfig,
        units: ctx.units as readonly IntegrationUnit[],
        acting: { actor: ctx.actor, userId: event.userId, actingAs: 'member_leaving' },
        logger: ctx.logger,
        ...(client && { client }),
      },
      row
    )
    if (note) failed++
  }
  return { revoked: rows.length - failed, failed }
}

export async function endConnectionsOf(
  tx: IntegrationsDatabase,
  event: MembershipEnded
): Promise<{ deleted: number; flagged: number }> {
  const ofTenant = (column: typeof integrationConnections.tenantId) =>
    event.tenantId ? eq(column, event.tenantId) : undefined
  const deleted = await tx
    .delete(integrationConnections)
    .where(
      and(
        eq(integrationConnections.ownerType, 'user'),
        eq(integrationConnections.ownerUserId, event.userId),
        ofTenant(integrationConnections.tenantId)
      )
    )
    .returning({ id: integrationConnections.id })
  const flagged = await tx
    .update(integrationConnections)
    .set({
      state: 'needs_reconnect',
      lastProblem: {
        code: 'connected_by_left_member',
        message:
          'The person who connected this account is no longer in the organisation. Reconnect it with an account the organisation owns.',
        at: new Date(),
      },
    })
    .where(
      and(
        eq(integrationConnections.ownerType, 'org'),
        eq(integrationConnections.createdByUserId, event.userId),
        ne(integrationConnections.state, 'disconnected'),
        ofTenant(integrationConnections.tenantId)
      )
    )
    .returning({ id: integrationConnections.id })
  return { deleted: deleted.length, flagged: flagged.length }
}
