/**
 * `example_notes` — the reference plugin's one table, and the proof that a plugin can own
 * tenant data on the same terms as core.
 *
 * Everything here is the core schema convention, unchanged, because that is the point: `tenantRef()`
 * first so the FK and the cascade are spelled once, `timestamps()` for `timestamptz` columns, every
 * index led by `tenant_id`, and `tenantIsolation()` so the RLS policy exists whether or not
 * `TENANT_SCOPE_MODE` is ever flipped to `enforce`. `rls-coverage.test.ts` reads the catalog, so a
 * plugin table with no policy fails the host's suite exactly as a core one would.
 *
 * The only plugin-specific rule is the NAME: a prefix derived from the plugin's id — its first
 * hyphen-separated segment, so `example-feature` owns `example_*` — kept distinct from every other
 * installed plugin's. The prefix is a convention rather than something the tooling derives, and the
 * part that IS enforced is the collision: `pnpm plugin check` fails when two installed plugins
 * declare one table name. Nothing else would see it — TS2308 catches a duplicated EXPORT symbol on
 * the `export *` line, not a duplicated `pgTable('…')`, which compiles and then emits DDL twice.
 *
 * `ownerUserId` is nullable and `onDelete: 'set null'`: a note outlives the person who wrote it, and
 * the route's own-row check reads `null` as "nobody owns this", which only admins may then edit.
 * `relations()` names this plugin's OWN tables only — see `apps/web/src/plugins/schema.ts` for why
 * a second `relations()` over a core table silently breaks `with:` app-wide.
 */

// The schema kit: the build-time symbols a table file needs at MODULE scope, which is why
// they are importable at all rather than injected — a `pgTable(...)` runs when the module is
// evaluated, long before any request exists, and drizzle-kit reads the result statically. Named
// relatively rather than as `@rocketflare/kit-sdk/schema-symbols` because drizzle-kit bundles this file itself and
// resolves no tsconfig path.
import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { relations } from 'drizzle-orm'
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core'

export const exampleNotes = pgTable(
  'example_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Who wrote it; null once that person is deleted, which is an admin-only row from then on. */
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    ...timestamps(),
  },
  table => [
    // The list query is "this tenant's notes, newest first"; the owner index serves the own-row
    // writes. Both start with tenant_id, which is what keeps them selective under the predicate
    // every query carries.
    index('example_notes_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('example_notes_tenant_owner_idx').on(table.tenantId, table.ownerUserId),
    tenantIsolation('example_notes'),
  ]
)

export const exampleNotesRelations = relations(exampleNotes, ({ one }) => ({
  tenant: one(tenants, { fields: [exampleNotes.tenantId], references: [tenants.id] }),
  owner: one(users, { fields: [exampleNotes.ownerUserId], references: [users.id] }),
}))

export type ExampleNoteRow = typeof exampleNotes.$inferSelect
export type NewExampleNoteRow = typeof exampleNotes.$inferInsert
