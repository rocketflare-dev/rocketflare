/**
 * `example-sales`' one table, in the `example_` namespace every example shares. A lead's pipeline
 * stage is the `stage` property over the `status` column the table was born with: the property is
 * what the code reads, so the column kept its name and no migration renames it.
 */

import { LEAD_STAGES } from '@rocketflare/kit-examples/example-sales/shared'
import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'

export const exampleLeads = pgTable(
  'example_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    name: text('name').notNull(),
    company: text('company').notNull().default(''),
    notes: text('notes').notNull().default(''),
    stage: text('status', { enum: LEAD_STAGES }).notNull().default('new'),
    score: integer('score'),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  table => [
    index('example_leads_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('example_leads_tenant_owner_idx').on(table.tenantId, table.ownerUserId),
    // The funnel's one grouped read, and the board's list, both by organisation and stage.
    index('example_leads_tenant_stage_idx').on(table.tenantId, table.stage),
    tenantIsolation('example_leads'),
  ]
)

export type LeadRow = typeof exampleLeads.$inferSelect
