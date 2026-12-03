/**
 * `autonomy_limits` — a tenant admin LOWERING how far one agent, or every agent of one unit, may
 * act in their own organisation (`@rocketflare/kit-contracts/ai/governance`, docs/CONCEPTS.md §9
 * "Autonomy tier"). One row per (tenant, scope, key): `scope` is `agent` (key = the agent key) or
 * `domain` (key = a unit id, `core` included). `approve` makes every write or egress tool in the
 * agent's loops ask a person first; `suggest` refuses a loop handed one. The route refuses a value
 * above the agent's own `maxAutonomy`, and the runtime takes the lowest of every ceiling anyway, so
 * a row can never raise one.
 *
 * `key` has no foreign key: agents and units are code, not rows. A row naming one that is no longer
 * installed is inert. With no rows every agent acts as its code allows.
 */
import type { AutonomyLimitScope, MaxAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'

export const autonomyLimits = pgTable(
  'autonomy_limits',
  {
    tenantId: tenantRef(tenants),
    scope: text('scope').$type<AutonomyLimitScope>().notNull(),
    key: text('key').notNull(),
    maxAutonomy: text('max_autonomy').$type<MaxAutonomy>().notNull(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.scope, table.key] }),
    tenantIsolation('autonomy_limits'),
  ]
)

export type AutonomyLimitRow = typeof autonomyLimits.$inferSelect
