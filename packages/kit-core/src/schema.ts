/**
 * kit-core's schema slice: every table file kit-core owns, and the helpers they are built with.
 * A kit package imports a core table from here, never from the app's barrel (`db/schema`),
 * which also holds the app's domains and installed plugins.
 *
 * Each package has one such entry (`pkg/{core,ai,agents,mcp}.ts`), re-exporting its OWN files only;
 * the barrel composes them. A relation part (a `many()` field on a table another package owns) is
 * not a schema member and lives beside the entry (`pkg/<package>-relations.ts`); the shell's
 * `relations.ts` spreads the parts into its one `relations()` call per table; kit-core's own fields
 * on `users` and `tenants` are `./relations.ts`. A package's database type (`KitDatabase` over
 * its tables and the lower packages': `CoreSchema` in `db/client.ts`, `pkg/<package>-database.ts`
 * above it) is not a schema member either.
 */

export {
  type ActivityEvent,
  activityEvents,
  activityEventsRelations,
  type NewActivityEvent,
} from './activity/internal/tables/activity-events'
export {
  platformTenantRef,
  RESOURCE_VISIBILITY_VALUES,
  tenantRef,
  timestamps,
} from './db/internal/columns'
export {
  APP_ROLE,
  formerMemberReadable,
  membershipIsolation,
  platformReadable,
  RLS_EXCLUDED_TABLES,
  RLS_REVOKED_TABLES,
  tenantIsolation,
} from './db/internal/rls'
export {
  type EmailOutboxRow,
  emailOutbox,
  emailOutboxStatusEnum,
  type NewEmailOutboxRow,
} from './email/tables/email-outbox'
export { type PluginEventRow, pluginEvents } from './events/internal/tables/plugin-events'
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
} from './features/tables/feature-flags'
export {
  FILE_SCOPES,
  type FileRow,
  type FileScope,
  files,
  filesRelations,
  type NewFileRow,
  type StoredFileScope,
} from './files/internal/tables/files'
export { type PendingUploadRow, pendingUploads } from './files/tables/pending-uploads'
export {
  type AccessRequest,
  accessRequestStatusEnum,
  accessRequests,
  accessRequestsRelations,
  type NewAccessRequest,
} from './identity/tables/access-requests'
export { type ApiKey, apiKeys, apiKeysRelations, type NewApiKey } from './identity/tables/api-keys'
export {
  type MagicLinkToken,
  magicLinkTokens,
  type NewMagicLinkToken,
} from './identity/tables/magic-link-tokens'
export { nativeSignInCodes } from './identity/tables/native-sign-in-codes'
export {
  type NewOauthProvider,
  type OauthProvider,
  oauthProviders,
  oauthProvidersRelations,
} from './identity/tables/oauth-providers'
export {
  type NewUserSession,
  type UserSession,
  userSessions,
  userSessionsRelations,
} from './identity/tables/user-sessions'
export {
  type BlockedSource,
  GLOBAL_ADMIN_SOURCES,
  type GlobalAdminSource,
  type NewUser,
  type User,
  users,
} from './identity/tables/users'
export {
  type NewNotification,
  type Notification,
  notifications,
  notificationsRelations,
} from './notifications/tables/notifications'
export {
  type AiSpanRow,
  aiSpans,
  aiSpansRelations,
  type NewAiSpanRow,
} from './observability/tables/ai-spans'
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
} from './org/internal/tables/groups'
export {
  MEMBERSHIP_SOURCES,
  type MembershipRole,
  type MembershipSource,
  type NewTenantUser,
  type TenantUser,
  tenantUsers,
  tenantUsersRelations,
} from './org/internal/tables/tenant-users'
export { type DomainGrantRow, domainGrants } from './org/tables/domain-grants'
export { type DomainSettingsRow, domainSettings } from './org/tables/domain-settings'
export { tenantDepartureKeys, tenantErasedDepartures } from './org/tables/erased-departures'
export { invitationSendCounters } from './org/tables/invitation-send-counters'
export {
  type InvitationRole,
  type NewTeamInvitation,
  type TeamInvitation,
  teamInvitations,
  teamInvitationsRelations,
} from './org/tables/team-invitations'
export { tenantCreationCounters } from './org/tables/tenant-creation-counters'
export {
  DEPARTURE_KINDS,
  type DepartureKind,
  type NewTenantDeparture,
  type TenantDeparture,
  tenantDepartures,
  tenantDeparturesRelations,
} from './org/tables/tenant-departures'
export {
  type NewTenantSettings,
  type TenantSettings,
  tenantSettings,
  tenantSettingsRelations,
} from './org/tables/tenant-settings'
export {
  type NewTenantUserSettings,
  type TenantUserSettings,
  tenantUserSettings,
  tenantUserSettingsRelations,
} from './org/tables/tenant-user-settings'
export { type NewTenant, type Tenant, tenantStatusEnum, tenants } from './org/tables/tenants'
