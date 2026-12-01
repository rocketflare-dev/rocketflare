/**
 * kit-agents' relation parts: the fields it adds to `relations()` calls the shell owns
 * (`db/schema/relations.ts`), on tables lower packages own. `./ai-relations.ts` says why a part and
 * not a second `relations()` call. Not re-exported by `./agents.ts`.
 */
import type { TableRelationsHelpers } from 'drizzle-orm'
import { agentRunArtifacts } from '../agent-run-artifacts'
import { agentRunEvents } from '../agent-run-events'
import { agentRunInterrupts } from '../agent-run-interrupts'
import { agentRuns } from '../agent-runs'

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
