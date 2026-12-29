/**
 * In-app notifications: `notify()` inserts the row that IS the truth; when the caller passes
 * its `Realtime`, a `notification.created` nudge goes to that user's sockets through `waitUntil`
 * and the bell re-queries, and `kit.notification.created` goes to the units that subscribe to it
 * (`events/internal/notification-events.ts`). Both wait for the commit when `db` is a transaction, and a
 * rollback drops them (`afterCommit`). Producers: invitation accepted, member joined, access request
 * decided, an agent run waiting on a decision (marked read again by `markNotificationsReadByData`
 * once the ask is over), a connection that needs attention.
 *
 * The inbox (`routes/notifications.ts`) is `listMyNotifications`, `countMyUnread` and
 * `markMyNotificationsRead`: each asserts its `Notification` action from the `auth.ability` it is
 * handed, and every query is scoped by `(tenant_id, user_id)` from the auth context — a person
 * reads and marks only their own notifications, admins included.
 */
import type {
  MarkNotificationsReadRequest,
  NotificationData,
  NotificationListQuery,
} from '@rocketflare/kit-contracts/notifications'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { afterCommit } from '../db/internal/ended-transactions'
import { newestFirst } from '../db/internal/order'
import { asCount, pageWindow } from '../http/pagination'
import type { AuthContext } from '../http/types'
import { assertCan } from '../permissions/internal/assert-can'
import {
  type CreatedNotification,
  nudgeUser,
  nudgeUsers,
  type Realtime,
  realtimeEvent,
} from '../realtime/internal/realtime'
import { type Notification, notifications } from './tables/notifications'

export interface NotifyInput {
  tenantId: string
  userId: string
  type: string
  title: string
  body?: string | null
  data?: NotificationData
}

export async function notify(
  db: KitDatabase,
  input: NotifyInput,
  realtime?: Realtime
): Promise<void> {
  const [row] = await db
    .insert(notifications)
    .values({
      tenantId: input.tenantId,
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      data: input.data ?? {},
    })
    .returning({ id: notifications.id })
  if (!realtime) return
  afterCommit(db, () => {
    nudgeUser(
      realtime,
      input.userId,
      realtimeEvent('notification.created', input.tenantId, {
        id: row?.id,
        type: input.type,
        title: input.title,
      })
    )
    announce(realtime, input, row ? [{ id: row.id, userId: input.userId }] : [])
  })
}

/** Hand the committed rows to the handle's announcer: all of them in one deferred piece of work. */
function announce(
  realtime: Realtime,
  input: Pick<NotifyInput, 'tenantId' | 'type'>,
  rows: readonly { id: string; userId: string }[]
): void {
  const tell = realtime.announceNotifications
  if (!tell || rows.length === 0) return
  const created: CreatedNotification[] = rows.map(row => ({
    notificationId: row.id,
    userId: row.userId,
    type: input.type,
  }))
  realtime.defer(() => tell(input.tenantId, created))
}

/** Same notification to several users (e.g. every owner/admin of a tenant). */
export async function notifyMany(
  db: KitDatabase,
  userIds: string[],
  input: Omit<NotifyInput, 'userId'>,
  realtime?: Realtime
) {
  const unique = [...new Set(userIds)]
  if (unique.length === 0) return
  const rows = await db
    .insert(notifications)
    .values(
      unique.map(userId => ({
        tenantId: input.tenantId,
        userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        data: input.data ?? {},
      }))
    )
    .returning({ id: notifications.id, userId: notifications.userId })
  if (!realtime) return
  afterCommit(db, () => {
    nudgeUsers(
      realtime,
      unique,
      realtimeEvent('notification.created', input.tenantId, {
        type: input.type,
        title: input.title,
      })
    )
    announce(realtime, input, rows)
  })
}

/**
 * Mark read every unread notification of `type` whose `data[key]` is one of `values` — what a
 * producer calls once the thing a notification asked about is over (an agent's question answered,
 * expired or settled with its run), so the bell stops counting a question nobody can answer. With
 * `realtime`, each affected user's bell is nudged to re-count.
 */
export async function markNotificationsReadByData(
  db: KitDatabase,
  tenantId: string,
  type: string,
  key: string,
  values: string[],
  realtime?: Realtime
): Promise<number> {
  if (values.length === 0) return 0
  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.tenantId, tenantId),
        eq(notifications.type, type),
        isNull(notifications.readAt),
        inArray(sql`${notifications.data} ->> ${key}`, values)
      )
    )
    .returning({ id: notifications.id, userId: notifications.userId })
  // Every reader's bell re-counts, not only the person who answered.
  if (rows.length > 0) {
    nudgeUsers(
      realtime,
      [...new Set(rows.map(row => row.userId))],
      realtimeEvent('notification.read', tenantId)
    )
  }
  return rows.length
}

/**
 * Reword every unread notification of `type` whose `data[key]` is one of `values`: what a producer
 * calls when the thing a notification asks about is HALF done, so the notification says what is
 * left (its new `body` and `data`) instead of leading to a part already done. The unread count does
 * not move, so no bell is nudged.
 */
export async function rewordNotificationsByData(
  db: KitDatabase,
  tenantId: string,
  type: string,
  key: string,
  values: string[],
  words: { body: string; data: NotificationData }
): Promise<number> {
  if (values.length === 0) return 0
  const rows = await db
    .update(notifications)
    .set({ body: words.body, data: words.data })
    .where(
      and(
        eq(notifications.tenantId, tenantId),
        eq(notifications.type, type),
        isNull(notifications.readAt),
        inArray(sql`${notifications.data} ->> ${key}`, values)
      )
    )
    .returning({ id: notifications.id })
  return rows.length
}

// ---- The caller's inbox ------------------------------------------------------------------------

/** Whose inbox, in which tenant: both from the auth context, never the request. */
export interface InboxScope {
  db: KitDatabase
  tenantId: string
  /** Only its `ability` (asserted) and `user.id` (the owner predicate) are read. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
  /** Where marking read is told: the person's other windows and their phone count again. */
  realtime?: Realtime
}

/** The tenant AND owner predicate every inbox query starts from. */
function ownInbox(tenantId: string, userId: string) {
  return and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId))
}

/** The caller's notifications, newest first, one page, optionally unread only (`GET /`). */
export async function listMyNotifications(
  scope: InboxScope,
  query: NotificationListQuery
): Promise<{ items: Notification[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Notification')
  const where = and(
    ownInbox(tenantId, auth.user.id),
    query.unreadOnly ? isNull(notifications.readAt) : undefined
  )
  const { limit, offset } = pageWindow(query)
  const [items, [total]] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(where)
      .orderBy(newestFirst(notifications.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(notifications).where(where),
  ])
  return { items, total: asCount(total?.count) }
}

/** How many of the caller's notifications are unread (`GET /unread-count`). */
export async function countMyUnread(scope: InboxScope): Promise<number> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'Notification')
  const [row] = await db
    .select({ count: sql`count(*)` })
    .from(notifications)
    .where(and(ownInbox(tenantId, auth.user.id), isNull(notifications.readAt)))
  return asCount(row?.count)
}

/**
 * Mark the caller's unread notifications read — the listed `ids`, or all (`POST /read`). An id of
 * someone else's notification is skipped, never marked. Answers how many changed, and with
 * `realtime` tells that person's other windows and devices when any did.
 */
export async function markMyNotificationsRead(
  scope: InboxScope,
  request: MarkNotificationsReadRequest
): Promise<number> {
  const { db, tenantId, auth, realtime } = scope
  assertCan(auth.ability, 'update', 'Notification')
  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        ownInbox(tenantId, auth.user.id),
        isNull(notifications.readAt),
        'ids' in request ? inArray(notifications.id, request.ids) : undefined
      )
    )
    .returning({ id: notifications.id })
  if (rows.length > 0) {
    nudgeUsers(realtime, [auth.user.id], realtimeEvent('notification.read', tenantId))
  }
  return rows.length
}
