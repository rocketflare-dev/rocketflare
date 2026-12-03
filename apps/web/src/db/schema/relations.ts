/**
 * The `many()` side of every relation, kept OUT of `users.ts` / `tenants.ts`: those two are
 * imported by every other table file, and `tenantRef(tenants)` evaluates its argument at module
 * load, so a hub table importing its dependents would be a circular-import TDZ error. The `one()`
 * sides live next to their tables.
 *
 * The shell's file: drizzle allows one `relations()` call per table, and an app adds its own fields.
 * Each kit package exports the fields it contributes as a part (`pkg/<package>-relations.ts`), and
 * the call here spreads them, so this file only composes parts (and holds the app's own fields, if it
 * adds any). `aiUsageRelations` is composed here too: its `agentRun` field is kit-agents'.
 */

import {
  agentsAiUsageRelations,
  agentsTenantRelations,
  agentsUserRelations,
} from '@rocketflare/kit-agents/relations'
import {
  aiTenantRelations,
  aiUsageOwnRelations,
  aiUserRelations,
} from '@rocketflare/kit-ai/relations'
import { aiUsage } from '@rocketflare/kit-ai/spend/tables/ai-usage'
import { users } from '@rocketflare/kit-core/identity/tables/users'
import { tenants } from '@rocketflare/kit-core/org/tables/tenants'
import { coreTenantRelations, coreUserRelations } from '@rocketflare/kit-core/relations'
import { relations } from 'drizzle-orm'

export const usersRelations = relations(users, helpers => ({
  ...coreUserRelations(helpers),
  ...aiUserRelations(helpers),
  ...agentsUserRelations(helpers),
}))

export const tenantsRelations = relations(tenants, helpers => ({
  ...coreTenantRelations(helpers),
  ...aiTenantRelations(helpers),
  ...agentsTenantRelations(helpers),
}))

export const aiUsageRelations = relations(aiUsage, helpers => ({
  ...aiUsageOwnRelations(helpers),
  ...agentsAiUsageRelations(helpers),
}))
