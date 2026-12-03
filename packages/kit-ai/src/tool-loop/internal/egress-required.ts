/**
 * `egress` at run time: a tool with no answer is REFUSED, never run and never silently dropped.
 *
 * The gate and `pnpm plugin check` already fail such a tool, so a kit, plugin or domain tool can
 * never reach this. It is here for what the gate never sees — a tool that arrives at run time (a
 * remote MCP server's tools), or one an app appends in `buildAgentTools` past a cast — and so
 * that the rule holds even where the gate was skipped. `buildAgentTools` calls it on the whole
 * list, so chat, every agent run and the MCP server refuse the same way.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { Tool } from '../agent-loop'

/** The plain question the answer is to; the same words as `.claude/rules/kit/tools.md`. */
export const EGRESS_QUESTION =
  'Can this tool send your data outside your organisation — by email, a webhook, a web request, or by publishing a page?'

/** One tool that was refused, and the unit that contributed it (`core` for the kit's own list). */
export interface UnansweredTool {
  tool: string
  unit: string
}

/** Thrown before anything ran: a tool on the list has no `egress` answer. Never retryable. */
export class ToolEgressUnansweredError extends Error {
  readonly code = ERROR_CODES.toolEgressUnanswered
  constructor(readonly tools: readonly UnansweredTool[]) {
    super(
      `Refused: ${tools.map(t => `the tool "${t.tool}" (${t.unit})`).join(', ')} ` +
        `${tools.length === 1 ? 'has' : 'have'} no \`egress\` answer. ${EGRESS_QUESTION} ` +
        'Set `egress: true` or `egress: false` on it from what its handler does — never default ' +
        'it to false (.claude/rules/kit/tools.md). Nothing ran.'
    )
    this.name = 'ToolEgressUnansweredError'
  }
}

/** The tools on `tools` with no boolean `egress`, each with the unit `ownerOf` names. */
export function unansweredEgress(
  tools: readonly Pick<Tool, 'name' | 'egress'>[],
  ownerOf: (tool: string) => string = () => 'core'
): UnansweredTool[] {
  return tools
    .filter(t => typeof t.egress !== 'boolean')
    .map(t => ({ tool: t.name, unit: ownerOf(t.name) }))
}

/** Throw {@link ToolEgressUnansweredError} when any tool on `tools` has no `egress` answer. */
export function refuseUnansweredEgress(
  tools: readonly Pick<Tool, 'name' | 'egress'>[],
  ownerOf?: (tool: string) => string
): void {
  const missing = unansweredEgress(tools, ownerOf)
  if (missing.length > 0) throw new ToolEgressUnansweredError(missing)
}
