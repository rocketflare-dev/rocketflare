/**
 * The MCP server's contracts: an organisation's MCP settings (on/off, what is exposed, who may
 * connect), the tool listing the settings page renders, and one row of the call log. The OAuth
 * documents and the consent screen have contracts of their own; nothing here names the product —
 * what a client sees is the deployment's own name.
 */
import { z } from 'zod'
import type { Actions, Subjects } from './registry/permissions'

/** The two scopes a client may hold. A scope only narrows what the person may do; it never grants. */
export const MCP_SCOPES = ['mcp:read', 'mcp:write'] as const
export const mcpScopeSchema = z.enum(MCP_SCOPES)
export type McpScope = z.infer<typeof mcpScopeSchema>

/**
 * A tool name every surface accepts: 1–64 of `A–Z a–z 0–9 _ -`. MCP allows 128 characters and `.`,
 * but the same tool goes to the chat models, whose APIs refuse a dot and anything past 64 — so the
 * name is the intersection. A kit or plugin tool is snake_case anyway. `pnpm plugin check` and the
 * tool builder both enforce it (`packages/kit-tools/src/plugins/internal/plugin-lib.mjs` keeps a copy, pinned equal by a test).
 */
export const MCP_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/**
 * What the organisation exposes:
 * - `read_only` (the default) — every read-only tool, new ones included;
 * - `all` — every tool, writes too, new ones included (a write still needs `mcp:write`);
 * - `selected` — only the tools named in `exposedTools`.
 */
const MCP_EXPOSURE_MODES = ['read_only', 'all', 'selected'] as const
const mcpExposureSchema = z.enum(MCP_EXPOSURE_MODES)
export type McpExposure = z.infer<typeof mcpExposureSchema>

/** Who may connect a client: every member (default), owners and admins only, or chosen groups. */
const MCP_CONNECT_POLICIES = ['everyone', 'admins', 'groups'] as const
const mcpConnectPolicySchema = z.enum(MCP_CONNECT_POLICIES)
export type McpConnectPolicy = z.infer<typeof mcpConnectPolicySchema>

const toolNameSchema = z.string().regex(MCP_TOOL_NAME_PATTERN, 'not a valid tool name')

export const mcpSettingsSchema = z.object({
  enabled: z.boolean(),
  exposure: mcpExposureSchema,
  /** Read only under `selected`; kept when the mode changes so switching back restores the ticks. */
  exposedTools: z.array(toolNameSchema),
  connectPolicy: mcpConnectPolicySchema,
  /** Read only under `groups`. */
  connectGroupIds: z.array(z.string().uuid()),
  updatedAt: z.coerce.date().nullable(),
  updatedByUserId: z.string().uuid().nullable(),
})
export type McpSettings = z.infer<typeof mcpSettingsSchema>

/** `GET /api/mcp/settings` — the settings plus the URLs a person pastes into a client. */
export const mcpSettingsResponseSchema = z.object({
  settings: mcpSettingsSchema,
  /** `<APP_URL>/mcp` — the organisation is chosen when the client connects. */
  serverUrl: z.string().url(),
  /**
   * `<APP_URL>/mcp/t/<slug>` — pinned to this organisation. A client that keys connectors by URL
   * (claude.ai) needs this one to connect a second organisation.
   */
  organisationServerUrl: z.string().url(),
  /** The deployment's name, for the setup snippets. */
  serverName: z.string(),
})
export type McpSettingsResponse = z.infer<typeof mcpSettingsResponseSchema>

/** `PUT /api/mcp/settings` — any subset; what is absent is left as it is. */
export const updateMcpSettingsRequestSchema = z
  .object({
    enabled: z.boolean(),
    exposure: mcpExposureSchema,
    exposedTools: z.array(toolNameSchema).max(500),
    connectPolicy: mcpConnectPolicySchema,
    connectGroupIds: z.array(z.string().uuid()).max(100),
  })
  .partial()
  .strict()
  .refine(body => Object.keys(body).length > 0, 'nothing to update')
export type UpdateMcpSettingsRequest = z.infer<typeof updateMcpSettingsRequestSchema>

/** Why a tool cannot reach an MCP client whatever the exposure mode — shown greyed out. */
const MCP_UNAVAILABLE_REASONS = ['not_on_mcp', 'terminal', 'approval'] as const
const mcpUnavailableReasonSchema = z.enum(MCP_UNAVAILABLE_REASONS)

const mcpToolAnnotationsSchema = z.object({
  readOnlyHint: z.boolean(),
  destructiveHint: z.boolean(),
  idempotentHint: z.boolean(),
  openWorldHint: z.boolean(),
})

/** One row of the settings page's tool list. */
const mcpToolListingSchema = z.object({
  name: z.string(),
  /** `core` for the kit's own tools, else the plugin id that contributes it. */
  provider: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  scope: mcpScopeSchema,
  readOnly: z.boolean(),
  annotations: mcpToolAnnotationsSchema,
  /** Non-null: never listed to a client, in any mode. */
  unavailableReason: mcpUnavailableReasonSchema.nullable(),
  /**
   * It asks a person first in the app and not here, and why its author says that is right
   * (`mcp.withoutApproval`). Null: it asks nobody anywhere, or never reaches a client.
   */
  withoutApproval: z.string().nullable().default(null),
  /** Would a client with every scope see it under the CURRENT settings? */
  exposed: z.boolean(),
  /** Calls in the last 30 days, every outcome. */
  calls30d: z.number().int().nonnegative(),
})
export type McpToolListing = z.infer<typeof mcpToolListingSchema>

export const mcpToolListResponseSchema = z.object({ tools: z.array(mcpToolListingSchema) })
export type McpToolListResponse = z.infer<typeof mcpToolListResponseSchema>

/**
 * How a call ended: `ok`; `error` (the tool answered `isError`, a bad argument included);
 * `rate_limited` (a per-connection or per-organisation cap); `denied` (a missing scope).
 */
const MCP_CALL_OUTCOMES = ['ok', 'error', 'rate_limited', 'denied'] as const
const mcpCallOutcomeSchema = z.enum(MCP_CALL_OUTCOMES)
export type McpCallOutcome = z.infer<typeof mcpCallOutcomeSchema>

/** One call, as the log keeps it: who, through which connection, which tool — never the arguments. */
const mcpToolCallSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  grantId: z.string().uuid().nullable(),
  clientId: z.string(),
  tool: z.string(),
  outcome: mcpCallOutcomeSchema,
  code: z.string().nullable(),
  durationMs: z.number().int().nonnegative(),
  costMicrocents: z.number().int().nullable(),
  createdAt: z.coerce.date(),
})

export const mcpToolCallListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  tool: toolNameSchema.optional(),
  userId: z.string().uuid().optional(),
})
const mcpToolCallListResponseSchema = z.object({ items: z.array(mcpToolCallSchema) })
export type McpToolCallListResponse = z.infer<typeof mcpToolCallListResponseSchema>

/**
 * One MCP prompt a unit serves (`ServerPlugin.mcpPrompts`): a reusable instruction a client shows
 * as a slash command (`prompts/list`, `prompts/get`). `render` answers the text of ONE user message
 * from the arguments the person typed: plain text, never executed or interpolated into anything
 * else. A prompt is offered only while its unit is open to the caller and, with a `guard`, only to
 * a caller whose abilities allow it. Nothing in the text should name the product.
 */
export interface McpPromptDef {
  /** Unique across the app's units, and an `MCP_TOOL_NAME_PATTERN` name: the slash command's. */
  readonly name: string
  readonly title?: string
  readonly description: string
  /** Each one a string the person types, its name unique in the prompt; absent `required` = optional. */
  readonly arguments?: readonly {
    readonly name: string
    readonly description: string
    readonly required?: boolean
  }[]
  /** The ability the caller must hold for the prompt to be listed or rendered. */
  readonly guard?: { readonly action: Actions; readonly subject: Subjects }
  /** Only the declared arguments the person gave arrive in `args`. */
  render(args: Readonly<Record<string, string>>, ctx: { readonly organisation: string }): string
}
