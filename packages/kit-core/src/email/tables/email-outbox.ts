/**
 * `email_outbox` — one transactional email between the change that caused it and its send. The
 * `email.send` job carries only this row's id, so the recipient and the rendered message never
 * travel in a queue message (which the platform stores outside the database's region). The caller
 * writes the row beside its cause, in the same transaction where it has one, then enqueues.
 *
 * - **Content is short-lived.** `recipient`, `subject`, `html`, `text`, `link` and `from_name` are set while
 *   the row is `pending` and cleared when it settles: `sent` (the provider took it), `logged` (no
 *   sender configured: the dev fallback logged it), `dropped` (its organisation was no longer
 *   active). What stays is what support needs: `reason`, the tenant, the status, the provider's id
 *   and the times. A row the queue gave up on keeps its content until the nightly prune marks it
 *   `expired` (`EMAIL_OUTBOX_CONTENT_DAYS`) and deletes it (`EMAIL_OUTBOX_RETENTION_DAYS`).
 * - **The tenant is nullable.** A message tied to no organisation (an access request decided
 *   without one) has a null `tenant_id`. The table still carries `tenantIsolation()`, like any
 *   tenant table, and NOT `platformReadable()`: a tenant-scoped connection sees its own rows only,
 *   and a null-tenant row is neither readable nor writable there (the policy's predicate is NULL),
 *   so it is written and sent on the owner connection alone, as the platform documents are.
 * - The tenant FK cascades: deleting an organisation deletes its unsent mail, and the job then
 *   finds no row and is acknowledged.
 */
import { index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'
import { tenants } from '../../org/tables/tenants'

export const emailOutboxStatusEnum = pgEnum('email_outbox_status', [
  'pending',
  'sent',
  'logged',
  'dropped',
  'expired',
])

export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Nullable on purpose (above): `tenantRef()` is NOT NULL. */
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    /** Why it was sent (`invitation`, `access_request_decided`, …): kept after the send. */
    reason: text('reason').notNull(),
    status: emailOutboxStatusEnum('status').notNull().default('pending'),
    recipient: text('recipient'),
    subject: text('subject'),
    html: text('html'),
    text: text('text'),
    /** The one URL the dev fallback logs loudly. */
    link: text('link'),
    /** The sender's display name, when not `EMAIL_FROM`'s own; the address is always that one's. */
    fromName: text('from_name'),
    /** The provider's message id, when it answered one. */
    providerId: text('provider_id'),
    /** When the row settled (sent, logged or dropped). */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    index('email_outbox_tenant_created_idx').on(table.tenantId, table.createdAt),
    tenantIsolation('email_outbox'),
  ]
)

export type EmailOutboxRow = typeof emailOutbox.$inferSelect
export type NewEmailOutboxRow = typeof emailOutbox.$inferInsert
