/**
 * `tenant_departures` — the organisation's standing record that a person's membership ENDED: an
 * admin removed them (`removed`), they left (`left`), or the identity provider took the membership
 * away (`idp_removed`). One row per (tenant, user), rewritten by each later departure. Sign-in reads
 * it: under `TENANCY_MODE=single` with `SIGNUP_MODE=open`, an existing account with no membership
 * joins THE tenant on sign-in only when it has no row here (`identity/admission.ts`), so a person
 * who was removed or left does not walk back in by signing in again.
 *
 * - **Never cleared by a re-admission.** An invitation accepted, an access request approved or the
 *   IdP granting the row again makes the person a member, and a member is never asked about a
 *   departure; the next membership to end rewrites the row. A row that outlives a membership
 *   ended by a path that writes none keeps the person out, never lets them in.
 * - **Keyed by the user, with no email.** It cascades with the `users` row, as every row about the
 *   person does. The kit's own deletion of an account (`identity/internal/former-external.ts`) first
 *   leaves an unreadable trace of each departure (`./erased-departures.ts`), so the address still does
 *   not walk back in. A row deleted any other way takes its departures along: a later account at the
 *   address is a new person to the app. A person who must never return is blocked, which keeps the
 *   user row.
 * - `tenantIsolation()`: an organisation's connection reads and writes its own rows only. Sign-in
 *   reads it on the owner connection, as it reads `tenant_users`.
 * - `how` is text with a TS enum, like `tenant_users.source`: table definitions are the same in
 *   every app.
 */
import { relations } from 'drizzle-orm'
import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef, timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'
import { users } from '../../identity/tables/users'
import { tenants } from './tenants'

/** How the membership ended. */
export const DEPARTURE_KINDS = ['removed', 'left', 'idp_removed'] as const
export type DepartureKind = (typeof DEPARTURE_KINDS)[number]

export const tenantDepartures = pgTable(
  'tenant_departures',
  {
    tenantId: tenantRef(tenants),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    how: text('how', { enum: DEPARTURE_KINDS }).notNull(),
    /** When the latest membership ended; `created_at` is the first. */
    departedAt: timestamp('departed_at', { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.userId] }),
    index('tenant_departures_user_idx').on(table.userId),
    tenantIsolation('tenant_departures'),
  ]
)

export const tenantDeparturesRelations = relations(tenantDepartures, ({ one }) => ({
  tenant: one(tenants, { fields: [tenantDepartures.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [tenantDepartures.userId], references: [users.id] }),
}))

export type TenantDeparture = typeof tenantDepartures.$inferSelect
export type NewTenantDeparture = typeof tenantDepartures.$inferInsert
