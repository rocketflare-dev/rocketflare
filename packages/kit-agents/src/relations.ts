/**
 * kit-agents' relation parts: the fields it adds to `relations()` calls the shell owns
 * (`db/schema/relations.ts`), on tables lower packages own. `@rocketflare/kit-ai/relations` says
 * why a part and not a second `relations()` call. Not re-exported by `./schema.ts`.
 */

import { aiUsage } from '@rocketflare/kit-ai/spend/tables/ai-usage'
import type { TableRelationsHelpers } from 'drizzle-orm'
import { agentRunInterrupts } from './interrupts/tables/agent-run-interrupts'
import { agentRunArtifacts } from './runs/tables/agent-run-artifacts'
import { agentRunEvents } from './runs/tables/agent-run-events'
import { agentRuns } from './runs/tables/agent-runs'

/** kit-agents' `many()` fields on `users`. */
export const agentsUserRelations = ({ many }: TableRelationsHelpers<'users'>) => ({
  agentRuns: many(agentRuns),
})

/** kit-agents' `many()` fields on `tenants`. */
export const agentsTenantRelations = ({ many }: TableRelationsHelpers<'tenants'>) => ({
  agentRuns: many(agentRuns),
  agentRunEvents: many(agentRunEvents),
  agentRunInterrupts: many(agentRunInterrupts),
  agentRunArtifacts: many(agentRunArtifacts),
})

/**
 * The run an `ai_usage` row was billed to. kit-ai's table stores the id; the link to the run is
 * kit-agents', like the foreign key behind it (`./supplements.ts`).
 */
export const agentsAiUsageRelations = ({ one }: TableRelationsHelpers<'ai_usage'>) => ({
  agentRun: one(agentRuns, { fields: [aiUsage.agentRunId], references: [agentRuns.id] }),
})
