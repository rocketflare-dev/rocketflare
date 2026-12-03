/**
 * `domain_grants` — "group X holds role R in unit D"
 * (`@rocketflare/kit-contracts/org/domain-grants`).
 *
 * A grant raises a person's role inside one unit (an app domain or a plugin) to the best role any
 * of their groups holds there; it never lowers one and never reaches core subjects. With no rows,
 * every request resolves exactly as before. Read in the session query
 * (`identity/sessions/internal/sessions.ts`) and by `org/internal/domain-grants.ts` for every other
 * credential.
 *
 * `domain` is a unit id with no foreign key: units are code, not rows. A grant naming a unit that
 * is no longer installed is inert, and comes back into force if the unit does. `role` is plain text
 * typed from the shared list, so widening the list later is not a migration.
 */
import type { DomainGrantRole } from '@rocketflare/kit-contracts/org/domain-grants'
import { index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { tenantRef, timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'
import { users } from '../../identity/tables/users'
import { groups } from '../internal/tables/groups'
import { tenants } from './tenants'

export const domainGrants = pgTable(
  'domain_grants',
  {
    tenantId: tenantRef(tenants),
    domain: text('domain').notNull(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    role: text('role').$type<DomainGrantRole>().notNull(),
    grantedByUserId: uuid('granted_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.domain, table.groupId] }),
    // The auth read: "which grants do this person's groups hold?" joins on the group.
    index('domain_grants_tenant_group_idx').on(table.tenantId, table.groupId),
    tenantIsolation('domain_grants'),
  ]
)

export type DomainGrantRow = typeof domainGrants.$inferSelect
