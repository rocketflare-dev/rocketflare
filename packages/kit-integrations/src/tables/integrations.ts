/**
 * The integrations foundation's tables. All are tenant-scoped and call `tenantIsolation()`.
 *
 * - `integration_installations` — an organisation's installation of one integration: on or off,
 *   whose OAuth app it uses (the operator's, or its own with the secret sealed), the vendor's id
 *   for the organisation, the address an admin entered (`base_url`), the policy and the settings,
 *   and for a declared MCP integration the server's last `tools/list` (`mcp_tools`, the server's
 *   word: shown to the model as data, never trusted). Unique per `(tenant, integration)`.
 * - `integration_connections` — an account with a credential, held by the organisation
 *   (`owner_type = 'org'`) or by one person (`'user'`). Losing the person's membership deletes
 *   their connections in the database (composite foreign key, cascade). **Disconnect** keeps the
 *   row (`state = 'disconnected'`) and deletes its credentials; **remove** deletes the row, and a
 *   plugin's own tables with a `(tenant_id, connection_id)` foreign key go with it.
 * - `integration_credentials` — one sealed value per connection and name (`access`, `refresh`,
 *   `apiKey`…). Each is sealed with the row's id as its AAD (`credentials.ts`), and `kid` records
 *   the key that sealed it, so the rotation job finds what is left under an old key.
 * - `integration_daily_counters` — per connection and UTC day: calls, errors and the last call. The
 *   health state is computed from these (`health.ts`); the nightly retention prunes them.
 * - `integration_refresh_claims` — a claim row that makes a token refresh single-flight: whoever
 *   inserts it refreshes, the rest wait and read. Never a `Map`.
 *
 * **Never a plaintext secret in any column**, and none is ever returned by a route.
 */
import type {
  IntegrationAppMode,
  IntegrationConnectionState,
  IntegrationOwnerType,
  IntegrationPolicy,
  IntegrationProblem,
} from '@rocketflare/kit-contracts/integrations'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants, tenantUsers, users } from '@rocketflare/kit-core/schema'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type { DeclaredMcpServersCache, DeclaredMcpToolsCache } from '../table-types'
import { integrationMcpServers } from './mcp'

export const integrationInstallations = pgTable(
  'integration_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** The integration's id (`defineIntegration({ id })`). Code, so no foreign key. */
    integrationId: text('integration_id').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    appMode: text('app_mode').$type<IntegrationAppMode>().notNull().default('operator'),
    /** The organisation's own app (`app_mode = 'own_app'`): the client id, and the secret sealed. */
    ownAppClientId: text('own_app_client_id'),
    ownAppSecretEnc: text('own_app_secret_enc'),
    ownAppSecretExpiresAt: timestamp('own_app_secret_expires_at', { withTimezone: true }),
    /** The vendor's id for this organisation (an Entra tenant id), once bound. */
    externalTenantId: text('external_tenant_id'),
    /** The vendor's address an admin entered, an origin (`defineIntegration({ baseUrl })`). */
    baseUrl: text('base_url'),
    policy: jsonb('policy').$type<IntegrationPolicy>().notNull(),
    /** Validated by the integration's own settings schema on write. */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /** A declared MCP integration's last `tools/list` and its caching hint; null before the first. */
    mcpTools: jsonb('mcp_tools').$type<DeclaredMcpToolsCache | DeclaredMcpServersCache>(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('integration_installations_tenant_integration_idx').on(
      table.tenantId,
      table.integrationId
    ),
    // One vendor tenant belongs to one organisation per integration: the per-app webhook route
    // finds the organisation through it. Partial: an unbound installation has none.
    uniqueIndex('integration_installations_external_tenant_idx')
      .on(table.integrationId, table.externalTenantId)
      .where(sql`${table.externalTenantId} IS NOT NULL`),
    tenantIsolation('integration_installations'),
  ]
)

export const integrationConnections = pgTable(
  'integration_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    installationId: uuid('installation_id')
      .notNull()
      .references(() => integrationInstallations.id, { onDelete: 'cascade' }),
    /** Repeated from the installation so a row's own fields carry its ability check. */
    integrationId: text('integration_id').notNull(),
    ownerType: text('owner_type').$type<IntegrationOwnerType>().notNull(),
    /** The person who owns it; null for an organisation connection. */
    ownerUserId: uuid('owner_user_id'),
    /**
     * Which connection of the owner this is. `default` for an integration that allows one per
     * owner, so the unique index refuses a second; a fresh id for one that allows several.
     */
    slot: text('slot').notNull().default('default'),
    label: text('label').notNull(),
    /**
     * The remote MCP server a connection of the reserved integration `mcp` is for, and only then.
     * Removing the server removes its connections (and their credentials) in the database.
     */
    mcpServerId: uuid('mcp_server_id'),
    externalAccountId: text('external_account_id'),
    /** The domain the vendor said the account belongs to (`account`); null when it named none. */
    accountDomain: text('account_domain'),
    /**
     * Where its credential may go, for an integration with more than one place (`placement.ts`): the
     * vendor's environment it was made in, and the value of the setting its key was given for.
     * Written with the credential and never changed without a new one. A data migration that moves a
     * connection in sets them; null, where the integration declares places, calls nowhere.
     */
    environment: text('environment'),
    keySetting: text('key_setting'),
    state: text('state').$type<IntegrationConnectionState>().notNull().default('healthy'),
    scopes: text('scopes').array().notNull().default([]),
    lastProblem: jsonb('last_problem').$type<IntegrationProblem>(),
    healthCheckedAt: timestamp('health_checked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    /** When the credential the vendor gave expires (an API key, an app secret), for the reminders. */
    credentialExpiresAt: timestamp('credential_expires_at', { withTimezone: true }),
    /** Who made it; for an OAuth organisation connection, whose vendor account it holds. */
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    // Losing the membership loses the person's connections, in the database rather than in a
    // service. A null owner (an organisation connection) is not constrained by it.
    foreignKey({
      columns: [table.tenantId, table.ownerUserId],
      foreignColumns: [tenantUsers.tenantId, tenantUsers.userId],
      name: 'integration_connections_membership_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.mcpServerId],
      foreignColumns: [integrationMcpServers.tenantId, integrationMcpServers.id],
      name: 'integration_connections_mcp_server_fk',
    }).onDelete('cascade'),
    check(
      'integration_connections_mcp_server_chk',
      sql`(${table.integrationId} = 'mcp') = (${table.mcpServerId} IS NOT NULL)`
    ),
    // A plugin's own tables point at `(tenant_id, id)` and cascade from it.
    uniqueIndex('integration_connections_tenant_id_idx').on(table.tenantId, table.id),
    uniqueIndex('integration_connections_owner_slot_idx').on(
      table.tenantId,
      table.integrationId,
      table.ownerType,
      sql`coalesce(${table.ownerUserId}::text, '')`,
      table.slot
    ),
    index('integration_connections_installation_idx').on(table.tenantId, table.installationId),
    index('integration_connections_owner_idx').on(table.tenantId, table.ownerUserId),
    check(
      'integration_connections_owner_chk',
      sql`(${table.ownerType} = 'org' AND ${table.ownerUserId} IS NULL) OR (${table.ownerType} = 'user' AND ${table.ownerUserId} IS NOT NULL)`
    ),
    tenantIsolation('integration_connections'),
  ]
)

export const integrationCredentials = pgTable(
  'integration_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => integrationConnections.id, { onDelete: 'cascade' }),
    /** `access`, `refresh`, `apiKey`… a field of the connection's credential. */
    name: text('name').notNull(),
    /** Sealed with `integration_credentials:<id>` as its AAD (`credentials.ts`). */
    valueEnc: text('value_enc').notNull(),
    /** The key that sealed `value_enc` (`sealedKeyId`); null for a value sealed before the keyring. */
    kid: text('kid'),
    /** When this value stops working (an access token), for the refresh. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('integration_credentials_connection_name_idx').on(table.connectionId, table.name),
    index('integration_credentials_tenant_idx').on(table.tenantId, table.connectionId),
    tenantIsolation('integration_credentials'),
  ]
)

export const integrationRefreshClaims = pgTable(
  'integration_refresh_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => integrationConnections.id, { onDelete: 'cascade' }),
    /** Who holds it: a random token the holder keeps to release it. */
    claimedBy: text('claimed_by').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
    /** A holder that died stops blocking at this time. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  table => [
    // One live claim per connection: the insert that wins is the one that refreshes.
    uniqueIndex('integration_refresh_claims_connection_idx').on(table.connectionId),
    index('integration_refresh_claims_tenant_idx').on(table.tenantId, table.expiresAt),
    tenantIsolation('integration_refresh_claims'),
  ]
)

/**
 * What each connection did each UTC day: how many calls, how many failed, and when the last one ran.
 * Counts only, never a URL, a header or a body. One row per `(connection, day)`, written by an
 * upsert that adds to it, so concurrent calls never lose one. Deleted with the connection, and by
 * `INTEGRATIONS_RETENTION_DAYS`.
 */
export const integrationDailyCounters = pgTable(
  'integration_daily_counters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => integrationConnections.id, { onDelete: 'cascade' }),
    /** The UTC day, `YYYY-MM-DD`. */
    day: date('day', { mode: 'string' }).notNull(),
    calls: integer('calls').notNull().default(0),
    errors: integer('errors').notNull().default(0),
    lastCallAt: timestamp('last_call_at', { withTimezone: true }),
  },
  table => [
    uniqueIndex('integration_daily_counters_connection_day_idx').on(table.connectionId, table.day),
    index('integration_daily_counters_tenant_day_idx').on(table.tenantId, table.day),
    tenantIsolation('integration_daily_counters'),
  ]
)

/**
 * What people were last told about one connection or installation, so a notice is not sent twice:
 * the worse state and when (the cooldown), and the expiry reminder last sent (14 or 3 days before).
 * `subject` is `connection:<id>` or `installation:<id>`; one row per subject. A `consent:<id>` row is a
 * spent consent step (`connect.ts`): its unique subject is what makes a continuation single use. No foreign key to the
 * subject, so the nightly prune removes the rows no one has touched for the retention period.
 */
export const integrationNotices = pgTable(
  'integration_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    subject: text('subject').notNull(),
    notifiedState: text('notified_state').$type<IntegrationConnectionState>(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    expiryNoticeDays: integer('expiry_notice_days'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('integration_notices_subject_idx').on(table.tenantId, table.subject),
    tenantIsolation('integration_notices'),
  ]
)

/**
 * A person's recorded consent that a trigger may act as them (`actAs`): the run engine, an event
 * or a schedule borrows nobody's connection silently. One row per `(person, integration, trigger)`;
 * the person creates it for themselves, whatever their role, and withdrawing it deletes the row.
 * Losing the membership deletes the person's consents, in the database (composite foreign key).
 * The audit row `integration.act_as_set` is the durable record of granting and withdrawing.
 */
export const integrationActAsConsents = pgTable(
  'integration_act_as_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    userId: uuid('user_id').notNull(),
    integrationId: text('integration_id').notNull(),
    /** What the person consented to: a trigger's key (`agent:daily-digest`), or `*` for any. */
    triggerKey: text('trigger_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [tenantUsers.tenantId, tenantUsers.userId],
      name: 'integration_act_as_consents_membership_fk',
    }).onDelete('cascade'),
    uniqueIndex('integration_act_as_consents_unique_idx').on(
      table.tenantId,
      table.userId,
      table.integrationId,
      table.triggerKey
    ),
    tenantIsolation('integration_act_as_consents'),
  ]
)

export const integrationMcpConnectionToolChoices = pgTable(
  'integration_mcp_connection_tool_choices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    connectionId: uuid('connection_id').notNull(),
    /** The tool's name on the server, as `tools/list` gave it. */
    toolName: text('tool_name').notNull(),
    /** The person's own choice. It never turns on what the admin turned off. */
    approval: text('approval').$type<'allow' | 'ask' | 'off'>().notNull(),
    ...timestamps(),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.connectionId],
      foreignColumns: [integrationConnections.tenantId, integrationConnections.id],
      name: 'integration_mcp_connection_tool_choices_connection_fk',
    }).onDelete('cascade'),
    uniqueIndex('integration_mcp_connection_tool_choices_tool_idx').on(
      table.tenantId,
      table.connectionId,
      table.toolName
    ),
    check(
      'integration_mcp_connection_tool_choices_approval_chk',
      sql`${table.approval} IN ('allow', 'ask', 'off')`
    ),
    tenantIsolation('integration_mcp_connection_tool_choices'),
  ]
)
