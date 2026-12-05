/**
 * `files` — the index of objects stored in the `FILES` R2 bucket. R2 holds the bytes under
 * `key`; this row holds who owns them, in which tenant, and what to serve them as. Rows are
 * immutable (upload = insert, replace = new row), so there is no `updated_at`. `scope` groups
 * uploads by purpose (`avatars` is the built-in example; `documents` holds knowledge-base originals
 * owned by a `documents` row); `key` is unique because it embeds a UUID.
 */
import { FILE_SCOPES } from '@rocketflare/kit-contracts/files'
import { relations } from 'drizzle-orm'
import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from '../../../db/internal/columns'
import { tenantIsolation } from '../../../db/internal/rls'
import { users } from '../../../identity/tables/users'
import { tenants } from '../../../org/tables/tenants'

/** The contract's list (`@rocketflare/kit-contracts/files`): the column's enum is that list. */
export { FILE_SCOPES, type FileScope } from '@rocketflare/kit-contracts/files'

export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: FILE_SCOPES }).notNull(),
    /** R2 object key: `tenants/<tenantId>/<scope>/<uuid>-<sanitised filename>`. */
    key: text('key').notNull().unique(),
    /** The client's original filename, sanitised — for `Content-Disposition` and listings. */
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('files_tenant_owner_idx').on(table.tenantId, table.ownerUserId),
    tenantIsolation('files'),
  ]
)

export const filesRelations = relations(files, ({ one }) => ({
  tenant: one(tenants, { fields: [files.tenantId], references: [tenants.id] }),
  owner: one(users, { fields: [files.ownerUserId], references: [users.id] }),
}))

export type FileRow = typeof files.$inferSelect
export type NewFileRow = typeof files.$inferInsert
