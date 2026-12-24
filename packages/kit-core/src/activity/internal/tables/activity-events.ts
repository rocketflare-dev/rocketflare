/**
 * `activity_events` — the generic per-tenant audit log and the example fact source for
 * the analytics cubes. Append-only, but for the address of a deleted account (`../activity-writer.ts`): `type` is what happened, `subjectType`/`subjectId` what it
 * happened to, `userId` who did it (NULL for system / cron), `metadata` the details
 * (`activityMetadataSchema`). The `(tenant_id, created_at DESC)` index serves both the activity
 * feed and time-bucketed analytics.
 */
import type { ActivityMetadata } from '@rocketflare/kit-contracts/activity'
import { relations } from 'drizzle-orm'
import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from '../../../db/internal/columns'
import { tenantIsolation } from '../../../db/internal/rls'
import { users } from '../../../identity/tables/users'
import { tenants } from '../../../org/tables/tenants'
import type { ActorKind, ActorVia } from '../../../permissions/internal/actor'

export const activityEvents = pgTable(
  'activity_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Dotted event name, e.g. `member.invited`, `api_key.created`. */
    type: text('type').notNull(),
    /** Entity kind the event is about (`TenantMember`, `Invitation`, …); NULL for tenant-wide. */
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    metadata: jsonb('metadata').$type<ActivityMetadata>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Who it acted as (`permissions/internal/actor.ts`): `person`, `system` or `public`; with the
     * unit of a system actor and the credential of a person. NULL for a row written before the
     * columns existed, or by a writer handed no actor.
     */
    actorKind: text('actor_kind').$type<ActorKind>(),
    actorUnit: text('actor_unit'),
    actorVia: text('actor_via').$type<ActorVia>(),
  },
  table => [
    index('activity_events_tenant_created_idx').on(table.tenantId, table.createdAt.desc()),
    // "Everything that happened to this entity".
    index('activity_events_subject_idx').on(table.tenantId, table.subjectType, table.subjectId),
    tenantIsolation('activity_events'),
  ]
)

export const activityEventsRelations = relations(activityEvents, ({ one }) => ({
  tenant: one(tenants, { fields: [activityEvents.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [activityEvents.userId], references: [users.id] }),
}))

export type ActivityEvent = typeof activityEvents.$inferSelect
export type NewActivityEvent = typeof activityEvents.$inferInsert
