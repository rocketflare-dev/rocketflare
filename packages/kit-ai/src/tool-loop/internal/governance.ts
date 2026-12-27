/**
 * The autonomy tier and the trifecta check, computed from each tool's own facts. Pure: no
 * database, no config — the gate (`packages/kit-testkit/checks/config/tool-governance.test.ts`, `pnpm plugin check`
 * through `scripts/tool-egress.ts`), the runtime (every agent tool loop, every chat turn) and the
 * inventory (`@rocketflare/kit-agents/governance/inventory`) all judge a tool set here, so the
 * three can never disagree.
 *
 * - **A write** is `sideEffects: true`. **Egress** is `egress: true`, and a tool that does not
 *   answer `egress` counts as egress (fail closed). **Approved** means `requiresApproval: true`:
 *   a `requiresApprovalWhen` predicate asks only for some calls, so it does not count.
 * - **The tier**: every tool read-only (no write, no egress) → `suggest`; every write or egress
 *   tool approved → `approve`; otherwise `act`.
 * - **The trifecta**: a set holding a `readsContent` tool (absent = true: organisation text is
 *   private AND untrusted, a document can carry planted instructions) and an egress tool nothing
 *   answers — no `requiresApproval: true`, no source rule (`egressGuard`) and no recorded
 *   acceptance (`egressAccepted`). A tool that reads and egresses is both at once. It is REFUSED:
 *   at the gate, in `pnpm plugin check`, and at run time (an agent loop fails before its first
 *   turn; chat's refused tools answer `trifecta_refused`). There is no switch to make it a
 *   warning again: the fix is one line on the tool. MCP is never judged here: a remote client
 *   runs its own loop. So `mcp.withoutApproval`, which answers for a gated tool there, answers
 *   nothing here: a set chat or an agent holds is judged as if it were not written.
 */
import {
  type AutonomyTier,
  exceedsAutonomy,
  lowerAutonomy,
  type MaxAutonomy,
  type ToolSetAssessment,
  type TrifectaResult,
} from '@rocketflare/kit-contracts/ai/governance'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Tool, ToolSurface } from '../agent-loop'
import { answersTrifecta } from './egress-guard'
import { offeredOn, realTool } from './surfaces'

/** The facts the checks read off one tool. */
type JudgedTool = Pick<
  Tool,
  | 'name'
  | 'sideEffects'
  | 'egress'
  | 'readsContent'
  | 'requiresApproval'
  | 'requiresApprovalWhen'
  | 'egressGuard'
  | 'egressAccepted'
>

/**
 * `requiresApproval: true` with no `requiresApprovalWhen` — every call asks a person. A predicate
 * overrides the boolean in the loop (`collectGates`), so a tool declaring both is conditional.
 */
export const approvedAlways = (tool: JudgedTool) =>
  tool.requiresApproval === true && !tool.requiresApprovalWhen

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

/**
 * The trifecta over one set: a content reader and an egress tool nothing answers together. An
 * egress tool with a source rule or a recorded acceptance is listed in `answered` instead.
 */
export function trifecta(tools: readonly JudgedTool[]): TrifectaResult {
  const readers = tools.filter(readsContent).map(t => t.name)
  const sending = tools.filter(t => mayEgress(t) && !approvedAlways(t))
  const egress = sending.filter(t => !answersTrifecta(t)).map(t => t.name)
  const answered = sending.filter(answersTrifecta).map(t => t.name)
  return { violated: readers.length > 0 && egress.length > 0, readers, egress, answered }
}

/** One set judged: its tier against `maxAutonomy`, and the trifecta. */
export function assessToolSet(
  tools: readonly JudgedTool[],
  options: { maxAutonomy?: MaxAutonomy } = {}
): ToolSetAssessment {
  const real = tools.map(realTool)
  const { tier, raisedBy } = autonomyTier(real)
  return {
    tier,
    ...(options.maxAutonomy && { maxAutonomy: options.maxAutonomy }),
    autonomyExceeded: exceedsAutonomy(tier, options.maxAutonomy),
    raisedBy,
    trifecta: trifecta(real),
    tools: tools.length,
  }
}

/**
 * The tools a surface really runs, from the one unfiltered list: what `toolsFor` offers there. A
 * gated tool is on chat's (the kit's chat asks the person with a card) and on MCP's only where its
 * author answers for that (`offeredOn`).
 */
export function surfaceToolSet(tools: readonly Tool[], surface: ToolSurface): Tool[] {
  return tools.filter(tool => offeredOn(tool, surface))
}

/**
 * `tool` with its handler replaced by a refusal, and its approval gate dropped: a call that can
 * only be refused is refused at once, never put to a person first.
 */
export function refusingTool(tool: Tool, handler: NonNullable<Tool['handler']>): Tool {
  const { requiresApproval: _always, requiresApprovalWhen: _when, ...rest } = tool
  return { ...rest, handler }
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
        `egress that nothing answers — no approval, source rule or recorded acceptance ` +
        `(${a.trifecta.egress.join(', ')})`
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
 * A tool loop holding organisation content and an egress tool nothing answers (the trifecta).
 * Thrown before the loop's first model turn, so nothing ran; never retryable.
 */
export class AgentTrifectaError extends Error {
  readonly code = ERROR_CODES.trifectaRefused
  constructor(
    readonly agentKey: string,
    readonly assessment: ToolSetAssessment
  ) {
    super(
      `The agent '${agentKey}' was handed tools that read organisation content ` +
        `(${assessment.trifecta.readers.join(', ')}) and send data out with nothing to answer ` +
        `for it (${assessment.trifecta.egress.join(', ')}). Give each of those tools ` +
        'requiresApproval, a source rule (egressGuard) or a recorded acceptance (egressAccepted), ' +
        'or leave it out of the loop.'
    )
    this.name = 'AgentTrifectaError'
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
    if (!tool.handler || !acts(tool) || approvedAlways(tool)) {
      return tool
    }
    const { requiresApprovalWhen: _dropped, ...rest } = tool
    return { ...rest, requiresApproval: true }
  })
}

/**
 * The runtime's check on ONE agent tool loop, before its first turn (`ctx.admission`):
 * the real set the agent handed `runToolLoop` — `ctx.tools` plus its own — as the organisation's
 * autonomy limit (`tenantLimit`) lets it run. Above the lower of `maxAutonomy` and that limit
 * throws {@link AgentAutonomyExceededError}, and the trifecta {@link AgentTrifectaError}; either
 * settles the run `failed` with nothing run. Returns the assessment.
 */
export function admitAgentTools(
  meta: { key: string; maxAutonomy?: MaxAutonomy },
  tools: readonly Tool[],
  logger: Pick<Logger, 'warn' | 'error'>,
  tenantLimit?: MaxAutonomy
): ToolSetAssessment {
  const ceiling = lowerAutonomy(meta.maxAutonomy, tenantLimit)
  const assessment = assessToolSet(
    tightenTools(tools.map(realTool), tenantLimit),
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
    logger.error(
      { agentKey: meta.key, trifecta: assessment.trifecta },
      'agent-run: refused — the tool loop holds organisation content and unanswered egress (the trifecta)'
    )
    throw new AgentTrifectaError(meta.key, assessment)
  }
  return assessment
}

/** Each chat tool set already logged as refused in this isolate, so a turn does not log it again. */
const loggedChatSets = new Set<string>()

/**
 * The runtime's check on chat's set for one turn: when it breaks the trifecta, each egress tool
 * nothing answers stays on the list (the refusal is said, never a silent absence) but its handler
 * answers `{ error: 'trifecta_refused', … }` instead of running. Logged once per distinct set per
 * isolate. A tool that always asks a person answers it (`approvedAlways`); one refused here asks
 * nobody (`refusingTool`).
 */
export function refuseChatTrifecta(tools: readonly Tool[], logger: Pick<Logger, 'error'>): Tool[] {
  const result = trifecta(surfaceToolSet(tools, 'chat').map(realTool))
  if (!result.violated) return [...tools]
  const signature = `${result.readers.join(',')}|${result.egress.join(',')}`
  if (!loggedChatSets.has(signature)) {
    if (loggedChatSets.size > 100) loggedChatSets.clear()
    loggedChatSets.add(signature)
    logger.error(
      { trifecta: result },
      'chat: refused tools — the set holds organisation content and unanswered egress (the trifecta)'
    )
  }
  const refused = new Set(result.egress)
  return tools.map(tool =>
    refused.has(tool.name) && tool.handler
      ? refusingTool(tool, async () =>
          JSON.stringify({
            error: ERROR_CODES.trifectaRefused,
            tool: tool.name,
            message:
              `${tool.name} sends data out and nothing answers for it here (no approval, ` +
              "source rule or recorded acceptance), while chat also reads this organisation's " +
              'content, so it did not run.',
            hint: 'Do not call this tool again in this conversation; answer without it.',
          })
        )
      : tool
  )
}
