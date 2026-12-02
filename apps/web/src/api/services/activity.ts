/**
 * Activity log writer. Every write route appends one row through `defer(() =>
 * recordActivity(...))` — fire-and-forget via `waitUntil`, so a failed audit write is logged, never
 * surfaced. Also called inside transactions (tenant create) where the caller passes the `tx`.
 *
 * The feed's reader is `listActivity` (`routes/activity.ts`): the tenant role must hold `read
 * ActivityEvent` in the matrix (`holdsIn`), and the feed is scoped to the auth context's tenant
 * before any filter.
 */
import type { ActivityListQuery, ActivityMetadata } from '@rocketflare/shared/activity'
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { activityEvents } from '../../db/schema/activity-events'
import { users } from '../../db/schema/users'
import { holdsIn } from '../middleware/permissions'
import type { AuthContext } from '../types'
import { ForbiddenError } from '../utils/core/errors'
import { asCount, pageWindow } from '../utils/routes/pagination'
import { writeActivity } from './activity-writer'

export interface ActivityInput {
  tenantId: string
  userId: string | null
  /** Dotted event name, e.g. `member.invited`, `api_key.created`. */
  type: string
  subjectType?: string | null
  subjectId?: string | null
  metadata?: ActivityMetadata
}

export async function recordActivity(db: KitDatabase, input: ActivityInput): Promise<void> {
  await writeActivity(db, input, null)
}

/** Who reads the feed, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface ActivityReadScope {
  db: KitDatabase
  tenantId: string
  /** The tenant role, the platform flag, and the ability whose matrix is asked. */
  auth: Pick<AuthContext, 'isGlobalAdmin' | 'tenantUser' | 'ability'>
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
      .select({ event: activityEvents, actorName: users.name, actorEmail: users.email })
      .from(activityEvents)
      .leftJoin(users, eq(users.id, activityEvents.userId))
      .where(where)
      .orderBy(desc(activityEvents.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(activityEvents).where(where),
  ])
  // The actor columns stay off the feed's answer until its contract carries them.
  const items = rows.map(({ event: { actorKind, actorUnit, actorVia, ...event }, ...r }) => ({
    ...event,
    actor: r.actorName && r.actorEmail ? { name: r.actorName, email: r.actorEmail } : null,
  }))
  return { items, total: asCount(total?.count) }
}
