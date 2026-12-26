/**
 * Activity log writer. Every write route appends one row through `defer(() =>
 * recordActivityAs(db, input, actor))` — fire-and-forget via `waitUntil`, so a failed audit write is
 * logged, never surfaced. Also called inside transactions (tenant create) where the caller passes
 * the `tx`. The actor is who the row was written as (`actor_kind`, `actor_unit`, `actor_via`): the
 * request's person (`auth.actor`), a job's (`ctx.actor`), a dispatcher's unit. `userId` keeps its
 * meaning — the person the row is about acting, as the caller names them.
 *
 * The feed's reader is `listActivity` (`routes/activity.ts`): the tenant role must hold `read
 * ActivityEvent` in the matrix (`holdsIn`), and the feed is scoped to the auth context's tenant
 * before any filter.
 */
import type { ActivityListQuery, ActivityMetadata } from '@rocketflare/kit-contracts/activity'
import { and, eq, gte, lte, sql } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { newestFirst } from '../db/internal/order'
import { ForbiddenError } from '../http/errors'
import { holdsIn } from '../http/middleware/internal/permissions'
import { asCount, pageWindow } from '../http/pagination'
import type { AuthContext } from '../http/types'
import { users } from '../identity/tables/users'
import { namedTo, personIn, withoutExternal } from '../org/external-members'
import type { Actor } from '../permissions/internal/actor'
import { unseenActors, writeActivity } from './internal/activity-writer'
import { activityEvents } from './internal/tables/activity-events'

const ACTOR = { name: users.name, email: users.email, isGlobalAdmin: users.isGlobalAdmin }

export interface ActivityInput {
  tenantId: string
  userId: string | null
  /** Dotted event name, e.g. `member.invited`, `api_key.created`. */
  type: string
  subjectType?: string | null
  subjectId?: string | null
  metadata?: ActivityMetadata
}

/**
 * Append one row to the tenant's activity log, written as `actor`. The argument is required: pass
 * the actor at hand (`auth.actor`, `ctx.actor`); `undefined` or `null` writes the three actor
 * columns null and is only right where no actor exists (a job enqueued before jobs carried one).
 * A person acting in an organisation they are not a member of (a global admin's support visit) is
 * recorded as they are, never refused.
 */
export async function recordActivityAs(
  db: KitDatabase,
  input: ActivityInput,
  actor: Actor | null | undefined
): Promise<void> {
  await writeActivity(db, input, actor)
}

/** Who reads the feed, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface ActivityReadScope {
  db: KitDatabase
  tenantId: string
  /**
   * The tenant role, the platform flag, and the ability whose matrix is asked; `actor` is who
   * reads (the feed answers the same rows to every reader the matrix admits).
   */
  auth: Pick<AuthContext, 'isGlobalAdmin' | 'tenantUser' | 'ability' | 'actor'>
}

/**
 * One page of the tenant's activity feed, newest first, filtered by type / subject / time range,
 * each row with its actor's name and email (null once the person is gone). 403 unless the tenant
 * role holds `read ActivityEvent` in the matrix (owner, admin and support in the kit's) or a
 * global admin. Asked of the matrix on the tenant role: a domain grant does not count, and nor
 * does a unit's grant on the subject.
 */
export async function listActivity(scope: ActivityReadScope, query: ActivityListQuery) {
  const { db, tenantId, auth } = scope
  if (!holdsIn(auth, undefined, 'read', 'ActivityEvent')) {
    throw new ForbiddenError('Only admins can read the activity log')
  }
  const where = and(
    eq(activityEvents.tenantId, tenantId),
    query.type ? eq(activityEvents.type, query.type) : undefined,
    query.subjectType ? eq(activityEvents.subjectType, query.subjectType) : undefined,
    query.subjectId ? eq(activityEvents.subjectId, query.subjectId) : undefined,
    query.from ? gte(activityEvents.createdAt, query.from) : undefined,
    query.to ? lte(activityEvents.createdAt, query.to) : undefined
  )
  const { limit, offset } = pageWindow(query)
  const [rows, [total]] = await Promise.all([
    db
      .select({ event: activityEvents, actor: ACTOR })
      .from(activityEvents)
      .leftJoin(users, eq(users.id, activityEvents.userId))
      .where(where)
      .orderBy(newestFirst(activityEvents.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(activityEvents).where(where),
  ])
  // With the three actor columns: who each row was written as (`actorKind`, `actorUnit`, `actorVia`).
  const unseen = await unseenActors(
    db,
    rows.flatMap(r => [r.actor ? null : r.event.userId, personIn(r.event)])
  )
  // The row stays; whose it is, and who acted, is withheld from a reader who may not know of an
  // external user.
  const named = await namedTo(
    db,
    tenantId,
    auth,
    rows.flatMap(r => [r.event.userId, personIn(r.event)])
  )
  const items = rows.map(({ event, ...r }) => {
    const who = r.actor ?? unseen.get(event.userId ?? '')
    const shown = who && named({ userId: event.userId, isGlobalAdmin: who.isGlobalAdmin })
    const about = personIn(event)
    const isGlobalAdmin = unseen.get(about ?? '')?.isGlobalAdmin ?? false
    const row = withoutExternal(auth, event, named({ userId: about, isGlobalAdmin }))
    return { ...row, actor: shown ? { name: who.name, email: who.email } : null }
  })
  return { items, total: asCount(total?.count) }
}
