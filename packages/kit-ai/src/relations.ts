/**
 * kit-ai's relation parts: the fields it adds to a `relations()` call the shell owns
 * (`db/schema/relations.ts`). drizzle allows ONE `relations()` per table, and a second one for the
 * same table merges at run time but strips `with:` at the type level, so a package never calls
 * `relations()` for a table it does not own: it exports a part, and the shell spreads it.
 *
 * Not re-exported by `./ai.ts` (a part is not a schema member), so the barrel's names do not change.
 */

import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import type { TableRelationsHelpers } from 'drizzle-orm'
import { conversations } from './chat/tables/conversations'
import { chunks } from './knowledge/tables/chunks'
import { documents } from './knowledge/tables/documents'
import { agentModels } from './models/tables/agent-models'
import { aiConfigs } from './models/tables/ai-configs'
import { promptOverrides } from './prompts/tables/prompt-overrides'
import { aiUsage } from './spend/tables/ai-usage'

/** kit-ai's `many()` fields on `users`. */
export const aiUserRelations = ({ many }: TableRelationsHelpers<'users'>) => ({
  conversations: many(conversations),
  documents: many(documents),
})

/** kit-ai's `many()` fields on `tenants`. */
export const aiTenantRelations = ({ many }: TableRelationsHelpers<'tenants'>) => ({
  aiConfigs: many(aiConfigs),
  aiUsage: many(aiUsage),
  promptOverrides: many(promptOverrides),
  conversations: many(conversations),
  agentModels: many(agentModels),
  documents: many(documents),
  chunks: many(chunks),
})

/**
 * `ai_usage`'s own `one()` fields. Its `agentRun` field is kit-agents' (`./agents-relations.ts`):
 * kit-ai does not import a kit-agents table, so the shell composes `aiUsageRelations` from both.
 */
export const aiUsageOwnRelations = ({ one }: TableRelationsHelpers<'ai_usage'>) => ({
  tenant: one(tenants, { fields: [aiUsage.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [aiUsage.userId], references: [users.id] }),
})
