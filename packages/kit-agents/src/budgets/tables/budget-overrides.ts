/**
 * `budget_overrides` — a tenant admin LOWERING one agent's or one unit's caps for their own
 * organisation (`@rocketflare/kit-contracts/budgets`). One row per (tenant, scope, key): `scope` is
 * `agent` (key = the agent key) or `domain` (key = a unit id). A null axis has no override, and the
 * code or config ceiling applies. The route refuses a value above the ceiling, and the chain takes
 * the lower of the two anyway, so a row can never raise a cap.
 *
 * `key` has no foreign key: agents and units are code, not rows. A row naming one that is no longer
 * installed is inert. With no rows every cap is what it was.
 */
import type { BudgetOverrideScope } from '@rocketflare/kit-contracts/budgets'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { bigint, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'

export const budgetOverrides = pgTable(
  'budget_overrides',
  {
    tenantId: tenantRef(tenants),
    scope: text('scope').$type<BudgetOverrideScope>().notNull(),
    key: text('key').notNull(),
    /** Per UTC day, in microcents (the ledger's unit); null = no override on this axis. */
    dailyCostMicrocents: bigint('daily_cost_microcents', { mode: 'number' }),
    maxActiveRuns: integer('max_active_runs'),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.scope, table.key] }),
    tenantIsolation('budget_overrides'),
  ]
)

export type BudgetOverrideRow = typeof budgetOverrides.$inferSelect
