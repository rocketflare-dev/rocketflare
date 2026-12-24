/**
 * Deleting the account of an external person who has left (`provisionFor(ctx, id).deleteFormerExternal`):
 * the one place in the kit that deletes a `users` row. It goes only when nothing in the deployment
 * still needs it, and the organisations the person left keep that they did (`org/erased-departures.ts`).
 *
 * One transaction, holding the row `FOR UPDATE` from before the first question to the end. Whatever
 * would give the person something new writes a row that refers to theirs (a membership, a session, a
 * file) or locks it (`site-redemption.ts`), so it either committed before, and is seen here, or waits
 * and then finds nobody: a link's redemption starts again from the address, and reads the departure
 * this wrote; anything else fails on its foreign key. An invitation is keyed by address, so one that
 * arrives in the same moment stands, and makes a new account.
 *
 * What goes with the row is each table's own `ON DELETE`: what is the person's (sessions, sign-in
 * links to providers, keys, settings, group places, notifications, conversations) is deleted, and what
 * is the organisation's (activity, runs, documents, usage) stays with nobody named. `files` cascades
 * too, and a file may be the organisation's, so a person who still has one is kept.
 */
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import { type KitDatabase, ownerDatabase, pgErrorCode } from '../../db/client'
import { files } from '../../files/internal/tables/files'
import type { Logger } from '../../observability/logger'
import { recordErasedDeparture } from '../../org/erased-departures'
import { tenantUsers } from '../../org/internal/tables/tenant-users'
import { teamInvitations } from '../../org/tables/team-invitations'
import { tenantDepartures } from '../../org/tables/tenant-departures'
import type { Actor } from '../../permissions/internal/actor'
import { users } from '../tables/users'

/** Why the account stays, for the log. */
type Kept =
  | 'not_found'
  | 'global_admin'
  | 'not_external'
  | 'blocked'
  | 'member'
  | 'invited'
  | 'has_files'
  | 'referenced'
  | 'no_encryption_key'

/** Whether the account is gone, or was already. Why not is logged, and no caller's to pass on. */
export async function deleteFormerExternal(
  deps: {
    db: KitDatabase
    config: CoreConfig
    logger: Pick<Logger, 'info' | 'warn'>
    actor: Actor | undefined
  },
  input: { tenantId: string; userId: string }
): Promise<boolean> {
  const { config, logger } = deps
  const { tenantId, userId } = input
  const keep = (reason: Kept) => {
    logger.info({ tenantId, userId, reason }, 'former external person: account kept')
    return false
  }
  if (!config.OAUTH_ENCRYPTION_KEY) return keep('no_encryption_key')
  try {
    const kept = await ownerDatabase(deps.db).transaction(tx => erase(tx, deps, input))
    if (kept) return keep(kept)
  } catch (err) {
    // A table of the app's own that refuses to lose the person, or an organisation just deleted.
    if (pgErrorCode(err) === '23503') return keep('referenced')
    throw err
  }
  logger.info({ tenantId, userId }, 'former external person: account deleted')
  return true
}

async function erase(
  tx: KitDatabase,
  { config, actor }: { config: CoreConfig; actor: Actor | undefined },
  { tenantId, userId }: { tenantId: string; userId: string }
): Promise<Kept | null> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
  if (!user) return 'not_found'
  // In one order, so two deletions that write to the same organisations cannot deadlock.
  const departures = await tx
    .select({ tenantId: tenantDepartures.tenantId, departedAt: tenantDepartures.departedAt })
    .from(tenantDepartures)
    .where(eq(tenantDepartures.userId, userId))
    .orderBy(asc(tenantDepartures.tenantId))
  // Somebody who never was in the caller's organisation is nobody it may ask about.
  if (!departures.some(d => d.tenantId === tenantId)) return 'not_found'
  if (user.isGlobalAdmin) return 'global_admin'
  if (!user.externalOnly) return 'not_external'
  // A block is kept on the row: without it they would be a stranger at the next sign-in.
  if (user.blockedAt) return 'blocked'
  const [member] = await tx
    .select({ id: tenantUsers.tenantId })
    .from(tenantUsers)
    .where(eq(tenantUsers.userId, userId))
    .limit(1)
  if (member) return 'member'
  const [invited] = await tx
    .select({ id: teamInvitations.id })
    .from(teamInvitations)
    .where(
      and(
        sql`lower(${teamInvitations.email}) = lower(${user.email})`,
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt),
        gt(teamInvitations.expiresAt, new Date())
      )
    )
    .limit(1)
  if (invited) return 'invited'
  const [file] = await tx
    .select({ id: files.id })
    .from(files)
    .where(eq(files.ownerUserId, userId))
    .limit(1)
  if (file) return 'has_files'

  for (const departure of departures) {
    await recordErasedDeparture(tx, config, { ...departure, email: user.email })
  }
  await tx.delete(users).where(eq(users.id, userId))
  const by = actor?.kind === 'person' && actor.userId !== userId ? actor : null
  await recordActivityAs(
    tx,
    {
      tenantId,
      userId: by?.userId ?? null,
      type: 'member.account_deleted',
      subjectType: 'TenantMember',
      subjectId: userId,
    },
    by ?? (actor?.kind === 'system' ? actor : null)
  )
  return null
}
