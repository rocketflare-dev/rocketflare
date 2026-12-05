/**
 * kit-core's schema slice: every table file kit-core owns, and the helpers they are built with.
 * A kit package imports a core table from here, never from the app's barrel (`db/schema`),
 * which also holds the app's domains and installed plugins.
 *
 * Each package has one such entry (`pkg/{core,ai,agents,mcp}.ts`), re-exporting its OWN files only;
 * the barrel composes them. A relation part (a `many()` field on a table another package owns) is
 * not a schema member and lives beside the entry (`pkg/<package>-relations.ts`); the shell's
 * `relations.ts` spreads the parts into its one `relations()` call per table; kit-core's own fields
 * on `users` and `tenants` are `./core-relations.ts`. A package's database type (`KitDatabase` over
 * its tables and the lower packages': `CoreSchema` in `db/client.ts`, `pkg/<package>-database.ts`
 * above it) is not a schema member either.
 */
export { platformTenantRef, RESOURCE_VISIBILITY_VALUES, tenantRef, timestamps } from '../_helpers'
export {
  type AccessRequest,
  accessRequestStatusEnum,
  accessRequests,
  accessRequestsRelations,
  type NewAccessRequest,
} from '../access-requests'
export {
  type ActivityEvent,
  activityEvents,
  activityEventsRelations,
  type NewActivityEvent,
} from '../activity-events'
export { type AiSpanRow, aiSpans, aiSpansRelations, type NewAiSpanRow } from '../ai-spans'
export { type ApiKey, apiKeys, apiKeysRelations, type NewApiKey } from '../api-keys'
export { type DomainGrantRow, domainGrants } from '../domain-grants'
export { type DomainSettingsRow, domainSettings } from '../domain-settings'
export {
  type FeatureFlagRow,
  featureFlagStateEnum,
  featureFlags,
  featureFlagsRelations,
  featureRolloutUnitEnum,
  type NewFeatureFlagRow,
  type NewTenantFeatureOverrideRow,
  type TenantFeatureOverrideRow,
  tenantFeatureOverrides,
  tenantFeatureOverridesRelations,
} from '../feature-flags'
export {
  FILE_SCOPES,
  type FileRow,
  type FileScope,
  files,
  filesRelations,
  type NewFileRow,
} from '../files'
export {
  type GroupMemberRow,
  type GroupRow,
  type GroupTypeRow,
  groupMembers,
  groupMembersRelations,
  groups,
  groupsRelations,
  groupTypes,
  groupTypesRelations,
  type NewGroupRow,
  type NewGroupTypeRow,
} from '../groups'
export { invitationSendCounters } from '../invitation-send-counters'
export { type MagicLinkToken, magicLinkTokens, type NewMagicLinkToken } from '../magic-link-tokens'
export {
  type NewNotification,
  type Notification,
  notifications,
  notificationsRelations,
} from '../notifications'
export {
  type NewOauthProvider,
  type OauthProvider,
  oauthProviders,
  oauthProvidersRelations,
} from '../oauth-providers'
export { type PendingUploadRow, pendingUploads } from '../pending-uploads'
export { type PluginEventRow, pluginEvents } from '../plugin-events'
export {
  APP_ROLE,
  membershipIsolation,
  platformReadable,
  RLS_EXCLUDED_TABLES,
  RLS_REVOKED_TABLES,
  tenantIsolation,
} from '../rls'
export {
  type InvitationRole,
  type NewTeamInvitation,
  type TeamInvitation,
  teamInvitations,
  teamInvitationsRelations,
} from '../team-invitations'
export { tenantCreationCounters } from '../tenant-creation-counters'
export {
  type NewTenantSettings,
  type TenantSettings,
  tenantSettings,
  tenantSettingsRelations,
} from '../tenant-settings'
export {
  type NewTenantUserSettings,
  type TenantUserSettings,
  tenantUserSettings,
  tenantUserSettingsRelations,
} from '../tenant-user-settings'
export {
  MEMBERSHIP_SOURCES,
  type MembershipRole,
  type MembershipSource,
  type NewTenantUser,
  type TenantUser,
  tenantUsers,
  tenantUsersRelations,
} from '../tenant-users'
export { type NewTenant, type Tenant, tenantStatusEnum, tenants } from '../tenants'
export {
  type NewUserSession,
  type UserSession,
  userSessions,
  userSessionsRelations,
} from '../user-sessions'
export {
  type BlockedSource,
  GLOBAL_ADMIN_SOURCES,
  type GlobalAdminSource,
  type NewUser,
  type User,
  users,
} from '../users'
