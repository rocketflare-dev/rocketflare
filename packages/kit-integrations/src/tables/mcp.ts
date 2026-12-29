/**
 * The remote MCP servers' tables and the organisation's integration settings. All are
 * tenant-scoped and call `tenantIsolation()`. The contracts: `@rocketflare/kit-contracts/integrations`.
 *
 * - `integration_org_settings` — one row per organisation that has set its policy; no row is every
 *   default (`mcp_servers = 'off'`, `mcp_tools_cache_minutes = 60`). The unit's own row, like `mcp_settings`, rather than a key in
 *   `tenant_settings.settings`: that bag is the app's, shallow-merged by a route that neither
 *   validates nor audits it, and kit-core cannot know this unit's fields.
 * - `integration_mcp_servers` — a server an admin added: its URL, how it signs in (never the key:
 *   that is a connection's credential in the vault), whose connection its tools use, its trust
 *   (`untrusted` by default) and the cached `tools/list`. The slug names its tools, so it is unique
 *   per organisation. Its connections are `integration_connections` rows of the reserved
 *   integration `mcp`, keyed to it by `(tenant_id, mcp_server_id)` and deleted with it. For an
 *   `oauth2` server, what discovery found (`oauth`: the endpoints every sign-in and refresh is
 *   pinned to) and, only where its authorization server required a registration, the client it
 *   registered for the app, one per issuer, sealed bound to the row (`oauth_client_enc`). The
 *   protocol era the server was found to speak (`protocol`), and the cached list's caching hints
 *   (`tools_cache`).
 * - `integration_mcp_tool_exposures` — the admin's decision on one tool, by name: offered or not,
 *   and a side-effect override. Rows, not a field of the cache, so a refresh never loses a
 *   decision and a tool the server drops and lists again comes back as the admin left it. No row
 *   is not offered.
 * - `integration_mcp_connection_tool_choices` (declared in `integrations.ts`, which holds the connections it points at) — a person's own choice for one tool of
 *   THEIR connection. Keyed to the connection by `(tenant_id, connection_id)` and deleted with it. A
 *   row is kept only where it differs from the admin's choice when it was made. It counts over the
 *   admin's Always allow or Needs approval, never over Off (`mcpEffectiveApproval`). No row: the organisation's choice.
 */
import type {
  IntegrationMcpAuth,
  IntegrationMcpServerPolicy,
  IntegrationMcpSideEffects,
  IntegrationMcpTool,
  IntegrationMcpToolApproval,
  IntegrationOwnership,
  McpToolsCacheMinutes,
} from '@rocketflare/kit-contracts/integrations'
import { tenantRef, timestamps } from '@rocketflare/kit-core/db/internal/columns'
import { tenantIsolation } from '@rocketflare/kit-core/db/internal/rls'
import { tenants, users } from '@rocketflare/kit-core/schema'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type { McpOAuthDiscovery, McpProtocolRecord, McpToolsCache } from '../table-types'

export const integrationOrgSettings = pgTable(
  'integration_org_settings',
  {
    tenantId: tenantRef(tenants).primaryKey(),
    /** Which remote MCP servers the organisation allows: `off`, `trusted_only` or `any`. */
    mcpServers: text('mcp_servers').$type<IntegrationMcpServerPolicy>().notNull().default('off'),
    /** How long a server's list of tools is kept before it is asked for again. */
    mcpToolsCacheMinutes: integer('mcp_tools_cache_minutes')
      .$type<McpToolsCacheMinutes>()
      .notNull()
      .default(60),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    check(
      'integration_org_settings_mcp_tools_cache_chk',
      sql`${table.mcpToolsCacheMinutes} IN (15, 60, 360, 1440)`
    ),
    check(
      'integration_org_settings_mcp_servers_chk',
      sql`${table.mcpServers} IN ('off', 'trusted_only', 'any')`
    ),
    tenantIsolation('integration_org_settings'),
  ]
)

export const integrationMcpServers = pgTable(
  'integration_mcp_servers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Names its tools `<slug>_<tool>`. */
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    /** Origin and path, checked by `integrationMcpServerUrlSchema`. */
    url: text('url').notNull(),
    /** How the app signs in; never the key. */
    auth: jsonb('auth').$type<IntegrationMcpAuth>().notNull(),
    ownership: text('ownership').$type<IntegrationOwnership>().notNull().default('org'),
    /** A model's tool may use the organisation's connection for a person with none (`both` only). */
    shareOrganisationAccount: boolean('share_organisation_account').notNull().default(false),
    /** The last `tools/list`, as the server gave it: shown to an admin, never trusted. */
    tools: jsonb('tools').$type<IntegrationMcpTool[]>().notNull().default([]),
    toolsFetchedAt: timestamp('tools_fetched_at', { withTimezone: true }),
    /** How fresh the cached list may be thought, from its `ttlMs` and `cacheScope`; null before the first. */
    toolsCache: jsonb('tools_cache').$type<McpToolsCache>(),
    /** The era and version the server was last found to speak (`client/mcp-transport.ts`). */
    protocol: jsonb('protocol').$type<McpProtocolRecord>(),
    /** What OAuth discovery found (`client/mcp-oauth.ts`); null until the first sign-in starts. */
    oauth: jsonb('oauth').$type<McpOAuthDiscovery>(),
    /**
     * The clients dynamic registrations gave the app, one per issuer (`{ clients:
     * McpRegisteredClient[] }`, JSON), sealed with `integration_mcp_servers:<id>:oauth_client` as
     * its AAD. Null when no authorization server has needed one.
     */
    oauthClientEnc: text('oauth_client_enc'),
    /**
     * The service's logo as a `data:` URL (`mcpLogoSchema`): fetched by the server through the URL
     * guard (`client/mcp-logo.ts`) when its tools are checked, never by a browser. Null: none.
     */
    logo: text('logo'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('integration_mcp_servers_tenant_slug_idx').on(table.tenantId, table.slug),
    // Connections and exposures point at `(tenant_id, id)` and cascade from it.
    uniqueIndex('integration_mcp_servers_tenant_id_idx').on(table.tenantId, table.id),
    tenantIsolation('integration_mcp_servers'),
  ]
)

export const integrationMcpToolExposures = pgTable(
  'integration_mcp_tool_exposures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    serverId: uuid('server_id').notNull(),
    /** The tool's name on the server, as `tools/list` gave it. */
    toolName: text('tool_name').notNull(),
    /** `allow`, `ask` or `off` (`IntegrationMcpToolApproval`). */
    approval: text('approval').$type<IntegrationMcpToolApproval>().notNull().default('ask'),
    /** The admin's override of `readOnlyHint`; null when the hint decides. */
    sideEffects: text('side_effects').$type<IntegrationMcpSideEffects>(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    foreignKey({
      columns: [table.tenantId, table.serverId],
      foreignColumns: [integrationMcpServers.tenantId, integrationMcpServers.id],
      name: 'integration_mcp_tool_exposures_server_fk',
    }).onDelete('cascade'),
    uniqueIndex('integration_mcp_tool_exposures_tool_idx').on(
      table.tenantId,
      table.serverId,
      table.toolName
    ),
    check(
      'integration_mcp_tool_exposures_approval_chk',
      sql`${table.approval} IN ('allow', 'ask', 'off')`
    ),
    check(
      'integration_mcp_tool_exposures_side_effects_chk',
      sql`${table.sideEffects} IS NULL OR ${table.sideEffects} IN ('read', 'write')`
    ),
    tenantIsolation('integration_mcp_tool_exposures'),
  ]
)
