/**
 * `ai_usage` — one row per model generation: who spent what, on which provider/model, for
 * which feature. Written by `services/ai/usage.ts` from the provider's usage tap (chat route,
 * agent runs — ONE row per model call or decision, carrying `agent_run_id` —, connection
 * tests). Append-only, no `updated_at`. `costMicrocents` stays null until an
 * app supplies a pricing table — cheap to record now, impossible to backfill later.
 */
import type { AiProvider } from '@rocketflare/shared/ai/config'
import { relations, sql } from 'drizzle-orm'
import { bigint, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from './_helpers'
import { agentRuns } from './agent-runs'
import { tenantIsolation } from './rls'
import { tenants } from './tenants'
import { users } from './users'

export const aiUsage = pgTable(
  'ai_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The run this generation was billed to, when it was an agent run. Nullable and `set null`: a
     * chat turn and a connection test have no run, and a deleted run must not take the ledger with
     * it. **Recorded now because it cannot be backfilled** — the same argument `costMicrocents`
     * makes. Without it "what did this run cost?" is unanswerable for every row already written.
     */
    agentRunId: uuid('agent_run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
    /** Prompt key or feature name: `chat`, `summarize-text`, `connection-test`. */
    feature: text('feature').notNull(),
    provider: text('provider').$type<AiProvider>().notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    costMicrocents: bigint('cost_microcents', { mode: 'number' }),
    /**
     * The unit the spend belongs to: an agent run's `domain`, a unit's `streamChat` its own id, and
     * `core` for the kit's chat, knowledge and everything else. What a domain's daily cap sums.
     */
    domain: text('domain').notNull().default('core'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('ai_usage_tenant_at_idx').on(table.tenantId, table.at.desc()),
    // A run's spend so far — read before every metered call to enforce its budget.
    index('ai_usage_tenant_run_idx')
      .on(table.tenantId, table.agentRunId)
      .where(sql`${table.agentRunId} IS NOT NULL`),
    tenantIsolation('ai_usage'),
  ]
)

export const aiUsageRelations = relations(aiUsage, ({ one }) => ({
  tenant: one(tenants, { fields: [aiUsage.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [aiUsage.userId], references: [users.id] }),
  agentRun: one(agentRuns, { fields: [aiUsage.agentRunId], references: [agentRuns.id] }),
}))

export type AiUsageRow = typeof aiUsage.$inferSelect
export type NewAiUsageRow = typeof aiUsage.$inferInsert
