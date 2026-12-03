/**
 * The AI base unit's relation part: the `many()` fields it adds to the shell's `relations()` call
 * on `tenants` (`db/schema/relations.ts`). `../relations.ts` says why a package exports parts.
 */

import type { TableRelationsHelpers } from 'drizzle-orm'
import { promptOverrides } from '../prompts/tables/prompt-overrides'
import { aiUsage } from '../spend/tables/ai-usage'
import { agentModels } from './tables/agent-models'
import { aiConfigs } from './tables/ai-configs'

/** The AI base unit's `many()` fields on `tenants`. */
export const aiBaseTenantRelations = ({ many }: TableRelationsHelpers<'tenants'>) => ({
  aiConfigs: many(aiConfigs),
  aiUsage: many(aiUsage),
  promptOverrides: many(promptOverrides),
  agentModels: many(agentModels),
})
