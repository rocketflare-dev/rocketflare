/**
 * `conversations` — one persisted chat thread per user. Ownership is `userId`: the routes
 * filter by BOTH `tenantId` (auth context) and `userId`, so another member's thread — admin or
 * not — is a 404. `provider`/`model` record what LAST answered, refreshed every turn: the turn
 * re-resolves its client, so a value frozen at creation stops being true the moment a tenant
 * changes provider. Per-turn history lives on `messages`. `lastMessageAt` orders the list; `title`
 * is set from the first user message.
 */
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import type { RowVisibility } from '@rocketflare/kit-contracts/org/domain-grants'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { relations } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('New conversation'),
    provider: text('provider').$type<AiProvider>().notNull(),
    model: text('model').notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    /** Rolling summary of every message up to and including `summarisedThroughId`. */
    summary: text('summary'),
    /**
     * The last message `summary` covers. No FK: a summary must survive a message being deleted,
     * and the id is only ever compared, never joined.
     */
    summarisedThroughId: uuid('summarised_through_id'),
    /**
     * The unit whose chat surface opened the thread — `core` for the app's own chat (every thread
     * today). Recorded at creation; it narrows nothing yet, since a thread is its owner's alone.
     */
    domain: text('domain').notNull().default('core'),
    /**
     * `tenant` | `groups` — stamped at creation from the unit's access mode in this organisation
     * (`@rocketflare/kit-core/org/internal/domain-settings`), never re-derived, so restricting or
     * opening a unit later never changes who sees an old thread. `groups`: the requester sees it
     * only while they hold a grant in `domain` (admins as before). Defaulted so a fixture that
     * inserts one needs nothing.
     */
    visibility: text('visibility').$type<RowVisibility>().notNull().default('tenant'),
    ...timestamps(),
  },
  table => [
    index('conversations_tenant_user_recent_idx').on(
      table.tenantId,
      table.userId,
      table.lastMessageAt.desc()
    ),
    tenantIsolation('conversations'),
  ]
)

export const conversationsRelations = relations(conversations, ({ one }) => ({
  tenant: one(tenants, { fields: [conversations.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [conversations.userId], references: [users.id] }),
}))

export type ConversationRow = typeof conversations.$inferSelect
export type NewConversationRow = typeof conversations.$inferInsert
