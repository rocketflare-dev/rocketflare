/**
 * The integrations contracts (`kit:integrations`): what an integration is to a client, an
 * organisation's installation of one, and the connections under it. Design:
 * `docs/plans/integrations.md` (kit repository).
 *
 * - An **installation** is one per organisation per integration: on or off, whose OAuth app it
 *   uses, its policy and its settings.
 * - A **connection** is an account with a credential, held by the organisation or by one person.
 *
 * **Credentials are write-only.** A request may carry an API key's fields or the organisation's own
 * app secret; no response carries one, sealed or not. A response says only whether one is set.
 */
import { z } from 'zod'

/** An integration's id: its unit's namespace for tools and events. Lower case, `-` or `_` inside. */
export const INTEGRATION_ID_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/
export const integrationIdSchema = z
  .string()
  .regex(INTEGRATION_ID_PATTERN, 'not a valid integration id')
export type IntegrationId = z.infer<typeof integrationIdSchema>

/** How a connection proves itself to the vendor. */
export const INTEGRATION_AUTH_KINDS = ['api_key', 'oauth2', 'none'] as const
export const integrationAuthKindSchema = z.enum(INTEGRATION_AUTH_KINDS)
export type IntegrationAuthKind = z.infer<typeof integrationAuthKindSchema>

/**
 * The OAuth flows: `auth_code` (a person signs in at the vendor, with PKCE), `client_credentials`
 * (the app's own identity, no person), `admin_consent` (an admin grants the app to their whole
 * vendor tenant, then the app acts by client credentials).
 */
export const INTEGRATION_OAUTH_FLOWS = ['auth_code', 'client_credentials', 'admin_consent'] as const
export const integrationOAuthFlowSchema = z.enum(INTEGRATION_OAUTH_FLOWS)
export type IntegrationOAuthFlow = z.infer<typeof integrationOAuthFlowSchema>

/** Who a connection belongs to: the organisation, or one person in it. */
export const INTEGRATION_OWNER_TYPES = ['org', 'user'] as const
export const integrationOwnerTypeSchema = z.enum(INTEGRATION_OWNER_TYPES)
export type IntegrationOwnerType = z.infer<typeof integrationOwnerTypeSchema>

/** Which owners an integration allows: organisation accounts, personal accounts, or both. */
export const INTEGRATION_OWNERSHIPS = ['org', 'user', 'both'] as const
export const integrationOwnershipSchema = z.enum(INTEGRATION_OWNERSHIPS)
export type IntegrationOwnership = z.infer<typeof integrationOwnershipSchema>

/**
 * A connection's one state, which the screens word plainly:
 *
 * - `healthy` — calls succeed ("Connected")
 * - `degraded` — repeated vendor failures, or a lapsed subscription ("Needs attention")
 * - `needs_reconnect` — the vendor refused the credential: revoked, expired ("Reconnect needed")
 * - `error` — a failure no reconnect fixes, such as a setting ("Needs attention")
 * - `disconnected` — its credential was deleted; the row and its data stay ("Turned off")
 */
export const INTEGRATION_CONNECTION_STATES = [
  'healthy',
  'degraded',
  'needs_reconnect',
  'error',
  'disconnected',
] as const
export const integrationConnectionStateSchema = z.enum(INTEGRATION_CONNECTION_STATES)
export type IntegrationConnectionState = z.infer<typeof integrationConnectionStateSchema>

/**
 * The words a person sees for a state, everywhere (cards, Home, the command line): plain, with no
 * machinery in them. A screen never invents its own.
 */
export const INTEGRATION_STATE_LABELS: Record<IntegrationConnectionState, string> = {
  healthy: 'Connected',
  degraded: 'Needs attention',
  error: 'Needs attention',
  needs_reconnect: 'Reconnect needed',
  disconnected: 'Turned off',
}

/** Whose OAuth app an installation uses: the deployment operator's, or the organisation's own. */
export const INTEGRATION_APP_MODES = ['operator', 'own_app'] as const
export const integrationAppModeSchema = z.enum(INTEGRATION_APP_MODES)
export type IntegrationAppMode = z.infer<typeof integrationAppModeSchema>

/** Which remote MCP servers an organisation's admins may add. Read from the MCP client's phase. */
export const INTEGRATION_MCP_SERVER_POLICIES = ['off', 'trusted_only', 'any'] as const
export const integrationMcpServerPolicySchema = z.enum(INTEGRATION_MCP_SERVER_POLICIES)
export type IntegrationMcpServerPolicy = z.infer<typeof integrationMcpServerPolicySchema>

/**
 * An installation's policy. Configuration that narrows what the role matrix allows, never a
 * power: a member connects their own account only when the matrix lets them AND
 * `allowUserConnections` is on.
 */
export const integrationPolicySchema = z.object({
  allowUserConnections: z.boolean(),
  /** Extra OAuth scopes to request beyond the integration's own; never fewer. */
  extraScopes: z.array(z.string().min(1).max(200)).max(50),
  mcpServers: integrationMcpServerPolicySchema,
})
export type IntegrationPolicy = z.infer<typeof integrationPolicySchema>

/** One field of an API-key connection's form. `secret` fields are masked and never read back. */
export const integrationCredentialFieldSchema = z.object({
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/),
  /** Plain words for the form ("API key", "Account subdomain"). */
  label: z.string(),
  secret: z.boolean(),
  /** Where to find it, in plain words. */
  help: z.string().optional(),
})
export type IntegrationCredentialField = z.infer<typeof integrationCredentialFieldSchema>

/** What an integration is to a client: the card on the overview, and what connecting asks for. */
export const integrationDescriptorSchema = z.object({
  id: integrationIdSchema,
  /** The unit (`kit:…`, a plugin's or a domain's id) that declares it. */
  unit: z.string(),
  title: z.string(),
  /** One plain sentence: what connecting it lets the app do. */
  description: z.string(),
  /** An image URL, or null for the screens' fallback mark. */
  iconUrl: z.string().nullable(),
  auth: z.array(integrationAuthKindSchema).min(1),
  oauthFlows: z.array(integrationOAuthFlowSchema),
  ownership: integrationOwnershipSchema,
  /** Several connections per owner (two workspaces), or one. */
  many: z.boolean(),
  /** Asked for by an API-key connection. Empty for OAuth and `none`. */
  credentialFields: z.array(integrationCredentialFieldSchema),
  /** What the connection may do, as plain sentences ("Can read calendars"). */
  permissions: z.array(z.string()),
  /** False when the operator's app secrets this integration needs are not configured. */
  available: z.boolean(),
})
export type IntegrationDescriptor = z.infer<typeof integrationDescriptorSchema>

/** An organisation's installation of one integration. Never a secret: only whether one is set. */
export const integrationInstallationSchema = z.object({
  id: z.string().uuid(),
  integrationId: integrationIdSchema,
  enabled: z.boolean(),
  appMode: integrationAppModeSchema,
  /** True when the organisation's own app secret is stored (under `own_app`). */
  hasOwnAppSecret: z.boolean(),
  /** The organisation's own app's client id, which is not a secret. */
  ownAppClientId: z.string().nullable(),
  /** When the organisation's own app secret expires, for the reminders; null when none was given. */
  ownAppSecretExpiresAt: z.coerce.date().nullable(),
  /** The vendor's id for the organisation's account there (an Entra tenant id), once bound. */
  externalTenantId: z.string().nullable(),
  policy: integrationPolicySchema,
  /** Validated by the integration's own settings schema on write. */
  settings: z.record(z.string(), z.unknown()),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  updatedByUserId: z.string().uuid().nullable(),
})
export type IntegrationInstallation = z.infer<typeof integrationInstallationSchema>

/** The last failure, worded for a person, with a stable code a screen may branch on. */
export const integrationProblemSchema = z.object({
  code: z.string(),
  /** What happened and what to do, in plain words. */
  message: z.string(),
  at: z.coerce.date(),
})
export type IntegrationProblem = z.infer<typeof integrationProblemSchema>

/** One connection. Never its credential. */
export const integrationConnectionSchema = z.object({
  id: z.string().uuid(),
  integrationId: integrationIdSchema,
  installationId: z.string().uuid(),
  ownerType: integrationOwnerTypeSchema,
  /** The person who owns it; null for an organisation connection. */
  ownerUserId: z.string().uuid().nullable(),
  /** A name a person chose or the vendor's account name ("Acme workspace"). */
  label: z.string(),
  /** The vendor's account id, shown under Details. */
  externalAccountId: z.string().nullable(),
  state: integrationConnectionStateSchema,
  /** The scopes the vendor granted, shown under Details. */
  scopes: z.array(z.string()),
  lastProblem: integrationProblemSchema.nullable(),
  healthCheckedAt: z.coerce.date().nullable(),
  lastUsedAt: z.coerce.date().nullable(),
  /** When set: the credential the vendor gave expires then (an API key, an app secret). */
  credentialExpiresAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  /** Who made it; for an OAuth organisation connection, whose vendor account it holds. */
  createdByUserId: z.string().uuid().nullable(),
})
export type IntegrationConnection = z.infer<typeof integrationConnectionSchema>

/** One card of `GET /api/integrations`: the integration, its installation, and what the reader may see. */
export const integrationOverviewItemSchema = z.object({
  integration: integrationDescriptorSchema,
  /** Null until an admin first turns it on or connects it. */
  installation: integrationInstallationSchema.nullable(),
  /** The organisation's connections (state only for a reader who cannot manage them). */
  organisationConnections: z.array(integrationConnectionSchema),
  /** The reader's own connections. */
  myConnections: z.array(integrationConnectionSchema),
})
export type IntegrationOverviewItem = z.infer<typeof integrationOverviewItemSchema>

export const integrationOverviewResponseSchema = z.object({
  items: z.array(integrationOverviewItemSchema),
})
export type IntegrationOverviewResponse = z.infer<typeof integrationOverviewResponseSchema>

/** `GET /api/integrations/connections` — `owner` narrows to the organisation's or the reader's own. */
export const integrationConnectionListQuerySchema = z.object({
  owner: z.enum(['org', 'mine', 'all']).default('all'),
  integrationId: integrationIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
})
export type IntegrationConnectionListQuery = z.infer<typeof integrationConnectionListQuerySchema>

/** `PUT /api/integrations/:integrationId/installation` — any subset; absent is left as it is. */
export const updateIntegrationInstallationRequestSchema = z
  .object({
    enabled: z.boolean(),
    appMode: integrationAppModeSchema,
    /** The organisation's own app. The secret is write-only; `null` deletes the stored one. */
    ownApp: z
      .object({
        clientId: z.string().min(1).max(500),
        clientSecret: z.string().min(1).max(4000).nullable(),
        /** When the vendor said the secret expires, for the reminders. */
        secretExpiresAt: z.coerce.date().nullable().optional(),
      })
      .strict(),
    policy: integrationPolicySchema.partial().strict(),
    settings: z.record(z.string(), z.unknown()),
  })
  .partial()
  .strict()
  .refine(body => Object.keys(body).length > 0, 'nothing to update')
export type UpdateIntegrationInstallationRequest = z.infer<
  typeof updateIntegrationInstallationRequestSchema
>

/**
 * `POST /api/integrations/:integrationId/connections` — start a connection, or reconnect one
 * (`connectionId`). OAuth answers a URL to send the browser to; an API key connects at once.
 */
export const startIntegrationConnectionRequestSchema = z.discriminatedUnion('method', [
  z
    .object({
      method: z.literal('oauth2'),
      owner: integrationOwnerTypeSchema,
      flow: integrationOAuthFlowSchema.optional(),
      label: z.string().min(1).max(120).optional(),
      connectionId: z.string().uuid().optional(),
      /** A same-origin path to come back to; checked with `isSameOriginPath`. */
      returnTo: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      method: z.literal('api_key'),
      owner: integrationOwnerTypeSchema,
      label: z.string().min(1).max(120).optional(),
      connectionId: z.string().uuid().optional(),
      /** The descriptor's `credentialFields`, by name. Write-only. */
      fields: z.record(z.string(), z.string().max(4000)),
      expiresAt: z.coerce.date().nullable().optional(),
    })
    .strict(),
  z
    .object({
      method: z.literal('none'),
      owner: integrationOwnerTypeSchema,
      label: z.string().min(1).max(120).optional(),
    })
    .strict(),
])
export type StartIntegrationConnectionRequest = z.infer<
  typeof startIntegrationConnectionRequestSchema
>

export const startIntegrationConnectionResponseSchema = z.discriminatedUnion('kind', [
  /** Send the browser here; the vendor returns it to the kit's callback. */
  z.object({ kind: z.literal('redirect'), url: z.string().url() }),
  z.object({ kind: z.literal('connected'), connection: integrationConnectionSchema }),
])
export type StartIntegrationConnectionResponse = z.infer<
  typeof startIntegrationConnectionResponseSchema
>

/** `POST /api/integrations/connections/:id/test` — the health probe's answer, now. */
export const integrationTestResponseSchema = z.object({
  state: integrationConnectionStateSchema,
  checkedAt: z.coerce.date(),
  problem: integrationProblemSchema.nullable(),
  /** How long the vendor took to answer, in milliseconds. Absent when no call was made. */
  durationMs: z.number().int().nonnegative().optional(),
})
export type IntegrationTestResponse = z.infer<typeof integrationTestResponseSchema>

/**
 * `GET /api/admin/integrations` — the platform admin's view across organisations: for each
 * integration, how many connections are in each state and in how many organisations. **Counts and
 * ids only**: no organisation, person, label or credential, so the view cannot be used to read
 * anyone's data.
 */
export const adminIntegrationCountsSchema = z.object({
  items: z.array(
    z.object({
      integrationId: integrationIdSchema,
      title: z.string(),
      /** Every state is present, 0 when none. */
      counts: z.object({
        healthy: z.number().int().nonnegative(),
        degraded: z.number().int().nonnegative(),
        needs_reconnect: z.number().int().nonnegative(),
        error: z.number().int().nonnegative(),
        disconnected: z.number().int().nonnegative(),
      }),
      total: z.number().int().nonnegative(),
      /** In how many organisations the integration is turned on. */
      organisations: z.number().int().nonnegative(),
    })
  ),
})
export type AdminIntegrationCounts = z.infer<typeof adminIntegrationCountsSchema>
