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

/**
 * How one tool of a remote MCP server may be used: `allow` runs without asking (Always allow),
 * `ask` asks a person before each call (Needs approval), `off` is never offered.
 */
export const INTEGRATION_MCP_TOOL_APPROVALS = ['allow', 'ask', 'off'] as const
export const integrationMcpToolApprovalSchema = z.enum(INTEGRATION_MCP_TOOL_APPROVALS)
export type IntegrationMcpToolApproval = z.infer<typeof integrationMcpToolApprovalSchema>

/** What the admin decided a tool does, over the server's own `readOnlyHint`. Unset: the hint decides. */
export const INTEGRATION_MCP_SIDE_EFFECTS = ['read', 'write'] as const
export const integrationMcpSideEffectsSchema = z.enum(INTEGRATION_MCP_SIDE_EFFECTS)
export type IntegrationMcpSideEffects = z.infer<typeof integrationMcpSideEffectsSchema>

/** A domain accounts belong to, as an admin types it: kept lower case. */
export const accountDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
    'Enter a domain, like acme.com'
  )

/**
 * An installation's policy. Configuration that narrows what the role matrix allows, never a
 * power: a member connects their own account only when the matrix lets them AND
 * `allowUserConnections` is on. The organisation's MCP server policy is not here: it is one per
 * organisation, not per integration (`integrationMcpPolicySchema`).
 */
export const integrationPolicySchema = z.object({
  allowUserConnections: z.boolean(),
  /** Extra OAuth scopes to request beyond the integration's own; never fewer. */
  extraScopes: z.array(z.string().min(1).max(200)).max(50),
  /**
   * The integration's tools an admin chose for, by each tool's own name (`<product>.<tool>` where it
   * has products): over the choice its code starts it with. In an update, the tools and the fields
   * named change.
   */
  tools: z
    .record(
      z.string().min(1).max(128),
      z
        .object({
          approval: integrationMcpToolApprovalSchema.optional(),
          /** `null` hands the decision back to the server's hint. */
          sideEffects: integrationMcpSideEffectsSchema.nullable().optional(),
        })
        .strict()
    )
    .optional(),
  /**
   * The products (a declared MCP integration's `servers`, any other's `products`) an admin turned on
   * or off, by key: over where its code starts each. In an update, the products named change.
   */
  servers: z.record(z.string().min(1).max(24), z.boolean()).optional(),
  /**
   * Agents may use the organisation's account for a person with none of their own. Only for an
   * integration that takes either kind; absent is no. The app's own code is not limited by it.
   */
  shareOrganisationAccount: z.boolean().optional(),
  /**
   * Only accounts of these domains may be connected and used (`acme.com`); empty or absent, any.
   * For an integration that names its accounts (its descriptor's `limitsAccounts`).
   */
  allowedDomains: z.array(accountDomainSchema).max(50).optional(),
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

const settingFieldBase = {
  /** Its key in the installation's `settings`. */
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/),
  label: z.string(),
  /** What it changes, in plain words. */
  help: z.string().optional(),
}

/**
 * One field of an integration's settings, as an admin sees it: a choice from a list, which must be
 * made, or a short text. It describes a screen; the integration's own schema decides what is saved.
 */
export const integrationSettingFieldSchema = z.discriminatedUnion('kind', [
  z.object({
    ...settingFieldBase,
    kind: z.literal('choice'),
    options: z.array(z.object({ value: z.string().min(1), label: z.string() })),
  }),
  z.object({
    ...settingFieldBase,
    kind: z.literal('text'),
    /** It may be left empty, and is then not saved. */
    optional: z.boolean().optional(),
    maxLength: z.number().int().min(1).max(2000).optional(),
  }),
])
export type IntegrationSettingField = z.infer<typeof integrationSettingFieldSchema>

/** An integration's settings form and what is saved in it. */
export const integrationSettingsFormSchema = z.object({
  fields: z.array(integrationSettingFieldSchema),
  /** By field name; a field with nothing saved and no default is left out. */
  values: z.record(z.string(), z.string()),
  /** The field the integration's key is for: changing it removes the key, and a new one is asked for. */
  keyFollows: z.string().optional(),
})
export type IntegrationSettingsForm = z.infer<typeof integrationSettingsFormSchema>

/**
 * A host name that names something on the internet, not inside a network or on this machine: no
 * IP literal (v4, v6, or a numeric or hex form of one), no single label, no `localhost`, no
 * private suffix. A Worker cannot resolve DNS, so a public name that resolves to a private address
 * is not caught here; the platform's egress does not reach private networks, which is the layer
 * that holds. The one copy: the URL guard (`kit-integrations`' `client/url-guard.ts`) and the
 * MCP server's metadata fetch use it, and so do the schemas below.
 */
export function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.startsWith('[') || host.includes(':')) return false // IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false
  // `0x7f.1`, `2130706433` and friends: an all-numeric or hex label is an address, not a name.
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(host)) return false
  if (host === 'localhost' || !host.includes('.')) return false
  return !PRIVATE_HOST_SUFFIXES.some(suffix => host.endsWith(suffix))
}
const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.localhost', '.localdomain', '.home.arpa']

/**
 * Why `value` cannot be an address an admin enters for the app to call, or null when it can: an
 * https URL on the default port, with no user name or password in it, on a public host
 * (`isPublicHostname`). The rule both admin-entered addresses share (an installation's base URL,
 * a remote MCP server's URL); the URL guard holds the same at call time.
 */
export function publicHttpsUrlProblem(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'not a URL'
  }
  if (url.protocol !== 'https:') return 'must be an https address'
  if (url.port !== '') return 'must not name a port'
  if (url.username || url.password) return 'must not carry a user name or password'
  if (url.hash) return 'must not carry a fragment (the part after #)'
  if (!isPublicHostname(url.hostname)) return 'must be a public address, not a private or local one'
  return null
}

/** A URL refused by `publicHttpsUrlProblem`, as a schema issue; else the parsed URL. */
function parsePublicHttpsUrl(value: string, ctx: z.RefinementCtx): URL | null {
  const problem = publicHttpsUrlProblem(value)
  if (problem) {
    ctx.addIssue({ code: 'custom', message: `The address ${problem}` })
    return null
  }
  return new URL(value)
}

/**
 * The URL as kept: origin, path without a trailing slash, query. `https://x.com/` is
 * `https://x.com`; `https://x.com/a/?k=v` is `https://x.com/a?k=v`.
 */
export function normalisePublicUrl(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`
}

/**
 * An installation's base URL, as an admin enters it: checked by `publicHttpsUrlProblem`, then kept
 * whole with `normalisePublicUrl`: its path and its query stay, because the addresses admins enter
 * for outbound webhooks (Slack, Teams, Svix incoming-webhook URLs) are full URLs, and some carry
 * their token in the query. A fragment is refused. A query may hold a secret, so it is never
 * logged or audited, and only someone who may manage the integration is shown it.
 */
export const integrationBaseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .transform((value, ctx) => {
    const url = parsePublicHttpsUrl(value, ctx)
    return url ? normalisePublicUrl(url) : z.NEVER
  })

/** The base URL field an integration asks an admin for (`defineIntegration({ baseUrl })`). */
export const integrationBaseUrlFieldSchema = z.object({
  /** Plain words for the field ("Your Jira site"). */
  label: z.string().min(1),
  /** Where to find it, in plain words. */
  help: z.string().optional(),
})
export type IntegrationBaseUrlField = z.infer<typeof integrationBaseUrlFieldSchema>

/** How a vendor's deliveries reach the app: an endpoint per connection, or one per integration. */
export const INTEGRATION_WEBHOOK_MODES = ['endpoint', 'app'] as const
export const integrationWebhookModeSchema = z.enum(INTEGRATION_WEBHOOK_MODES)
export type IntegrationWebhookMode = z.infer<typeof integrationWebhookModeSchema>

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
  /** False when there is no way to connect it: its sign-in needs an app nobody set up, and it takes no key. */
  available: z.boolean(),
  /**
   * Its sign-in cannot be used now: it needs an app, and neither the operator nor the organisation
   * has set one up. One that also takes a key is still `available`, by the key alone.
   */
  signInUnavailable: z.literal(true).optional(),
  /** Its sign-in needs an app and the operator set none up: an organisation must save its own. */
  needsOwnApp: z.literal(true).optional(),
  /**
   * Set when an admin enters the vendor's address for their organisation (a self-hosted server, a
   * regional site): the form's field. Null when the integration's hosts are fixed.
   */
  baseUrl: integrationBaseUrlFieldSchema.nullable(),
  /**
   * Set when the vendor sends updates to the app (`webhooks`): how they are routed, and whether the
   * app asks the vendor for them itself (`subscribes`) or a person pastes an address into the vendor.
   * Null when the integration receives none.
   */
  webhooks: z
    .object({ mode: integrationWebhookModeSchema, subscribes: z.boolean() })
    .nullable()
    .default(null),
  /**
   * A declared MCP integration's tools the model calls with no approval (`approval: 'never'`, a
   * choice made in code), and where. Absent for any other integration.
   */
  usedWithoutAsking: z
    .array(z.object({ tool: z.string(), surfaces: z.array(z.string()) }))
    .optional(),
  /**
   * A declared MCP integration that finds its own sign-in (`oauth2Auth({ discover: true })`): the app
   * is known to the server by its own client metadata document, so an organisation's own app has
   * no part in it. Absent for any other integration.
   */
  discoversSignIn: z.literal(true).optional(),
  /** An admin may say which accounts connect, by domain (`policy.allowedDomains`). */
  limitsAccounts: z.literal(true).optional(),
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
  /**
   * The vendor's address for this organisation, the URL as entered (`integrationBaseUrlSchema`),
   * when the integration asks for one; null until an admin enters it. Someone who may not manage
   * the integration sees its origin only: a path or query may hold a token.
   */
  baseUrl: z.string().nullable(),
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
  /** The remote MCP server this connection is to (`integrationId` is then `mcp`); null for every other. */
  mcpServerId: z.string().uuid().nullable().default(null),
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
  /**
   * On the overview: the products that are on and this account gave no permission for, by title. The
   * rest works; reconnecting asks for them.
   */
  needsPermission: z.array(z.string()).optional(),
  /** The vendor's environment it was made in (`sandbox`), and stays in; null for a vendor with one. */
  environment: z.string().nullable().default(null),
  /** On the overview: the organisation does not allow this account (`policy.allowedDomains`). */
  accountNotAllowed: z.literal(true).optional(),
})
export type IntegrationConnection = z.infer<typeof integrationConnectionSchema>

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
    /** Only for an integration that asks for one (its descriptor's `baseUrl`); `null` clears it. */
    baseUrl: integrationBaseUrlSchema.nullable(),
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

/*
 * ── Remote MCP servers (the `mcp` integration kind) ─────────────────────────────────────────────
 *
 * An admin adds a remote MCP server: its URL, how it signs in, and how each of its tools may be used.
 * Its connections are ordinary connections of the reserved integration `mcp` (one per owner per
 * server: the connection's slot is the server's id), so they get the vault, refresh, health and
 * revocation of every other integration.
 *
 * - **The organisation decides first** (`integrationMcpPolicySchema`): `off` (the default) adds and
 *   offers none, `trusted_only` ("every tool asks first") offers every tool that is not off but asks
 *   a person before each call, `any` offers each tool as its own choice says.
 * - **Each tool has one choice** (`IntegrationMcpToolApproval`): `allow` runs without asking, `ask`
 *   asks a person before each call, `off` is never offered. A new tool starts on: `allow` when the
 *   server marks it read-only, else `ask` (`mcpDefaultApproval`). Off is an admin's choice.
 * - Never through the app's own `/mcp`, whatever the choice.
 * - A change to a tool's choice writes the audit row `integration.mcp_exposure_changed`
 *   (`integrationMcpExposureChangedSchema`).
 */

/** The reserved integration id the remote MCP servers' connections belong to. No unit may declare it. */
export const MCP_INTEGRATION_ID = 'mcp'

/**
 * The organisation's one switch over every remote MCP server, as an admin chooses it:
 * - `off` — none is added or offered;
 * - `trusted_only` — on, and **every tool asks first**: a tool set to `allow` still runs, after a
 *   person approves it (`mcpEffectiveApproval`). The value keeps its 1.13 name, which is released;
 * - `any` — on: each tool runs as its own choice says.
 */
export const INTEGRATION_MCP_SERVER_POLICIES = ['off', 'trusted_only', 'any'] as const
export const integrationMcpServerPolicySchema = z.enum(INTEGRATION_MCP_SERVER_POLICIES)
export type IntegrationMcpServerPolicy = z.infer<typeof integrationMcpServerPolicySchema>

/** How long a server's list of tools may be kept, in minutes: 15 minutes, 1, 6 or 24 hours. */
export const MCP_TOOLS_CACHE_MINUTES = [15, 60, 360, 1440] as const
export const DEFAULT_MCP_TOOLS_CACHE_MINUTES = 60
export const mcpToolsCacheMinutesSchema = z.literal(MCP_TOOLS_CACHE_MINUTES)
export type McpToolsCacheMinutes = z.infer<typeof mcpToolsCacheMinutesSchema>

/**
 * The organisation's policy, one per organisation. With no row it is `off`: an organisation that
 * never chose reaches no remote server.
 */
export const integrationMcpPolicySchema = z.object({
  mcpServers: integrationMcpServerPolicySchema,
  /** How long each server's list of tools is kept before it is asked for again. */
  toolsCacheMinutes: mcpToolsCacheMinutesSchema,
  /** Null until an admin first sets it. */
  updatedAt: z.coerce.date().nullable(),
  updatedByUserId: z.string().uuid().nullable(),
})
export type IntegrationMcpPolicy = z.infer<typeof integrationMcpPolicySchema>

/** `PUT /api/integrations/mcp/policy`: what is left out stays as it is. */
export const updateIntegrationMcpPolicyRequestSchema = z
  .object({
    mcpServers: integrationMcpServerPolicySchema.optional(),
    toolsCacheMinutes: mcpToolsCacheMinutesSchema.optional(),
  })
  .strict()
  .refine(request => Object.values(request).some(value => value !== undefined), {
    message: 'Nothing to change',
  })
export type UpdateIntegrationMcpPolicyRequest = z.infer<
  typeof updateIntegrationMcpPolicyRequestSchema
>

/**
 * A server's slug: it names its tools `<slug>_<tool>`, unique in the organisation. Lower case,
 * digits and single `-` inside, at most 24 characters. No `_`, so the first `_` of a tool's name
 * always ends the slug.
 */
export const MCP_SERVER_SLUG_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
export const integrationMcpServerSlugSchema = z
  .string()
  .max(24)
  .regex(
    MCP_SERVER_SLUG_PATTERN,
    'lower case letters, digits and single dashes, starting with a letter'
  )
  .refine(slug => slug !== MCP_INTEGRATION_ID, `"${MCP_INTEGRATION_ID}" is reserved`)

/**
 * A remote MCP server's URL: `publicHttpsUrlProblem`'s rule, with no query and no fragment (a
 * key in a URL would be shown back to every admin). Normalised to origin and path, the path's
 * trailing `/` dropped: `https://mcp.acme.com/mcp/`  is `https://mcp.acme.com/mcp`.
 */
export const integrationMcpServerUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .transform((value, ctx) => {
    const url = parsePublicHttpsUrl(value, ctx)
    if (!url) return z.NEVER
    if (url.search || url.hash || value.includes('?') || value.includes('#')) {
      ctx.addIssue({ code: 'custom', message: 'The address must not carry a query or a fragment' })
      return z.NEVER
    }
    return url.origin + url.pathname.replace(/\/+$/, '')
  })

/**
 * Headers an API key may not be sent in: the transport's own, and the MCP protocol's. Lower case.
 */
const RESERVED_MCP_KEY_HEADERS = new Set([
  'host',
  'cookie',
  'connection',
  'content-length',
  'content-type',
  'transfer-encoding',
  'accept',
  'mcp-session-id',
  'mcp-protocol-version',
  'last-event-id',
])

/**
 * How the app signs in to a server. The key itself is never here: it is write-only, sent once in
 * `addIntegrationMcpServerRequestSchema` and kept in the vault.
 *
 * - `none` — a public server;
 * - `api_key` — a key sent as `Authorization: Bearer <key>` (`bearer`) or in a header of the
 *   server's choosing (`header`, `headerName`);
 * - `oauth2` — OAuth 2.1 with PKCE, the app's client metadata document (and dynamic registration
 *   only where the server requires it).
 */
export const integrationMcpAuthSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z
    .object({
      kind: z.literal('api_key'),
      place: z.enum(['bearer', 'header']),
      /** The header's name, for `header`. */
      headerName: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/, 'not a header name')
        .refine(name => !RESERVED_MCP_KEY_HEADERS.has(name.toLowerCase()), 'a reserved header')
        .optional(),
    })
    .strict()
    .refine(auth => (auth.place === 'header') === (auth.headerName !== undefined), {
      message: 'a header key needs headerName, and a bearer key takes none',
      path: ['headerName'],
    }),
  z.object({ kind: z.literal('oauth2') }).strict(),
])
export type IntegrationMcpAuth = z.infer<typeof integrationMcpAuthSchema>

/**
 * One tool as the server listed it (`tools/list`), cached. Everything in it is the server's word,
 * shown to an admin and never trusted: `inputSchema` is opaque JSON, passed on and never read.
 */
export const integrationMcpToolSchema = z.object({
  /** MCP allows 128 characters and `.`; a name the chat models refuse is never offered. */
  name: z.string().min(1).max(128),
  title: z.string().max(500).nullable(),
  /** Whole, however long: what the model is sent of it is the client's to cut (`mcp-instructions.ts`). */
  description: z.string().nullable(),
  inputSchema: z.record(z.string(), z.unknown()),
  /** The server's `annotations.readOnlyHint`; null when it gave none. */
  readOnlyHint: z.boolean().nullable(),
})
export type IntegrationMcpTool = z.infer<typeof integrationMcpToolSchema>

/** The cached tool list: what `tools/list` answered, and when. */
export const integrationMcpToolCacheSchema = z.object({
  tools: z.array(integrationMcpToolSchema).max(1000),
  fetchedAt: z.coerce.date(),
})
export type IntegrationMcpToolCache = z.infer<typeof integrationMcpToolCacheSchema>

/**
 * Whether a tool reads or writes: the admin's override, else the server's `readOnlyHint`, and
 * **unknown is a write** (needs approval in runs). A server's hint can loosen nothing the admin set.
 */
export function mcpToolSideEffects(
  tool: Pick<IntegrationMcpTool, 'readOnlyHint'>,
  override: IntegrationMcpSideEffects | null
): IntegrationMcpSideEffects {
  return override ?? (tool.readOnlyHint === true ? 'read' : 'write')
}

/**
 * The choice a tool starts with, before an admin decides: `allow` when it only reads (the admin's
 * override, else the server's `readOnlyHint`), else `ask`. Never `off`: that is an admin's choice.
 */
export function mcpDefaultApproval(
  tool: Pick<IntegrationMcpTool, 'readOnlyHint'>,
  override: IntegrationMcpSideEffects | null
): IntegrationMcpToolApproval {
  return mcpToolSideEffects(tool, override) === 'read' ? 'allow' : 'ask'
}

/** How strict each choice is: Always allow the loosest, then Needs approval, then Off. */
const APPROVAL_STRICTNESS: Record<IntegrationMcpToolApproval, number> = { allow: 0, ask: 1, off: 2 }

/** The stricter of two choices. */
export function mcpStricter(
  a: IntegrationMcpToolApproval,
  b: IntegrationMcpToolApproval
): IntegrationMcpToolApproval {
  return APPROVAL_STRICTNESS[b] > APPROVAL_STRICTNESS[a] ? b : a
}

/**
 * May a person choose `own` where the admin chose `admin`? What the admin turned off stays off. Always
 * allow and Needs approval are where a tool starts, and a person sets either way for their own account.
 * The one rule the service refuses by and the screen offers by.
 */
export function mcpPersonalChoiceAllowed(
  admin: IntegrationMcpToolApproval,
  own: IntegrationMcpToolApproval
): boolean {
  return admin !== 'off' || own === 'off'
}

/**
 * How a tool is offered now. `off`, the organisation's or the admin's for this tool, stands over
 * everything. Else a call made with a person's OWN connection goes by that person's choice (`own`, null
 * when they made none or the connection is the organisation's), and any other by the admin's; and
 * `trusted_only` (every tool asks first) turns `allow` into `ask`, whoever chose it. The one rule: the
 * services and the screens ask it.
 */
export function mcpEffectiveApproval(
  policy: IntegrationMcpServerPolicy,
  approval: IntegrationMcpToolApproval,
  own: IntegrationMcpToolApproval | null = null
): IntegrationMcpToolApproval {
  if (policy === 'off' || approval === 'off') return 'off'
  const chosen = own ?? approval
  return policy === 'trusted_only' && chosen === 'allow' ? 'ask' : chosen
}

/**
 * A logo, as the app keeps and serves it: a `data:` URL of one of these types, at most
 * `MCP_LOGO_MAX_BYTES` decoded. Fetched by the server, never by the browser, so a screen that
 * shows one loads nothing from the vendor. An SVG is kept only when it holds nothing that could
 * load or run (`client/mcp-logo.ts` in kit-integrations), and is shown only through `<img>`.
 */
export const MCP_LOGO_TYPES = [
  'image/png',
  'image/x-icon',
  'image/webp',
  'image/jpeg',
  'image/svg+xml',
] as const
export const MCP_LOGO_MAX_BYTES = 64 * 1024
export const mcpLogoSchema = z
  .string()
  .max(Math.ceil((MCP_LOGO_MAX_BYTES * 4) / 3) + 64)
  .regex(/^data:image\/(png|x-icon|webp|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+=*$/, 'not a logo')

/** One server. Never a credential: only whether the organisation's key or sign-in is held. */
export const integrationMcpServerSchema = z.object({
  id: z.string().uuid(),
  slug: integrationMcpServerSlugSchema,
  /** A name an admin chose ("Acme tracker"). */
  title: z.string(),
  url: z.string(),
  auth: integrationMcpAuthSchema,
  /** Whose connection its tools run on: the organisation's, each person's own, or either. */
  ownership: integrationOwnershipSchema,
  /** Agents may use the organisation's connection for a person with none of their own (`both` only). */
  shareOrganisationAccount: z.boolean().optional(),
  /** The service's logo (`mcpLogoSchema`), kept by the app; null when it has none. */
  logo: mcpLogoSchema.nullable(),
  /** When the tool list was last fetched; null before the first. */
  toolsFetchedAt: z.coerce.date().nullable(),
  toolCount: z.number().int().nonnegative(),
  /** The tools it lists that are not `off`. */
  exposedToolCount: z.number().int().nonnegative(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  createdByUserId: z.string().uuid().nullable(),
  updatedByUserId: z.string().uuid().nullable(),
})
export type IntegrationMcpServer = z.infer<typeof integrationMcpServerSchema>

/** `GET /api/integrations/mcp/servers`: only the servers the reader may use, or all for an admin. */
export const integrationMcpServerListResponseSchema = z.object({
  items: z.array(integrationMcpServerSchema),
})
export type IntegrationMcpServerListResponse = z.infer<
  typeof integrationMcpServerListResponseSchema
>

/**
 * `POST /api/integrations/mcp/servers`, refused while the policy is `off`. `apiKey` is the
 * organisation's key, write-only, for `api_key` auth with organisation ownership.
 */
export const addIntegrationMcpServerRequestSchema = z
  .object({
    slug: integrationMcpServerSlugSchema,
    title: z.string().trim().min(1).max(120),
    url: integrationMcpServerUrlSchema,
    auth: integrationMcpAuthSchema,
    ownership: integrationOwnershipSchema.default('org'),
    /** Only for a server that takes either kind of account (`both`). */
    shareOrganisationAccount: z.boolean().optional(),
    apiKey: z.string().min(1).max(4000).optional(),
  })
  .strict()
  .refine(body => body.apiKey === undefined || body.auth.kind === 'api_key', {
    message: 'an API key is only for api_key sign-in',
    path: ['apiKey'],
  })
  .refine(body => !body.shareOrganisationAccount || body.ownership === 'both', {
    message: 'only a server that takes either kind of account shares the organisation’s',
    path: ['shareOrganisationAccount'],
  })
export type AddIntegrationMcpServerRequest = z.infer<typeof addIntegrationMcpServerRequestSchema>

/**
 * `PATCH /api/integrations/mcp/servers/:id`: change its name, address, how it signs in or whether agents
 * may use the organisation's account for a person with none (a 400 unless it takes either kind), checked
 * as the add is. The slug stays (its tools keep their names). A new address or a new kind of sign-in
 * is another server as far as credentials go: every connection to it is deleted, with its
 * credentials, its tools and every choice about them. The name or the sharing alone keeps everything.
 */
export const updateIntegrationMcpServerRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    url: integrationMcpServerUrlSchema.optional(),
    auth: integrationMcpAuthSchema.optional(),
    shareOrganisationAccount: z.boolean().optional(),
  })
  .strict()
  .refine(body => Object.values(body).some(value => value !== undefined), {
    message: 'nothing to change',
  })
export type UpdateIntegrationMcpServerRequest = z.infer<
  typeof updateIntegrationMcpServerRequestSchema
>

/**
 * Why a listed tool can never be offered, whatever the admin decides:
 * - `name_clash` — its name, made fit for the model APIs (`<slug>_<tool>`, only A–Z a–z 0–9 _ -,
 *   at most 64), is another of the server's tools' too, so neither is offered (never renamed);
 * - `schema_too_large`, `schema_too_deep` — its input schema is over the size or nesting cap;
 * - `schema_not_object` — its input is not a JSON object, which the model APIs require;
 * - `schema_unsupported` — its input schema uses something the tool loop cannot check (a
 *   reference outside the schema, a conditional, a type it does not know).
 */
export const INTEGRATION_MCP_TOOL_PROBLEMS = [
  'name_clash',
  'schema_too_large',
  'schema_too_deep',
  'schema_not_object',
  'schema_unsupported',
] as const
export const integrationMcpToolProblemSchema = z.enum(INTEGRATION_MCP_TOOL_PROBLEMS)
export type IntegrationMcpToolProblem = z.infer<typeof integrationMcpToolProblemSchema>

/** One tool with the admin's decision on it, as the tools picker shows it. */
export const integrationMcpServerToolSchema = integrationMcpToolSchema.extend({
  /** The tool's own choice; a tool nobody decided on shows `mcpDefaultApproval`. */
  approval: integrationMcpToolApprovalSchema,
  /** The admin's override; null when the server's hint decides. */
  sideEffects: integrationMcpSideEffectsSchema.nullable(),
  /** What it counts as now (`mcpToolSideEffects`). */
  effectiveSideEffects: integrationMcpSideEffectsSchema,
  /** The name agents call it by (`<slug>_<tool>`); null when `problem` refuses it. */
  agentName: z.string().nullable(),
  /** Why it can never be offered; null when it can. */
  problem: integrationMcpToolProblemSchema.nullable(),
})
export type IntegrationMcpServerTool = z.infer<typeof integrationMcpServerToolSchema>

/** An integration's tools and the organisation's choice for each, as its card lists them. */
export const integrationDeclaredToolsSchema = z.object({
  /**
   * The organisation's setting for AI tool connections, laid over every tool's own choice. Always
   * `any` with `appTools`, which it does not govern.
   */
  policy: integrationMcpServerPolicySchema,
  /**
   * They are the app's own code and no MCP server's: what each does is known, so whether it changes
   * things is not the admin's to correct (`sideEffects` is a 400), and one that asks is not offered to
   * other apps over the app's MCP server.
   */
  appTools: z.literal(true).optional(),
  /** When the server last listed them; null before the first connection, and with `appTools`. */
  fetchedAt: z.coerce.date().nullable(),
  tools: z.array(
    integrationMcpServerToolSchema.omit({ inputSchema: true }).extend({
      /** Its `allow` is where the code starts it, for chat: an agent run asks first until an admin chooses. */
      asksInRuns: z.literal(true).optional(),
      /** Its `ask` is where the code starts it, and asks before some uses only until somebody chooses. */
      asksSometimes: z.literal(true).optional(),
      /** What its author wants read before anybody chooses Always allow for it: plain text. */
      warning: z.string().optional(),
      /** The reader's own choice for the account they connected; null for none. Absent without one. */
      mine: integrationMcpToolApprovalSchema.nullable().optional(),
    })
  ),
  /** Tools the code names that the server no longer lists. */
  missing: z.array(z.string()),
})
export type IntegrationDeclaredTools = z.infer<typeof integrationDeclaredToolsSchema>

/** One product of an integration that has several, as every reader sees it. */
export const integrationProductStateSchema = z.object({
  key: z.string(),
  title: z.string(),
  /** What it may do, as plain sentences. */
  permissions: z.array(z.string()),
  on: z.boolean(),
  /** When its server last listed its tools; null before the first connection, and for one with no server. */
  fetchedAt: z.coerce.date().nullable(),
})
export type IntegrationProductState = z.infer<typeof integrationProductStateSchema>

/** One card of `GET /api/integrations`: the integration, its installation, and what the reader may see. */
export const integrationOverviewItemSchema = z.object({
  integration: integrationDescriptorSchema,
  /** Null until an admin first turns it on or connects it. */
  installation: integrationInstallationSchema.nullable(),
  /** The organisation's connections (state only for a reader who cannot manage them). */
  organisationConnections: z.array(integrationConnectionSchema),
  /** The reader's own connections. */
  myConnections: z.array(integrationConnectionSchema),
  /**
   * Its tools and how each may be used, for a reader who may change that or has connected their own
   * account. Absent for any other, and for an integration with none.
   */
  declaredTools: integrationDeclaredToolsSchema.optional(),
  /**
   * The products of an integration that has several, each on or off (`policy.servers`). Its tools in
   * `declaredTools` are then named `<product>.<tool>`.
   */
  products: z.array(integrationProductStateSchema).optional(),
  /** The integration's settings, for a reader who may change them. Absent when it declares no form. */
  settingsForm: integrationSettingsFormSchema.optional(),
  /** The label of a setting an admin must choose before it can be connected. */
  needsSetting: z.string().optional(),
})
export type IntegrationOverviewItem = z.infer<typeof integrationOverviewItemSchema>

export const integrationOverviewResponseSchema = z.object({
  items: z.array(integrationOverviewItemSchema),
})
export type IntegrationOverviewResponse = z.infer<typeof integrationOverviewResponseSchema>

/**
 * `GET|PUT /api/integrations/mcp/servers/:id/tools`, `POST …/tools/refresh`. `missing` names the
 * tools an admin decided on that the server no longer lists: kept, and offered again only if it
 * lists them again.
 */
export const integrationMcpServerToolsResponseSchema = z.object({
  server: integrationMcpServerSchema,
  fetchedAt: z.coerce.date().nullable(),
  tools: z.array(integrationMcpServerToolSchema),
  missing: z.array(z.string()),
})
export type IntegrationMcpServerToolsResponse = z.infer<
  typeof integrationMcpServerToolsResponseSchema
>

/**
 * `PUT /api/integrations/mcp/servers/:id/tools`: the tools named change; the rest stay as they are.
 * A field left out of an entry keeps its value, so a group is set in one request. Setting a write
 * to `allow` is the admin's call: the screen confirms it first, the service records it.
 */
export const updateIntegrationMcpToolsRequestSchema = z
  .object({
    tools: z
      .array(
        z
          .object({
            name: z.string().min(1).max(128),
            approval: integrationMcpToolApprovalSchema.optional(),
            /** `null` hands the decision back to the server's hint. */
            sideEffects: integrationMcpSideEffectsSchema.nullable().optional(),
          })
          .strict()
          .refine(t => t.approval !== undefined || t.sideEffects !== undefined, {
            message: 'say what changes: approval, sideEffects or both',
          })
      )
      .min(1)
      .max(1000)
      .refine(tools => new Set(tools.map(t => t.name)).size === tools.length, 'a tool named twice'),
  })
  .strict()
export type UpdateIntegrationMcpToolsRequest = z.infer<
  typeof updateIntegrationMcpToolsRequestSchema
>

/**
 * What a person may choose for one tool of their own connection: any of the three, unless the admin
 * turned it off (`mcpPersonalChoiceAllowed`).
 */
export const integrationMcpPersonalApprovalSchema = z.enum(['allow', 'ask', 'off'])
export type IntegrationMcpPersonalApproval = z.infer<typeof integrationMcpPersonalApprovalSchema>

/**
 * `GET|PUT|DELETE /api/integrations/mcp/connections/:id/tools`: a person's own AI tool connection,
 * its tools as the organisation chose them (`approval`, the floor), the person's own
 * choice (`mine`, null when they made none) and what applies to a call made with it (`effective`:
 * the strictest of the organisation's setting, the admin's choice and `mine`).
 */
export const integrationMcpMyToolSchema = integrationMcpServerToolSchema.extend({
  mine: integrationMcpPersonalApprovalSchema.nullable(),
  effective: integrationMcpToolApprovalSchema,
})
export type IntegrationMcpMyTool = z.infer<typeof integrationMcpMyToolSchema>

export const integrationMcpMyToolsResponseSchema = integrationMcpServerToolsResponseSchema
  .omit({ tools: true, missing: true })
  .extend({
    connectionId: z.string().uuid(),
    /** The organisation's setting, which still limits every tool. */
    policy: integrationMcpServerPolicySchema,
    tools: z.array(integrationMcpMyToolSchema),
  })
export type IntegrationMcpMyToolsResponse = z.infer<typeof integrationMcpMyToolsResponseSchema>

/**
 * `PUT /api/integrations/mcp/connections/:id/tools`: set each named tool, or
 * `null` to go back to the organisation's choice. One the admin turned off cannot be turned on: a 400.
 */
export const updateIntegrationMcpMyToolsRequestSchema = z
  .object({
    tools: z
      .array(
        z
          .object({
            name: z.string().min(1).max(128),
            approval: integrationMcpPersonalApprovalSchema.nullable(),
          })
          .strict()
      )
      .min(1)
      .max(1000)
      .refine(tools => new Set(tools.map(t => t.name)).size === tools.length, 'a tool named twice'),
  })
  .strict()
export type UpdateIntegrationMcpMyToolsRequest = z.infer<
  typeof updateIntegrationMcpMyToolsRequestSchema
>

/**
 * `POST /api/integrations/mcp/servers/:id/connections`: connect the organisation (an admin) or the
 * caller to a server. `api_key` takes `apiKey` (write-only) and connects at once; `oauth2` answers
 * the server's sign-in URL; `none` connects at once. `connectionId` reconnects that connection.
 */
export const startIntegrationMcpConnectionRequestSchema = z
  .object({
    owner: integrationOwnerTypeSchema,
    apiKey: z.string().min(1).max(4000).optional(),
    connectionId: z.string().uuid().optional(),
    /** A same-origin path to come back to after a sign-in; checked with `isSameOriginPath`. */
    returnTo: z.string().max(500).optional(),
  })
  .strict()
export type StartIntegrationMcpConnectionRequest = z.infer<
  typeof startIntegrationMcpConnectionRequestSchema
>

/** A tool's decision, before or after a change. */
const mcpToolDecisionSchema = z.object({
  approval: integrationMcpToolApprovalSchema,
  sideEffects: integrationMcpSideEffectsSchema.nullable(),
})

/**
 * The data of `integration.mcp_exposure_changed`: which server, whether it was added, removed or edited,
 * and each tool whose decision an admin changed, before and after. `null` before: it had no
 * decision (its default stood); `null` after: the server was removed. Names and decisions only,
 * never a tool's schema or a result.
 */
export const integrationMcpExposureChangedSchema = z.object({
  serverId: z.string().uuid(),
  slug: integrationMcpServerSlugSchema,
  /**
   * `added`, `removed` or `edited` (its name, address, sign-in or sharing) for the server itself; null for
   * a change to its tools. An edit that moved its address or sign-in names every tool's decision
   * before, and none after.
   */
  server: z.enum(['added', 'removed', 'edited']).nullable(),
  /** For `edited`: which of its fields changed. */
  fields: z.array(z.enum(['title', 'url', 'auth', 'sharing'])).optional(),
  tools: z.array(
    z.object({
      name: z.string().min(1).max(128),
      before: mcpToolDecisionSchema.nullable(),
      after: mcpToolDecisionSchema.nullable(),
    })
  ),
})
export type IntegrationMcpExposureChanged = z.infer<typeof integrationMcpExposureChangedSchema>

/**
 * The chat card an integration tool answers when the person has no connection of their own to use
 * (`not_connected`): `<declaring unit id>.connect-integration`, valued `{ integrationId }`. The
 * kit's chat renders it for every unit (`kit-ui`), so a unit registers nothing. A remote MCP
 * server's tool answers it as `kit:integrations.connect-integration`, valued
 * `{ integrationId: 'mcp', mcpServerId }`: the card then connects the person to that server.
 */
export const INTEGRATION_CONNECT_CARD = 'connect-integration'
export const integrationConnectCardValueSchema = z.object({
  integrationId: integrationIdSchema,
  mcpServerId: z.string().uuid().optional(),
})
export type IntegrationConnectCardValue = z.infer<typeof integrationConnectCardValueSchema>

/*
 * ── Inbound webhooks ────────────────────────────────────────────────────────────────────────────
 *
 * A vendor tells the app something happened by calling it. Two ways to route a delivery
 * (`defineIntegration({ webhooks: { mode } })`):
 *
 * - `endpoint` — one URL per connection, `/api/hooks/integrations/e/<endpoint id>`. The id is a
 *   random uuid and names one organisation and one connection; each endpoint has its own
 *   secret, sealed, and a second one while a rotation overlaps.
 * - `app` — one URL per integration, `/api/hooks/integrations/a/<integration id>`, signed with the
 *   operator's app secret. The integration names the vendor's account in the delivery, and the
 *   installation bound to that account (`external_tenant_id`) names the organisation.
 *
 * Every delivery is a row of the inbox, deduplicated on the vendor's delivery id, which becomes
 * events, which start runs: one thread an admin follows from the delivery to what it led to.
 * **No response carries a stored secret**: an endpoint shows its public URL, and a rotation shows
 * the new secret once, in its own answer, and never again.
 */

/**
 * Where one delivery is in its life:
 *
 * - `received` — verified and stored; the job has not finished with it
 * - `processed` — its events were emitted (none is also processed)
 * - `failed` — the job gave up; `failureReason` says why, in plain words, and Replay runs it again
 */
export const INTEGRATION_INBOX_STATUSES = ['received', 'processed', 'failed'] as const
export const integrationInboxStatusSchema = z.enum(INTEGRATION_INBOX_STATUSES)
export type IntegrationInboxStatus = z.infer<typeof integrationInboxStatusSchema>

/** The path an endpoint-mode delivery is sent to, after the app's origin. */
export const integrationWebhookEndpointPath = (endpointId: string) =>
  `/api/hooks/integrations/e/${endpointId}`

/** The path an app-mode delivery is sent to, after the app's origin. */
export const integrationWebhookAppPath = (integrationId: string) =>
  `/api/hooks/integrations/a/${integrationId}`

/**
 * An endpoint's id: a random v4 uuid. It is the URL, so it is what names the organisation and the
 * connection a delivery is for; the signature is still checked against the endpoint's own secret.
 */
export const integrationWebhookEndpointIdSchema = z.string().uuid()

/** One endpoint. Its public URL, never a secret: only whether a rotation's overlap is running. */
export const integrationWebhookEndpointSchema = z.object({
  id: integrationWebhookEndpointIdSchema,
  integrationId: integrationIdSchema,
  connectionId: z.string().uuid(),
  /** What to give the vendor: the app's origin and the endpoint's path. */
  url: z.string().url(),
  /** The vendor's id for its subscription to this URL, for a vendor whose subscriptions expire. */
  subscriptionId: z.string().nullable(),
  /** When the vendor stops sending unless the subscription is renewed. */
  subscriptionExpiresAt: z.coerce.date().nullable(),
  /** Until then the secret before the last rotation still verifies; null when no overlap runs. */
  previousSecretValidUntil: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  /** When the secret was last rotated; null when it never was. */
  rotatedAt: z.coerce.date().nullable(),
})
export type IntegrationWebhookEndpoint = z.infer<typeof integrationWebhookEndpointSchema>

/** `GET /api/integrations/webhooks/endpoints`: one integration's, or one connection's. */
export const integrationWebhookEndpointListQuerySchema = z
  .object({
    integrationId: integrationIdSchema.optional(),
    connectionId: z.string().uuid().optional(),
  })
  .strict()
  .refine(q => q.integrationId !== undefined || q.connectionId !== undefined, {
    message: 'name an integration or a connection',
  })
export type IntegrationWebhookEndpointListQuery = z.infer<
  typeof integrationWebhookEndpointListQuerySchema
>

export const integrationWebhookEndpointListResponseSchema = z.object({
  items: z.array(integrationWebhookEndpointSchema),
})
export type IntegrationWebhookEndpointListResponse = z.infer<
  typeof integrationWebhookEndpointListResponseSchema
>

/** The longest a rotated-out secret may keep verifying: a week, in minutes. */
export const INTEGRATION_WEBHOOK_MAX_OVERLAP_MINUTES = 7 * 24 * 60

/**
 * `POST /api/integrations/webhooks/endpoints/:id/rotate`. The secret before it keeps verifying for
 * `overlapMinutes` (default a day), time to give the vendor the new one; 0 ends it at once.
 */
export const rotateIntegrationWebhookSecretRequestSchema = z
  .object({
    overlapMinutes: z
      .number()
      .int()
      .min(0)
      .max(INTEGRATION_WEBHOOK_MAX_OVERLAP_MINUTES)
      .default(24 * 60),
  })
  .strict()
export type RotateIntegrationWebhookSecretRequest = z.infer<
  typeof rotateIntegrationWebhookSecretRequestSchema
>

/**
 * The rotation's answer. `secret` is the one time a new secret is shown, for an integration whose
 * vendor has a person paste it into its console: give it to the vendor now. No other response carries
 * it, and it cannot be read back. `null` when the integration subscribes through an API
 * (`webhooks.subscribe`): the vendor was given the secret by the app and nobody needs to see it.
 */
export const rotateIntegrationWebhookSecretResponseSchema = z.object({
  endpoint: integrationWebhookEndpointSchema,
  secret: z.string().min(1).nullable(),
})
export type RotateIntegrationWebhookSecretResponse = z.infer<
  typeof rotateIntegrationWebhookSecretResponseSchema
>

/** One delivery as the admin's list shows it. Never the vendor's payload. */
export const integrationInboxItemSchema = z.object({
  id: z.string().uuid(),
  integrationId: integrationIdSchema,
  /** The connection it is for; null for an app-mode delivery the job has not matched to one. */
  connectionId: z.string().uuid().nullable(),
  /** The endpoint it came to; null for an app-mode delivery. */
  endpointId: integrationWebhookEndpointIdSchema.nullable(),
  /** The vendor's id for the delivery, the same on every retry. */
  deliveryId: z.string(),
  status: integrationInboxStatusSchema,
  /** What went wrong and what to do, in plain words, when it failed. */
  failureReason: z.string().nullable(),
  /** How many events it became. */
  eventCount: z.number().int().nonnegative(),
  receivedAt: z.coerce.date(),
  processedAt: z.coerce.date().nullable(),
})
export type IntegrationInboxItem = z.infer<typeof integrationInboxItemSchema>

/** One delivery's thread: the events it became and the runs those started. */
export const integrationInboxDetailSchema = integrationInboxItemSchema.extend({
  eventIds: z.array(z.string().uuid()),
  /** Runs whose trigger event is one of `eventIds`. */
  runIds: z.array(z.string().uuid()),
})
export type IntegrationInboxDetail = z.infer<typeof integrationInboxDetailSchema>

/** `GET /api/integrations/webhooks/deliveries`: one integration's or one connection's, newest first. */
export const integrationInboxListQuerySchema = z
  .object({
    integrationId: integrationIdSchema.optional(),
    connectionId: z.string().uuid().optional(),
    status: integrationInboxStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict()
  .refine(q => q.integrationId !== undefined || q.connectionId !== undefined, {
    message: 'name an integration or a connection',
  })
export type IntegrationInboxListQuery = z.infer<typeof integrationInboxListQuerySchema>

/**
 * The data of `integration.webhook_replayed`: which delivery an admin ran again, and where it was
 * before. Ids and a status only, never the payload.
 */
export const integrationWebhookReplayedSchema = z.object({
  inboxId: z.string().uuid(),
  integrationId: integrationIdSchema,
  connectionId: z.string().uuid().nullable(),
  endpointId: integrationWebhookEndpointIdSchema.nullable(),
  deliveryId: z.string(),
  previousStatus: integrationInboxStatusSchema,
})
export type IntegrationWebhookReplayed = z.infer<typeof integrationWebhookReplayedSchema>

/**
 * The data of `integration.webhook_secret_rotated`: which endpoint, and until when the secret
 * before keeps verifying. Never a secret.
 */
export const integrationWebhookSecretRotatedSchema = z.object({
  endpointId: integrationWebhookEndpointIdSchema,
  integrationId: integrationIdSchema,
  connectionId: z.string().uuid(),
  previousSecretValidUntil: z.coerce.date().nullable(),
})
export type IntegrationWebhookSecretRotated = z.infer<typeof integrationWebhookSecretRotatedSchema>

/*
 * ── The thread from a delivery to a run ─────────────────────────────────────────────────────────
 *
 * An event a delivery becomes is `<integration id>.<name>`, declared by the integration's `events`.
 * Every one carries where it came from, beside the fields its own contract declares, so a run
 * started by it leads back to the delivery (`agent_runs.trigger_event_id` → the event → `inboxId`).
 */

/** What every event an integration's delivery becomes carries, added by the kit. */
export const integrationEventOriginSchema = z.object({
  inboxId: z.string().uuid(),
  /** The connection the delivery is for; null when an app-mode delivery has none to name. */
  connectionId: z.string().uuid().nullable(),
  integrationId: integrationIdSchema,
})
export type IntegrationEventOrigin = z.infer<typeof integrationEventOriginSchema>

/** The name an integration's declared event is emitted and subscribed to under. */
export const integrationEventName = (integrationId: string, name: string) =>
  `${integrationId}.${name}`

/**
 * The contract the event registry holds for an integration's declared event: the integration's own
 * `declared` contract over everything but the origin keys, which the kit adds and `declared` need
 * not (and a `.strict()` one must not) name. Its issues carry paths and messages, never values.
 */
export function integrationEventSchema(declared: z.ZodType): z.ZodType {
  return z.unknown().transform((value, ctx) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      ctx.addIssue({ code: 'custom', message: 'An event payload is an object' })
      return z.NEVER
    }
    const { inboxId, connectionId, integrationId, ...own } = value as Record<string, unknown>
    const origin = integrationEventOriginSchema.safeParse({ inboxId, connectionId, integrationId })
    const parsed = declared.safeParse(own)
    for (const issue of [
      ...(origin.success ? [] : origin.error.issues),
      ...(parsed.success ? [] : parsed.error.issues),
    ]) {
      ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path })
    }
    if (!origin.success || !parsed.success) return z.NEVER
    const fields = parsed.data && typeof parsed.data === 'object' ? parsed.data : {}
    return { ...fields, ...origin.data }
  })
}

/*
 * ── Outbound webhooks ───────────────────────────────────────────────────────────────────────────
 *
 * The developer declares each outbound webhook in the integration (`outbound` on
 * `defineIntegration`): the event it follows, what to call it in plain words and the handler that
 * shapes what is sent. **An admin has no way to add one or to name a URL.** They may only turn each
 * declared webhook on or off for the installation, see its deliveries and run one again.
 *
 * - A webhook is **off until an admin turns it on**: it sends data out of the app, so nothing leaves
 *   before someone chose that. (An MCP tool is the other way round: it only reads for an agent.)
 * - A webhook that fails `INTEGRATION_OUTBOUND_MAX_FAILURES` times in a row is turned off with a
 *   reason, and the admins are told. Turning it on again clears the count.
 * - Each send is a row of the delivery log: its event, its connection, its status and what the
 *   vendor answered. The log keeps a digest of what was sent, never the payload, and the nightly
 *   prune deletes it after `INTEGRATIONS_RETENTION_DAYS`.
 */

/** Where a webhook is sent: the integration's `hosts`, or the address an admin entered (`baseUrl`). */
export const INTEGRATION_OUTBOUND_TARGETS = ['hosts', 'admin'] as const
export const integrationOutboundTargetSchema = z.enum(INTEGRATION_OUTBOUND_TARGETS)
export type IntegrationOutboundTarget = z.infer<typeof integrationOutboundTargetSchema>

/** Consecutive failures after which a webhook is turned off, with a reason, until an admin turns it on. */
export const INTEGRATION_OUTBOUND_MAX_FAILURES = 10

/** A webhook's key inside its integration: lower case, `_` or `-` inside. */
export const INTEGRATION_OUTBOUND_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/
export const integrationOutboundKeySchema = z.string().regex(INTEGRATION_OUTBOUND_KEY_PATTERN)

/**
 * Where one send is:
 *
 * - `pending` — queued, or waiting for its next try (`nextRetryAt`)
 * - `sent` — the target answered with a success
 * - `failed` — the tries ran out, or the target refused for good; `lastError` says why. Replay sends it again
 */
export const INTEGRATION_OUTBOUND_STATUSES = ['pending', 'sent', 'failed'] as const
export const integrationOutboundStatusSchema = z.enum(INTEGRATION_OUTBOUND_STATUSES)
export type IntegrationOutboundStatus = z.infer<typeof integrationOutboundStatusSchema>

/** One declared outbound webhook with this organisation's switch. */
export const integrationOutboundSchema = z.object({
  integrationId: integrationIdSchema,
  key: integrationOutboundKeySchema,
  /** The developer's words for it, such as "When an order is placed". */
  title: z.string().min(1),
  /** The event it follows. */
  event: z.string().min(1),
  target: integrationOutboundTargetSchema,
  /** Off until an admin turns it on. */
  enabled: z.boolean(),
  consecutiveFailures: z.number().int().nonnegative(),
  /** Why it was turned off by the kit, in plain words; null when it never was or was turned on since. */
  disabledReason: z.string().nullable(),
  disabledAt: z.coerce.date().nullable(),
  /** When the target last accepted a delivery; null when none has. */
  lastSentAt: z.coerce.date().nullable(),
  /** What went wrong with the latest failed delivery, in plain words; null when the last one went through. */
  lastError: z.string().nullable(),
})
export type IntegrationOutbound = z.infer<typeof integrationOutboundSchema>

/** `GET /api/integrations/outbound`: the webhooks one integration declares, or every integration's. */
export const integrationOutboundListQuerySchema = z
  .object({ integrationId: integrationIdSchema.optional() })
  .strict()
export type IntegrationOutboundListQuery = z.infer<typeof integrationOutboundListQuerySchema>

export const integrationOutboundListResponseSchema = z.object({
  items: z.array(integrationOutboundSchema),
})
export type IntegrationOutboundListResponse = z.infer<typeof integrationOutboundListResponseSchema>

/** `PUT /api/integrations/outbound/:integrationId/:key`: the one thing an admin sets. */
export const updateIntegrationOutboundRequestSchema = z.object({ enabled: z.boolean() }).strict()
export type UpdateIntegrationOutboundRequest = z.infer<
  typeof updateIntegrationOutboundRequestSchema
>

/** One send as the admin's log shows it. Never what was sent: a digest only. */
export const integrationOutboundDeliverySchema = z.object({
  id: z.string().uuid(),
  integrationId: integrationIdSchema,
  key: integrationOutboundKeySchema,
  connectionId: z.string().uuid(),
  /** The `plugin_events` row it followed: the thread back to what happened. */
  eventId: z.string().uuid(),
  status: integrationOutboundStatusSchema,
  attempts: z.number().int().nonnegative(),
  /** What the target last answered; null before a try, or when it never answered. */
  lastStatusCode: z.number().int().nullable(),
  /** What went wrong, in plain words. Never the payload or a secret. */
  lastError: z.string().nullable(),
  nextRetryAt: z.coerce.date().nullable(),
  sentAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
})
export type IntegrationOutboundDelivery = z.infer<typeof integrationOutboundDeliverySchema>

/** `GET /api/integrations/outbound/deliveries`: newest first, a page at a time. */
export const integrationOutboundDeliveryListQuerySchema = z
  .object({
    integrationId: integrationIdSchema.optional(),
    key: integrationOutboundKeySchema.optional(),
    connectionId: z.string().uuid().optional(),
    status: integrationOutboundStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict()
export type IntegrationOutboundDeliveryListQuery = z.infer<
  typeof integrationOutboundDeliveryListQuerySchema
>

/**
 * The data of `integration.outbound_toggled`: which webhook an admin turned on or off, and the
 * switch before. Ids and booleans only.
 */
export const integrationOutboundToggledSchema = z.object({
  integrationId: integrationIdSchema,
  key: integrationOutboundKeySchema,
  enabled: z.boolean(),
  previousEnabled: z.boolean(),
})
export type IntegrationOutboundToggled = z.infer<typeof integrationOutboundToggledSchema>
