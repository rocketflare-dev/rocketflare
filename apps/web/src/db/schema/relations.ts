/**
 * The `many()` side of every relation, kept OUT of `users.ts` / `tenants.ts`: those two are
 * imported by every other table file, and `tenantRef(tenants)` evaluates its argument at module
 * load, so a hub table importing its dependents would be a circular-import TDZ error. The `one()`
 * sides live next to their tables.
 *
 * The shell's file: drizzle allows one `relations()` call per table, and an app adds its own fields.
 * Each kit package exports the fields it contributes as a part (`pkg/<package>-relations.ts`), and
 * the call here spreads them. kit-core's fields (and `files`, which moves to kit-core) are still
 * written inline. `aiUsageRelations` is composed here too: its `agentRun` field is kit-agents'.
 */
import { relations } from 'drizzle-orm'
import { accessRequests } from './access-requests'
import { activityEvents } from './activity-events'
import { aiUsage } from './ai-usage'
import { apiKeys } from './api-keys'
import { files } from './files'
import { notifications } from './notifications'
import { oauthProviders } from './oauth-providers'
import {
  agentsAiUsageRelations,
  agentsTenantRelations,
  agentsUserRelations,
} from './pkg/agents-relations'
import { aiTenantRelations, aiUsageOwnRelations, aiUserRelations } from './pkg/ai-relations'
import { teamInvitations } from './team-invitations'
import { tenantSettings } from './tenant-settings'
import { tenantUserSettings } from './tenant-user-settings'
import { tenantUsers } from './tenant-users'
import { tenants } from './tenants'
import { userSessions } from './user-sessions'
import { users } from './users'

export const usersRelations = relations(users, helpers => ({
  memberships: helpers.many(tenantUsers),
  sessions: helpers.many(userSessions),
  oauthProviders: helpers.many(oauthProviders),
  apiKeys: helpers.many(apiKeys),
  notifications: helpers.many(notifications),
  accessRequests: helpers.many(accessRequests, { relationName: 'requester' }),
  tenantUserSettings: helpers.many(tenantUserSettings),
  files: helpers.many(files),
  ...aiUserRelations(helpers),
  ...agentsUserRelations(helpers),
}))

export const tenantsRelations = relations(tenants, helpers => ({
  members: helpers.many(tenantUsers),
  invitations: helpers.many(teamInvitations),
  apiKeys: helpers.many(apiKeys),
  settings: helpers.one(tenantSettings, {
    fields: [tenants.id],
    references: [tenantSettings.tenantId],
  }),
  notifications: helpers.many(notifications),
  activityEvents: helpers.many(activityEvents),
  files: helpers.many(files),
  ...aiTenantRelations(helpers),
  ...agentsTenantRelations(helpers),
}))

export const aiUsageRelations = relations(aiUsage, helpers => ({
  ...aiUsageOwnRelations(helpers),
  ...agentsAiUsageRelations(helpers),
}))
