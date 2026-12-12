/**
 * `files` — the index of objects stored in the `FILES` R2 bucket. R2 holds the bytes under
 * `key`; this row holds who owns them, in which tenant, and what to serve them as. Rows are
 * immutable (upload = insert, replace = new row), so there is no `updated_at`. `scope` groups
 * uploads by purpose (`avatars` is the built-in example; `documents` holds knowledge-base originals
 * owned by a `documents` row); `key` is unique because it embeds a UUID.
 */
import type { FileScope } from '@rocketflare/kit-contracts/files'
import { relations } from 'drizzle-orm'
import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from '../../../db/internal/columns'
import { tenantIsolation } from '../../../db/internal/rls'
import { users } from '../../../identity/tables/users'
import { tenants } from '../../../org/tables/tenants'

/** The contract's list (`@rocketflare/kit-contracts/files`): kit-core's own scopes. */
export { FILE_SCOPES, type FileScope } from '@rocketflare/kit-contracts/files'

/**
 * What a `files` row's `scope` may hold: one of kit-core's scopes, or the id of a unit's upload
 * target (`<unitId>.<name>`), written by that target's `confirm` (`recordStoredFile`) so the file
 * service can ask the target's `owner` about the row (`../../files.ts`, `ownerOf`). The column is
 * plain `text` either way (no check in the database), so this widens the type, not the schema.
 */
export type StoredFileScope = FileScope | `${string}.${string}`

export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope').$type<StoredFileScope>().notNull(),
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
