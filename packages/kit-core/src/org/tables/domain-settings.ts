/**
 * `domain_settings` — per organisation and unit (an app domain or a plugin): who may open it and
 * whether it is on (`@rocketflare/kit-contracts/org/domain-grants`).
 *
 * With no row a unit is open to the whole organisation (or to its declared default,
 * `defineDomain({ access })`) and on, so an organisation that never touches Settings → Domains
 * resolves exactly as before. `access` NULL means "the unit's default"; `enabled = false` is the
 * kill switch, which stops the unit's routes, tools, agents, jobs, crons and public functions for
 * this organisation. Read in the session query (`identity/sessions/internal/sessions.ts`) and by
 * `org/internal/domain-settings.ts` for every other credential and for work nobody requested.
 *
 * `domain` is a unit id with no foreign key, like `domain_grants.domain`: a row naming a unit
 * that is no longer installed is inert.
 */
import type { DomainAccess } from '@rocketflare/kit-contracts/org/domain-grants'
import { boolean, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { tenantRef, timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'
import { users } from '../../identity/tables/users'
import { tenants } from './tenants'

export const domainSettings = pgTable(
  'domain_settings',
  {
    tenantId: tenantRef(tenants),
    domain: text('domain').notNull(),
    /** `tenant` | `groups`; NULL = the unit's declared default. */
    access: text('access').$type<DomainAccess>(),
    /** The kill switch. `false` stops the unit for this organisation. */
    enabled: boolean('enabled').notNull().default(true),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.domain] }),
    tenantIsolation('domain_settings'),
  ]
)

export type DomainSettingsRow = typeof domainSettings.$inferSelect
