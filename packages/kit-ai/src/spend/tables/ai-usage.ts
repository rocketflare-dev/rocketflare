/**
 * `ai_usage` — one row per model generation: who spent what, on which provider/model, for
 * which feature. Written by `spend/usage.ts` from the provider's usage tap (chat route,
 * agent runs — ONE row per model call or decision, carrying `agent_run_id` —, connection
 * tests). Append-only, no `updated_at`. `costMicrocents` stays null until an
 * app supplies a pricing table — cheap to record now, impossible to backfill later.
 */
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import { tenantRef } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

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
     *
     * The foreign key to `agent_runs` (`ON DELETE SET NULL`) exists in the database but is not
     * declared here: `agent_runs` is kit-agents', a package above this one, so kit-agents declares
     * it as a SQL supplement (`packages/kit-agents/src/supplements.ts`), and the `agentRun`
     * relation with it.
     */
    agentRunId: uuid('agent_run_id'),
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
    /**
     * A unit's one-shot model call (`ctx.ai.structured`) outside any agent run. Counted with the
     * agent runs' rows against the tenant's `AGENT_TENANT_DAILY_COST_USD`, and by `domain` against
     * the unit's own daily cap.
     */
    unitCall: boolean('unit_call').notNull().default(false),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('ai_usage_tenant_at_idx').on(table.tenantId, table.at.desc()),
    // A run's spend so far — read before every metered call to enforce its budget. Led by the run, not
    // the organisation: deleting a run looks its usage up by this column alone.
    index('ai_usage_run_idx').on(table.agentRunId).where(sql`${table.agentRunId} IS NOT NULL`),
    tenantIsolation('ai_usage'),
  ]
)

// The relations (`tenant`, `user`, `agentRun`) are composed in `relations.ts` from two parts.

export type AiUsageRow = typeof aiUsage.$inferSelect
export type NewAiUsageRow = typeof aiUsage.$inferInsert
