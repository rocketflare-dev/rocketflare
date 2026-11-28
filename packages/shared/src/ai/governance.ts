/**
 * Governance contracts: the autonomy tier a tool set computes to, the ceiling an agent may assert
 * on it (`maxAutonomy`), the trifecta check, and the unit inventory the admin page and
 * `rocketflare agents inventory` read (`GET /api/agents/inventory`).
 *
 * Nothing here is declared by hand except `maxAutonomy`: the tier and the trifecta result are
 * COMPUTED from each tool's own facts (`sideEffects`, `egress`, `readsContent`, `requiresApproval`)
 * on the server (`apps/web/src/api/services/agents/tools/governance.ts`).
 */
import { z } from 'zod'

/**
 * How far a model may act through a tool set, lowest first:
 * - `suggest` — every tool is read-only: no write (`sideEffects`) and no egress;
 * - `approve` — every write or egress tool asks a person first (`requiresApproval: true`);
 * - `act` — at least one write or egress tool runs without asking.
 */
export const AUTONOMY_TIERS = ['suggest', 'approve', 'act'] as const
export const autonomyTierSchema = z.enum(AUTONOMY_TIERS)
export type AutonomyTier = z.infer<typeof autonomyTierSchema>

/** What an agent may assert as its ceiling. `act` is no ceiling, so it is not a value. */
export const MAX_AUTONOMY_VALUES = ['suggest', 'approve'] as const
export const maxAutonomySchema = z.enum(MAX_AUTONOMY_VALUES)
export type MaxAutonomy = z.infer<typeof maxAutonomySchema>

/** Is `tier` above `ceiling`? */
export function exceedsAutonomy(tier: AutonomyTier, ceiling: MaxAutonomy | undefined): boolean {
  if (!ceiling) return false
  return AUTONOMY_TIERS.indexOf(tier) > AUTONOMY_TIERS.indexOf(ceiling)
}

/**
 * The trifecta: one tool set holding a tool that READS this organisation's content (private and
 * untrusted at once, `readsContent`, absent = true) and a tool that can send data OUT of it
 * (`egress`, absent counts as egress) that runs without a person's approval. A tool can be both.
 */
export const trifectaResultSchema = z.object({
  violated: z.boolean(),
  /** The tools that return organisation content to the model. */
  readers: z.array(z.string()),
  /** The egress tools that run without `requiresApproval: true`. */
  egress: z.array(z.string()),
})
export type TrifectaResult = z.infer<typeof trifectaResultSchema>

/** One tool set judged: its tier, the ceiling it was held to, and the trifecta. Serialisable. */
export const toolSetAssessmentSchema = z.object({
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
export const inventorySurfaceSchema = z.enum(['chat', 'agents', 'mcp'])
export type InventorySurface = z.infer<typeof inventorySurfaceSchema>

/** One tool as the inventory reads it. */
export const inventoryToolSchema = z.object({
  name: z.string(),
  /** `sideEffects: true`: it writes, sends or charges. */
  writes: z.boolean(),
  /** `null`: the tool does not answer `egress` (counted as egress by the checks). */
  egress: z.boolean().nullable(),
  /** Absent on the tool reads as `true`. */
  readsContent: z.boolean(),
  /** `always` (`requiresApproval`), `conditional` (`requiresApprovalWhen`) or `none`. */
  approval: z.enum(['always', 'conditional', 'none']),
  /** Where it is offered: chat drops approval-gated tools, MCP drops those and terminal ones. */
  surfaces: z.array(inventorySurfaceSchema),
})
export type InventoryTool = z.infer<typeof inventoryToolSchema>

/** One agent as the inventory reads it. */
export const inventoryAgentSchema = z.object({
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
})
export type InventoryAgent = z.infer<typeof inventoryAgentSchema>

/** One unit — the kit's core, a plugin or an app domain — with everything it contributes. */
export const inventoryUnitSchema = z.object({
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
  /** `warn` while the trifecta only warns; `refuse` once a run with it is refused. */
  trifectaEnforcement: z.enum(['warn', 'refuse']),
})
export type UnitInventoryResponse = z.infer<typeof unitInventoryResponseSchema>
