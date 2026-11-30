/**
 * The autonomy tier and the trifecta check, computed from each tool's own facts. Pure: no
 * database, no config — the gate (`tests/config/tool-governance.test.ts`, `pnpm plugin check`
 * through `scripts/tool-egress.ts`), the runtime (every agent tool loop, every chat turn) and the
 * inventory (`./inventory.ts`) all judge a tool set here, so the three can never disagree.
 *
 * - **A write** is `sideEffects: true`. **Egress** is `egress: true`, and a tool that does not
 *   answer `egress` counts as egress (fail closed). **Approved** means `requiresApproval: true`:
 *   a `requiresApprovalWhen` predicate asks only for some calls, so it does not count.
 * - **The tier**: every tool read-only (no write, no egress) → `suggest`; every write or egress
 *   tool approved → `approve`; otherwise `act`.
 * - **The trifecta**: a set holding a `readsContent` tool (absent = true: organisation text is
 *   private AND untrusted, a document can carry planted instructions) and an unapproved egress
 *   tool. A tool that reads and egresses is both at once. MCP is never judged here: a remote
 *   client runs its own loop.
 */
import {
  type AutonomyTier,
  exceedsAutonomy,
  lowerAutonomy,
  type MaxAutonomy,
  type ToolSetAssessment,
  type TrifectaResult,
} from '@rocketflare/shared/ai/governance'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import type { Logger } from '../../../utils/core/logger'
import type { Tool, ToolSurface } from '../../ai/agent-loop'
import { hasApprovalGate, offeredOn } from './surfaces'

/**
 * What the trifecta does when a set breaks it. `warn` in this release: the published plugins
 * that fetch the web (a tool that reads a page and egresses at once) would otherwise stop chat in
 * every copy that installed one. It becomes `refuse` in a later release, once they answer it.
 */
export const TRIFECTA_ENFORCEMENT: 'warn' | 'refuse' = 'warn'

/** The facts the checks read off one tool. */
type JudgedTool = Pick<
  Tool,
  'name' | 'sideEffects' | 'egress' | 'readsContent' | 'requiresApproval' | 'requiresApprovalWhen'
>

/** `requiresApproval: true` — every call asks a person. */
export const approvedAlways = (tool: JudgedTool) => tool.requiresApproval === true

/** May the tool send data outside the organisation? No answer counts as yes. */
export const mayEgress = (tool: JudgedTool) => tool.egress !== false

/** Does the tool hand the model organisation text? Absent reads as yes. */
export const readsContent = (tool: JudgedTool) => tool.readsContent !== false

/** Does the tool change anything, here or outside? */
export const acts = (tool: JudgedTool) => tool.sideEffects === true || mayEgress(tool)

/** The tier a set computes to, and the tools that put it there. */
export function autonomyTier(tools: readonly JudgedTool[]): {
  tier: AutonomyTier
  raisedBy: string[]
} {
  const acting = tools.filter(acts)
  const unapproved = acting.filter(t => !approvedAlways(t)).map(t => t.name)
  if (unapproved.length > 0) return { tier: 'act', raisedBy: unapproved }
  if (acting.length > 0) return { tier: 'approve', raisedBy: acting.map(t => t.name) }
  return { tier: 'suggest', raisedBy: [] }
}

/** The trifecta over one set: a content reader and an unapproved egress tool together. */
export function trifecta(tools: readonly JudgedTool[]): TrifectaResult {
  const readers = tools.filter(readsContent).map(t => t.name)
  const egress = tools.filter(t => mayEgress(t) && !approvedAlways(t)).map(t => t.name)
  return { violated: readers.length > 0 && egress.length > 0, readers, egress }
}

/** One set judged: its tier against `maxAutonomy`, and the trifecta. */
export function assessToolSet(
  tools: readonly JudgedTool[],
  options: { maxAutonomy?: MaxAutonomy } = {}
): ToolSetAssessment {
  const { tier, raisedBy } = autonomyTier(tools)
  return {
    tier,
    ...(options.maxAutonomy && { maxAutonomy: options.maxAutonomy }),
    autonomyExceeded: exceedsAutonomy(tier, options.maxAutonomy),
    raisedBy,
    trifecta: trifecta(tools),
    tools: tools.length,
  }
}

/**
 * The tools a surface really runs, from the one unfiltered list: what `toolsFor` offers there,
 * minus — on chat — every approval-gated tool, which `runStreamingChat` never offers (it cannot
 * ask a person).
 */
export function surfaceToolSet(tools: readonly Tool[], surface: ToolSurface): Tool[] {
  return tools.filter(
    tool => offeredOn(tool, surface) && (surface !== 'chat' || !hasApprovalGate(tool))
  )
}

/** One sentence naming what broke, for a log line, a gate warning or a run's error event. */
export function describeAssessment(where: string, a: ToolSetAssessment): string[] {
  const out: string[] = []
  if (a.autonomyExceeded) {
    out.push(
      `${where}: its tools compute to the autonomy tier '${a.tier}', above its maxAutonomy ` +
        `'${a.maxAutonomy}' (raised by ${a.raisedBy.join(', ')})`
    )
  }
  if (a.trifecta.violated) {
    out.push(
      `${where}: one tool set holds organisation content (${a.trifecta.readers.join(', ')}) and ` +
        `egress that runs without approval (${a.trifecta.egress.join(', ')})`
    )
  }
  return out
}

/**
 * A tool loop's tools computed above its agent's `maxAutonomy`, or above the organisation's
 * autonomy limit. Thrown before the loop's first model turn, so nothing ran; never retryable (the
 * same tools compute the same tier).
 */
export class AgentAutonomyExceededError extends Error {
  readonly code = ERROR_CODES.agentAutonomyExceeded
  constructor(
    readonly agentKey: string,
    readonly assessment: ToolSetAssessment,
    /** Whose ceiling refused it: the agent's code or this organisation's limit. */
    readonly limitedBy: 'code' | 'organisation' = 'code'
  ) {
    super(
      `The agent '${agentKey}' was handed tools that compute to the autonomy tier ` +
        `'${assessment.tier}', above ` +
        (limitedBy === 'organisation'
          ? `this organisation's limit '${assessment.maxAutonomy}' ` +
            `(${assessment.raisedBy.join(', ')}). An admin can lift the limit in Settings → Domains.`
          : `its maxAutonomy '${assessment.maxAutonomy}' ` +
            `(${assessment.raisedBy.join(', ')}). Add requiresApproval to those tools, leave them ` +
            'out of the loop, or raise maxAutonomy.')
    )
    this.name = 'AgentAutonomyExceededError'
  }
}

/**
 * The tools as an organisation's autonomy limit lets them run: under any limit, every tool with a
 * handler that writes or may send data out asks a person on EVERY call (`requiresApproval: true`,
 * any `requiresApprovalWhen` dropped). No limit returns the list unchanged. Applied to the tools
 * the loop RUNS (`ToolLoopJournal.auditTools`) and to the set {@link admitAgentTools} judges, so
 * the gate a person sees and the tier the run is held to are the same.
 */
export function tightenTools(tools: readonly Tool[], limit: MaxAutonomy | undefined): Tool[] {
  if (!limit) return [...tools]
  return tools.map(tool => {
    if (!tool.handler || !acts(tool) || (approvedAlways(tool) && !tool.requiresApprovalWhen)) {
      return tool
    }
    const { requiresApprovalWhen: _dropped, ...rest } = tool
    return { ...rest, requiresApproval: true }
  })
}

/**
 * The runtime's check on ONE agent tool loop, before its first turn (`ToolLoopJournal.admit`):
 * the real set the agent handed `runToolLoop` — `ctx.tools` plus its own — as the organisation's
 * autonomy limit (`tenantLimit`) lets it run. Above the lower of `maxAutonomy` and that limit
 * throws {@link AgentAutonomyExceededError}, which settles the run `failed`; the trifecta is
 * logged, and refused only once {@link TRIFECTA_ENFORCEMENT} says so. Returns the assessment.
 */
export function admitAgentTools(
  meta: { key: string; maxAutonomy?: MaxAutonomy },
  tools: readonly Tool[],
  logger: Pick<Logger, 'warn'>,
  tenantLimit?: MaxAutonomy
): ToolSetAssessment {
  const ceiling = lowerAutonomy(meta.maxAutonomy, tenantLimit)
  const assessment = assessToolSet(
    tightenTools(tools, tenantLimit),
    ceiling ? { maxAutonomy: ceiling } : {}
  )
  if (assessment.autonomyExceeded) {
    const byOrganisation = tenantLimit !== undefined && ceiling === tenantLimit
    throw new AgentAutonomyExceededError(
      meta.key,
      assessment,
      byOrganisation && meta.maxAutonomy !== ceiling ? 'organisation' : 'code'
    )
  }
  if (assessment.trifecta.violated) {
    if (TRIFECTA_ENFORCEMENT === 'refuse') {
      throw new Error(describeAssessment(`agent ${meta.key}`, assessment).join('; '))
    }
    logger.warn(
      { agentKey: meta.key, trifecta: assessment.trifecta },
      'agent-run: the tool loop holds organisation content and unapproved egress (the trifecta)'
    )
  }
  return assessment
}

/** Each chat tool set already warned about in this isolate, so a turn does not log it again. */
const warnedChatSets = new Set<string>()

/**
 * The runtime's check on chat's set for one turn: the trifecta, logged once per distinct set per
 * isolate (chat asks a person nothing, so an approval-gated tool is never in it).
 */
export function checkChatTools(tools: readonly Tool[], logger: Pick<Logger, 'warn'>): void {
  const result = trifecta(surfaceToolSet(tools as Tool[], 'chat'))
  if (!result.violated) return
  const signature = `${result.readers.join(',')}|${result.egress.join(',')}`
  if (warnedChatSets.has(signature)) return
  if (warnedChatSets.size > 100) warnedChatSets.clear()
  warnedChatSets.add(signature)
  logger.warn(
    { trifecta: result },
    'chat: the tool set holds organisation content and unapproved egress (the trifecta)'
  )
}
