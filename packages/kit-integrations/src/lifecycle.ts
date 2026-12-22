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
 * No credential is revoked at the vendor here: a removed membership has already cascaded the
 * person's connections away (credentials with them) before this runs, and a hook in the removal's
 * transaction has neither the keys nor should it call a vendor. Disconnect and remove revoke (`./revoke.ts`).
 */
import type { MembershipEnded } from '@rocketflare/kit-core/units/units'
import { and, eq, ne } from 'drizzle-orm'
import type { IntegrationsDatabase } from './internal/database'
import { integrationConnections } from './schema'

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
