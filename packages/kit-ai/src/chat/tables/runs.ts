/**
 * `chat_runs` — the replies being written now, one row each: a row exists while its stream runs and
 * goes when it ends. It is how a person's Stop reaches the reply, whichever instance streams it
 * (`stopRequestedAt`, read before every model turn and every tool call), and how the Stop knows the
 * reply is over (the row is gone). `id` is the assistant message's, so a client names a reply by the
 * id it was given when the reply began.
 */
import { tenantRef } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core'
import { conversations } from './conversations'

export const chatRuns = pgTable(
  'chat_runs',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantRef(tenants),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    stopRequestedAt: timestamp('stop_requested_at', { withTimezone: true }),
  },
  table => [
    index('chat_runs_tenant_conversation_idx').on(table.tenantId, table.conversationId),
    tenantIsolation('chat_runs'),
  ]
)
