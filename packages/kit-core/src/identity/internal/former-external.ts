/**
 * Deleting the account of an external person who has left (`provisionFor(ctx, id).deleteFormerExternal`):
 * the one place in the kit that deletes a `users` row. It goes only when nothing in the deployment
 * still needs it, and the organisations the person left keep that they did (`identity/erased-departures.ts`).
 *
 * One transaction, holding the row `FOR UPDATE` from before the first question to the end. Whatever
 * would give the person something new writes a row that refers to theirs (a membership, a session, a
 * file) or locks it (`site-redemption.ts`), so it either committed before, and is seen here, or waits
 * and then finds nobody: a link's redemption starts again from the address, and reads the departure
 * this wrote; anything else fails on its foreign key. A staff invitation takes the row's lock by its
 * address (`org/invitations.ts`). An outside one does not: it stands, and makes a new account.
 *
 * What goes with the row is each table's own `ON DELETE`: what is the person's (sessions, sign-in
 * links to providers, keys, settings, group places, notifications, conversations) is deleted, and what
 * is the organisation's (activity, runs, documents, usage) stays with nobody named. `files` cascades
 * too, and a file may be the organisation's, so a person who still has one is kept. What is keyed by the
 * address and not by the person goes here: their links and their decided requests for access. The log of
 * each organisation they left forgets the address too. One that only ever invited them keeps its own
 * record of the invitation.
 */
import { and, eq, gt, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import { blankAddress } from '../../activity/internal/activity-writer'
import type { CoreConfig } from '../../config'
import { type KitDatabase, ownerDatabase, pgErrorCode } from '../../db/client'
import { files } from '../../files/internal/tables/files'
import type { Logger } from '../../observability/logger'
import { departuresOf, membershipHistoryOf } from '../../org/departures'
import { tenantUsers } from '../../org/internal/tables/tenant-users'
import { teamInvitations } from '../../org/tables/team-invitations'
import type { Actor } from '../../permissions/internal/actor'
import { DepartureKeyUnreadable, recordErasedDeparture } from '../erased-departures'
import { accessRequests } from '../tables/access-requests'
import { magicLinkTokens } from '../tables/magic-link-tokens'
import { users } from '../tables/users'

/** Why the account stays, for the log. */
type Kept =
  | 'not_found'
  | 'global_admin'
  | 'not_external'
  | 'blocked'
  | 'member'
  | 'invited'
  | 'access_requested'
  | 'has_files'
  | 'referenced'
  | 'no_encryption_key'
  | 'encryption_key_unreadable'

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
  const keep = (reason: Kept, pg?: string) => {
    logger.info({ tenantId, userId, reason, pg }, 'former external person: account kept')
    return false
  }
  if (!config.OAUTH_ENCRYPTION_KEY) return keep('no_encryption_key')
  try {
    const kept = await ownerDatabase(deps.db).transaction(tx => erase(tx, deps, input))
    if (kept) return keep(kept)
  } catch (err) {
    if (err instanceof DepartureKeyUnreadable) return keep('encryption_key_unreadable')
    // Class 23, a broken constraint: a table of the app's own that refuses to lose the person, or has
    // no room for nobody where they were; or an organisation just deleted.
    const pg = pgErrorCode(err)
    if (pg?.startsWith('23')) return keep('referenced', pg)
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
  const departures = await departuresOf(tx, userId)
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
  const theirRequests = or(
    eq(accessRequests.userId, userId),
    sql`lower(${accessRequests.email}) = lower(${user.email})`
  )
  const [asking] = await tx
    .select({ id: accessRequests.id })
    .from(accessRequests)
    .where(and(theirRequests, eq(accessRequests.status, 'pending')))
    .limit(1)
  if (asking) return 'access_requested'
  const [file] = await tx
    .select({ id: files.id })
    .from(files)
    .where(eq(files.ownerUserId, userId))
    .limit(1)
  if (file) return 'has_files'

  // An organisation from before departures were recorded has only its log, which goes by the account.
  const left = new Set(departures.map(d => d.tenantId))
  const logged = (await membershipHistoryOf(tx, userId)).filter(d => !left.has(d.tenantId))
  // In one order, so two deletions that write to the same organisations cannot deadlock.
  const all = [...departures, ...logged].sort((a, b) => (a.tenantId < b.tenantId ? -1 : 1))
  for (const departure of all) {
    await recordErasedDeparture(tx, config, { ...departure, email: user.email })
  }
  await blankAddress(tx, { tenantIds: all.map(d => d.tenantId), email: user.email })
  await tx.delete(accessRequests).where(theirRequests)
  // Not an invitation that still stands: another organisation's, or one from after they left.
  await tx
    .delete(magicLinkTokens)
    .where(
      and(
        sql`${magicLinkTokens.email} = lower(${user.email})`,
        or(
          isNull(magicLinkTokens.intentKind),
          ne(magicLinkTokens.intentKind, 'invite'),
          isNotNull(magicLinkTokens.consumedAt),
          lte(magicLinkTokens.expiresAt, new Date())
        )
      )
    )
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
