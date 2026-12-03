/**
 * kit-core's relation parts: the `many()` (and `one()`) fields kit-core puts on `users` and
 * `tenants`, spread by the shell's one `relations()` call per table (`db/schema/relations.ts`).
 * `./ai-relations.ts` says why a part and not a second `relations()` call. kit-core owns `users` and
 * `tenants` themselves, but their `relations()` calls are still the shell's: an app adds its own
 * fields there, and drizzle allows one call per table. Not re-exported by `./core.ts`.
 */
import type { TableRelationsHelpers } from 'drizzle-orm'
import { accessRequests } from './identity/tables/access-requests'
import { activityEvents } from './activity/internal/tables/activity-events'
import { apiKeys } from './identity/tables/api-keys'
import { files } from './files/internal/tables/files'
import { notifications } from './notifications/tables/notifications'
import { oauthProviders } from './identity/tables/oauth-providers'
import { teamInvitations } from './org/tables/team-invitations'
import { tenantSettings } from './org/tables/tenant-settings'
import { tenantUserSettings } from './org/tables/tenant-user-settings'
import { tenantUsers } from './org/internal/tables/tenant-users'
import { tenants } from './org/tables/tenants'
import { userSessions } from './identity/tables/user-sessions'

/** kit-core's fields on `users`. */
export const coreUserRelations = ({ many }: TableRelationsHelpers<'users'>) => ({
  memberships: many(tenantUsers),
  sessions: many(userSessions),
  oauthProviders: many(oauthProviders),
  apiKeys: many(apiKeys),
  notifications: many(notifications),
  accessRequests: many(accessRequests, { relationName: 'requester' }),
  tenantUserSettings: many(tenantUserSettings),
  files: many(files),
})

/** kit-core's fields on `tenants`. */
export const coreTenantRelations = ({ many, one }: TableRelationsHelpers<'tenants'>) => ({
  members: many(tenantUsers),
  invitations: many(teamInvitations),
  apiKeys: many(apiKeys),
  settings: one(tenantSettings, {
    fields: [tenants.id],
    references: [tenantSettings.tenantId],
  }),
  notifications: many(notifications),
  activityEvents: many(activityEvents),
  files: many(files),
})
