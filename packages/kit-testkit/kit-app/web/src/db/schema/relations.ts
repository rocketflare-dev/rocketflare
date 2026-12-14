// The test kit's fixture app: a snapshot of the kit's `apps/web/src/db/schema/relations.ts`. Do not edit: it is written from the kit's own file.
/**
 * The `many()` side of every relation, kept OUT of `users.ts` / `tenants.ts`: those two are
 * imported by every other table file, and `tenantRef(tenants)` evaluates its argument at module
 * load, so a hub table importing its dependents would be a circular-import TDZ error. The `one()`
 * sides live next to their tables.
 *
 * The shell's file: drizzle allows one `relations()` call per table, and an app adds its own fields.
 * Each kit unit exports the fields it contributes as a part (a package's `relations`; kit-ai's
 * three units one each), and the call here spreads one per registered unit, so this file only composes parts (and holds the app's own fields, if it
 * adds any). `aiUsageRelations` is composed here too: its `agentRun` field is kit-agents'.
 */

import {
  agentsAiUsageRelations,
  agentsTenantRelations,
  agentsUserRelations,
} from '@rocketflare/kit-agents/relations'
import { chatTenantRelations, chatUserRelations } from '@rocketflare/kit-ai/chat/relations'
import {
  knowledgeTenantRelations,
  knowledgeUserRelations,
} from '@rocketflare/kit-ai/knowledge/relations'
import { aiBaseTenantRelations } from '@rocketflare/kit-ai/models/relations'
import { aiUsageOwnRelations } from '@rocketflare/kit-ai/relations'
import { aiUsage } from '@rocketflare/kit-ai/spend/tables/ai-usage'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { coreTenantRelations, coreUserRelations } from '@rocketflare/kit-core/relations'
import { relations } from 'drizzle-orm'

export const usersRelations = relations(users, helpers => ({
  ...coreUserRelations(helpers),
  ...chatUserRelations(helpers),
  ...knowledgeUserRelations(helpers),
  ...agentsUserRelations(helpers),
}))

export const tenantsRelations = relations(tenants, helpers => ({
  ...coreTenantRelations(helpers),
  ...aiBaseTenantRelations(helpers),
  ...chatTenantRelations(helpers),
  ...knowledgeTenantRelations(helpers),
  ...agentsTenantRelations(helpers),
}))

export const aiUsageRelations = relations(aiUsage, helpers => ({
  ...aiUsageOwnRelations(helpers),
  ...agentsAiUsageRelations(helpers),
}))
