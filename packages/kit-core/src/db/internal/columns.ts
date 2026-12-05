/**
 * Column helpers shared by every table: `timestamptz` everywhere, and one
 * definition of the tenant foreign key so `tenant_id` never drifts between tables.
 */
import type { ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { timestamp, uuid } from 'drizzle-orm/pg-core'

/** `created_at` / `updated_at` as `timestamptz`, both defaulting to now(). Spread into a table. */
export function timestamps() {
  return {
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  }
}

/**
 * `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`.
 *
 * Takes the tenants table as an argument (rather than importing it) so this helper has no
 * dependency on a table and `tenants.ts` itself cannot import it circularly. Usage: `tenantId: tenantRef(tenants)`.
 */
export function tenantRef(tenants: { id: AnyPgColumn }) {
  return uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' })
}

/**
 * `tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE` — NULLABLE. Only for the two tables
 * that hold PLATFORM rows beside tenant rows (`documents`, `chunks`): a null tenant is a document
 * that describes the app itself, readable by every tenant through `platformReadable()` and written
 * only by the owner connection. Everything else uses `tenantRef()`; a nullable tenant on an
 * ordinary domain table is a hole, not a feature.
 */
export function platformTenantRef(tenants: { id: AnyPgColumn }) {
  return uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' })
}

/**
 * The values of a resource's `visibility` column: `tenant` = every member of the
 * organisation, `groups` = only the groups granted in that resource's junction table (plus the
 * owner and admins). Here rather than beside one table because `documents` and `analytics_pages`
 * both carry it and a third resource will spell it the same way.
 */
export const RESOURCE_VISIBILITY_VALUES = [
  'tenant',
  'groups',
] as const satisfies readonly ResourceVisibility[]
