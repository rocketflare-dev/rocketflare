/**
 * Governance contracts: the autonomy tier a tool set computes to, the ceiling an agent may assert
 * on it (`maxAutonomy`), the ceiling an organisation may lower it to (an autonomy limit), the
 * trifecta check, and the unit inventory the admin page and the CLI's `agents inventory` read
 * (`GET /api/agents/inventory`).
 *
 * Nothing here is declared by hand except `maxAutonomy`: the tier and the trifecta result are
 * COMPUTED from each tool's own facts (`sideEffects`, `egress`, `readsContent`, `requiresApproval`)
 * on the server (`@rocketflare/kit-ai/tool-loop/internal/governance`).
 */
import { z } from 'zod'

/**
 * How far a model may act through a tool set, lowest first:
 * - `suggest` — every tool is read-only: no write (`sideEffects`) and no egress;
 * - `approve` — every write or egress tool asks a person first (`requiresApproval: true`);
 * - `act` — at least one write or egress tool runs without asking.
 */
const AUTONOMY_TIERS = ['suggest', 'approve', 'act'] as const
const autonomyTierSchema = z.enum(AUTONOMY_TIERS)
export type AutonomyTier = z.infer<typeof autonomyTierSchema>

/** What an agent may assert as its ceiling. `act` is no ceiling, so it is not a value. */
export const MAX_AUTONOMY_VALUES = ['suggest', 'approve'] as const
export const maxAutonomySchema = z.enum(MAX_AUTONOMY_VALUES)
export type MaxAutonomy = z.infer<typeof maxAutonomySchema>

/** The lower of two ceilings; `undefined` is no ceiling. */
export function lowerAutonomy(
  a: MaxAutonomy | undefined,
  b: MaxAutonomy | undefined
): MaxAutonomy | undefined {
  if (!a) return b
  if (!b) return a
  return AUTONOMY_TIERS.indexOf(a) <= AUTONOMY_TIERS.indexOf(b) ? a : b
}

/** Is `tier` above `ceiling`? */
export function exceedsAutonomy(tier: AutonomyTier, ceiling: MaxAutonomy | undefined): boolean {
  if (!ceiling) return false
  return AUTONOMY_TIERS.indexOf(tier) > AUTONOMY_TIERS.indexOf(ceiling)
}

/**
 * The trifecta: one tool set holding a tool that READS this organisation's content (private and
 * untrusted at once, `readsContent`, absent = true) and a tool that can send data OUT of it
 * (`egress`, absent counts as egress) that nothing answers: no `requiresApproval: true`, no source
 * rule (`egressGuard`) and no recorded acceptance (`egressAccepted`). A tool can be both. It is
 * refused, at the gate and at run time.
 */
const trifectaResultSchema = z.object({
  violated: z.boolean(),
  /** The tools that return organisation content to the model. */
  readers: z.array(z.string()),
  /** The egress tools nothing answers: what breaks the rule. */
  egress: z.array(z.string()),
  /** The egress tools with no approval that a source rule or a recorded acceptance answers. */
  answered: z.array(z.string()).default([]),
})
export type TrifectaResult = z.infer<typeof trifectaResultSchema>

/** One tool set judged: its tier, the ceiling it was held to, and the trifecta. Serialisable. */
const toolSetAssessmentSchema = z.object({
  tier: autonomyTierSchema,
  maxAutonomy: maxAutonomySchema.optional(),
  /** The tier is above `maxAutonomy`. */
  autonomyExceeded: z.boolean(),
  /** The tools that put the tier where it is: unapproved writes/egress for `act`, gated ones for `approve`. */
  raisedBy: z.array(z.string()),
  trifecta: trifectaResultSchema,
  /** How many tools the set held. */
  tools: z.number().int().nonnegative(),
})
export type ToolSetAssessment = z.infer<typeof toolSetAssessmentSchema>

/** The surfaces a tool can be offered on (mirrors the server's `TOOL_SURFACES`). */
const inventorySurfaceSchema = z.enum(['chat', 'agents', 'mcp'])
export type InventorySurface = z.infer<typeof inventorySurfaceSchema>

/** One tool as the inventory reads it. */
const inventoryToolSchema = z.object({
  name: z.string(),
  /** `sideEffects: true`: it writes, sends or charges. */
  writes: z.boolean(),
  /** `null`: the tool does not answer `egress` (counted as egress by the checks). */
  egress: z.boolean().nullable(),
  /** Absent on the tool reads as `true`. */
  readsContent: z.boolean(),
  /** `always` (`requiresApproval` alone), `conditional` (any `requiresApprovalWhen`) or `none`. */
  approval: z.enum(['always', 'conditional', 'none']),
  /**
   * The tool's source rule (`egressGuard`): the input field holding the URL it requests, and
   * where that URL may come from without a person (`'user'` and tool names). Null: none.
   */
  egressGuard: z
    .object({ urlInput: z.string(), urlFrom: z.array(z.string()) })
    .nullable()
    .default(null),
  /** The recorded acceptance of its egress (`egressAccepted`), with its reason. Null: none. */
  egressAccepted: z.string().nullable().default(null),
  /** Why it runs on MCP without its approval (`mcp.withoutApproval`). Null: it does not. */
  mcpWithoutApproval: z.string().nullable().default(null),
  /** What is wrong with that answer, which keeps the tool off MCP and fails the gate. */
  mcpWithoutApprovalProblem: z.string().nullable().default(null),
  /** Where it is offered: MCP drops terminal tools, and approval-gated ones without `mcp.withoutApproval`. */
  surfaces: z.array(inventorySurfaceSchema),
})
export type InventoryTool = z.infer<typeof inventoryToolSchema>

/** One agent as the inventory reads it. */
const inventoryAgentSchema = z.object({
  key: z.string(),
  title: z.string(),
  maxAutonomy: maxAutonomySchema.optional(),
  /**
   * The tier of the tools the agent is OFFERED (`ctx.tools`, every unit's agents-surface tools at
   * their largest). Tools an agent adds in its own loop are judged when that loop starts.
   */
  offeredTier: autonomyTierSchema,
  /** `maxAutonomy` is below the offered tier: the run is refused if its loop really holds them. */
  mayExceed: z.boolean(),
  /** The events that start it automatically (`triggers`). */
  triggers: z.array(z.string()),
  /** This organisation's autonomy limit on the agent, or null (see {@link autonomyLimitSchema}). */
  tenantMaxAutonomy: maxAutonomySchema.nullable(),
})
export type InventoryAgent = z.infer<typeof inventoryAgentSchema>

/**
 * One function a unit publishes to the others (`definePublic`, in a domain's `public.ts` or a
 * plugin's server entry), and the units whose code imports it. Read from source by the boundary
 * check's parser (`packages/kit-tools/bin/unit-doors.mjs`), so it is exactly what the gate saw.
 */
const inventoryPublicFunctionSchema = z.object({
  name: z.string(),
  callers: z.array(z.string()),
})
export type InventoryPublicFunction = z.infer<typeof inventoryPublicFunctionSchema>

/** One unit — the kit's core, a plugin or an app domain — with everything it contributes. */
const inventoryUnitSchema = z.object({
  id: z.string(),
  kind: z.enum(['core', 'plugin', 'domain']),
  /** The units it reads from or writes through (`dependsOn`): its declared data flows out. */
  dependsOn: z.array(z.string()),
  /** The units that list it in their `dependsOn`: its data flows in. */
  readBy: z.array(z.string()),
  tools: z.array(inventoryToolSchema),
  agents: z.array(inventoryAgentSchema),
  crons: z.array(z.object({ cron: z.string(), task: z.string() })),
  /** The events it declares (emits) and the ones it handles. */
  events: z.object({ emits: z.array(z.string()), handles: z.array(z.string()) }),
  /** Where it is reached from outside the app shell: `api`, `public`, `sites`, `mcp`. */
  surfaces: z.array(z.string()),
  /** The functions it publishes to other units, each with who calls it. */
  publicFunctions: z.array(inventoryPublicFunctionSchema),
  /** This organisation's autonomy limit on every agent of the unit, or null. */
  tenantMaxAutonomy: maxAutonomySchema.nullable(),
  /** Its own tools judged as one set. */
  assessment: toolSetAssessmentSchema,
  /** `tools(ctx)` threw while the inventory was built: its tools are missing above. */
  unreadable: z.string().nullable(),
})
export type InventoryUnit = z.infer<typeof inventoryUnitSchema>

/** `GET /api/agents/inventory`. */
export const unitInventoryResponseSchema = z.object({
  units: z.array(inventoryUnitSchema),
  /**
   * Every unit's tools together, as chat and an agent run are offered them. MCP is not judged:
   * the remote client runs its own loop.
   */
  surfaces: z.object({ chat: toolSetAssessmentSchema, agents: toolSetAssessmentSchema }),
  /**
   * `refuse` from kit 0.51: a set that breaks the trifecta is refused at run time. `warn` is what
   * an older server answers (it only warned).
   */
  trifectaEnforcement: z.enum(['warn', 'refuse']),
})
export type UnitInventoryResponse = z.infer<typeof unitInventoryResponseSchema>

// ---- Autonomy limits: an organisation lowering a tier -------------------------------------------

/**
 * What an autonomy limit names: one agent (by key) or one unit (`core`, a plugin or a domain, by
 * id — every agent of that unit). The same two scopes a budget override has.
 */
const AUTONOMY_LIMIT_SCOPES = ['agent', 'domain'] as const
const autonomyLimitScopeSchema = z.enum(AUTONOMY_LIMIT_SCOPES)
export type AutonomyLimitScope = z.infer<typeof autonomyLimitScopeSchema>

export const autonomyLimitParamsSchema = z.object({
  scope: autonomyLimitScopeSchema,
  /** An agent key or a unit id. Unknown keys are the route's 404. */
  key: z.string().min(1).max(128),
})

/**
 * `PUT /api/agents/autonomy-limits/:scope/:key` — lower how far the agent (or every agent of the
 * unit) may act in this organisation:
 * - `approve`: every tool in its loops that writes or sends data out asks a person first, whatever
 *   the tool declares;
 * - `suggest`: a loop handed any such tool is refused before its first turn
 *   (`agent_autonomy_exceeded`).
 * A value above the agent's own `maxAutonomy` is a 400 `autonomy_above_ceiling`: a limit only
 * lowers. Removing it (`DELETE`) restores what the code allows.
 */
export const setAutonomyLimitRequestSchema = z.object({ maxAutonomy: maxAutonomySchema }).strict()

export const autonomyLimitSchema = z.object({
  scope: autonomyLimitScopeSchema,
  key: z.string(),
  maxAutonomy: maxAutonomySchema,
  updatedAt: z.coerce.date(),
})
export type AutonomyLimit = z.infer<typeof autonomyLimitSchema>
