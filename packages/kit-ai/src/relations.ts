/**
 * kit-ai's relation parts: the fields it adds to a `relations()` call the shell owns
 * (`db/schema/relations.ts`). drizzle allows ONE `relations()` per table, and a second one for the
 * same table merges at run time but strips `with:` at the type level, so a package never calls
 * `relations()` for a table it does not own: it exports a part, and the shell spreads it.
 *
 * Each of kit-ai's units has its own part beside its schema slice (`./models/relations.ts`,
 * `./chat/relations.ts`, `./knowledge/relations.ts`): the app spreads one per registered unit. The
 * two parts here are the whole package's, the three units' together.
 *
 * Not re-exported by `./schema.ts` (a part is not a schema member), so the barrel's names do not
 * change.
 */

import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import type { TableRelationsHelpers } from 'drizzle-orm'
import { chatTenantRelations, chatUserRelations } from './chat/relations'
import { knowledgeTenantRelations, knowledgeUserRelations } from './knowledge/relations'
import { aiBaseTenantRelations } from './models/relations'
import { aiUsage } from './spend/tables/ai-usage'

/** kit-ai's `many()` fields on `users`: chat's and knowledge's. */
export const aiUserRelations = (helpers: TableRelationsHelpers<'users'>) => ({
  ...chatUserRelations(helpers),
  ...knowledgeUserRelations(helpers),
})

/** kit-ai's `many()` fields on `tenants`: the AI base's, chat's and knowledge's. */
export const aiTenantRelations = (helpers: TableRelationsHelpers<'tenants'>) => ({
  ...aiBaseTenantRelations(helpers),
  ...chatTenantRelations(helpers),
  ...knowledgeTenantRelations(helpers),
})

/**
 * `ai_usage`'s own `one()` fields (the AI base unit's table). Its `agentRun` field is kit-agents'
 * (`@rocketflare/kit-agents/relations`): kit-ai does not import a kit-agents table, so the shell
 * composes `aiUsageRelations` from both.
 */
export const aiUsageOwnRelations = ({ one }: TableRelationsHelpers<'ai_usage'>) => ({
  tenant: one(tenants, { fields: [aiUsage.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [aiUsage.userId], references: [users.id] }),
})
