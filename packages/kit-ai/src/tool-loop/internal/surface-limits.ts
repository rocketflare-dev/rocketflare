/**
 * An organisation's autonomy limits on the surfaces with no agent behind them: chat and the MCP
 * server (`autonomy_limits`, docs/CONCEPTS.md §9 "An organisation may tighten a tier").
 *
 * An agent run honours a limit by asking a person (`approve`) or refusing the loop (`suggest`,
 * `tightenTools` / `admitAgentTools` in `./governance.ts`). Chat and MCP have no agent, so
 * only a UNIT's limit (`scope: 'domain'`, `core` included) reaches them, applied to the tools that
 * unit contributes; an agent's own limit has nothing to apply to there. MCP cannot ask a person
 * (an MCP client acts as the person, one stateless request per call); chat can, with a card, but
 * only for a tool that asks on every call. So a tool of a limited unit that writes or may send
 * data out is REFUSED at call time, nothing run and nobody asked — except, in chat under
 * `approve`, a tool that always asks a person (`approvedAlways`), which already meets the limit:
 *
 * - chat: the handler answers `{ error: 'autonomy_limited', … }`, a result the model reads and
 *   can explain to the person, like every other tool dead end;
 * - MCP: the handler throws a 403 `autonomy_limited`, which the server answers as a tool error
 *   (`isError`), logged in `mcp_tool_calls` with that code.
 *
 * A gated tool its author offers on MCP (`mcp.withoutApproval`) is refused there under either limit:
 * the connected app's own question is not this organisation's approval.
 *
 * The tool stays on the list so the refusal is said, never a silent absence. A read-only tool is
 * never touched: `suggest` and `approve` both leave reads alone.
 */
import { lowerAutonomy, type MaxAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  forgetForRequest,
  invocationKey,
  rememberForRequest,
} from '@rocketflare/kit-core/db/internal/request-memo'
import { ForbiddenError } from '@rocketflare/kit-core/http/errors'
import { and, eq } from 'drizzle-orm'
import type { AiInferenceDatabase } from '../../models/internal/database'
import { autonomyLimits } from '../../schema'
import type { Tool } from '../agent-loop'
import { judgeEgressCall } from './egress-guard'
import { acts, approvedAlways, refusingTool } from './governance'
import { hasApprovalGate, realTool } from './surfaces'

/** The surfaces a unit's limit is applied to here (an agent run applies its own). */
export type LimitedSurface = 'chat' | 'mcp'

const limitsKey = (tenantId: string) => invocationKey(tenantId, 'autonomy-limits:domain')

/**
 * This organisation's unit limits (`scope: 'domain'`), by unit id. One read per invocation (the
 * invocation cache, `<tenantId>:kit:autonomy-limits:domain`): MCP reads it with the member, and the
 * tool list's read is then free. Every write to `autonomy_limits` forgets it
 * ({@link forgetUnitAutonomyLimits}).
 */
export function unitAutonomyLimits(
  db: AiInferenceDatabase,
  tenantId: string
): Promise<Map<string, MaxAutonomy>> {
  return rememberForRequest(db, limitsKey(tenantId), async () => {
    const rows = await db
      .select({ key: autonomyLimits.key, maxAutonomy: autonomyLimits.maxAutonomy })
      .from(autonomyLimits)
      .where(and(eq(autonomyLimits.tenantId, tenantId), eq(autonomyLimits.scope, 'domain')))
    const out = new Map<string, MaxAutonomy>()
    for (const row of rows) {
      const low = lowerAutonomy(out.get(row.key), row.maxAutonomy)
      if (low) out.set(row.key, low)
    }
    return out
  })
}

/** Forget what {@link unitAutonomyLimits} remembered: every write to `autonomy_limits` calls it. */
export function forgetUnitAutonomyLimits(db: object, tenantId: string): void {
  forgetForRequest(db, limitsKey(tenantId))
}

/** What the model (chat) or the client (MCP) is told about one refused call. */
export function autonomyLimitedMessage(
  tool: string,
  unit: string,
  limit: MaxAutonomy,
  surface: LimitedSurface,
  /** It asks a person on every call, so chat may run it under `approve`. */
  asks = false
): string {
  const cannot =
    surface === 'chat'
      ? `${tool} does not ask for it on every call`
      : 'a connected app cannot ask for it'
  return limit === 'approve'
    ? `This organisation requires a person's approval before ${unit} tools that make changes or ` +
        `send data out run, and ${cannot}, so ${tool} did not run. ` +
        (asks
          ? "Ask for it in the app's chat, where a person can approve it."
          : 'Start the work from an agent in the app, where a person can approve it.')
    : `This organisation lets ${unit} tools only read and suggest: ${tool} makes changes or ` +
        'sends data out, so it did not run. Describe what you would do instead.'
}

/**
 * May a unit's limit refuse `tool` here: it acts, or its author has it ask a person, which on MCP
 * nobody would (`mcp.withoutApproval`)?
 */
export const mayBeLimited = (tool: Tool) => acts(tool) || hasApprovalGate(tool)

/**
 * `tools` as the organisation's unit limits let them run on `surface`: every tool with a handler
 * that {@link mayBeLimited}, contributed by a unit with a limit, refuses instead of running. No
 * limits returns the list unchanged.
 */
export function limitSurfaceTools(
  tools: readonly Tool[],
  ownerOf: (tool: Tool) => string,
  limits: ReadonlyMap<string, MaxAutonomy>,
  surface: LimitedSurface
): Tool[] {
  if (limits.size === 0) return [...tools]
  return tools.map(offered => {
    const unit = ownerOf(offered)
    const limit = limits.get(unit)
    const tool = realTool(offered)
    if (!limit || !tool.handler || !mayBeLimited(tool)) return offered
    if (surface === 'chat' && limit === 'approve' && approvedAlways(tool)) return offered
    const message = autonomyLimitedMessage(tool.name, unit, limit, surface, approvedAlways(tool))
    const details = { tool: tool.name, unit, maxAutonomy: limit }
    return refusingTool(tool, async () => {
      if (surface === 'mcp') {
        throw new ForbiddenError(message, ERROR_CODES.autonomyLimited, details)
      }
      return JSON.stringify({
        error: ERROR_CODES.autonomyLimited,
        ...details,
        message,
        hint: 'Do not call this tool again in this conversation; tell the person why it did not run.',
      })
    })
  })
}

/**
 * A tool's source rule on the MCP server (`Tool.egressGuard`). An MCP request is stateless and its
 * client's model typed every argument: there is no transcript of ours to find the URL in, and no
 * person to ask. So every call of a guarded tool is judged with no source at all and refused as a
 * 403 `egress_refused` tool error (`isError`) — saying why — its handler never run.
 */
export function guardMcpEgress(tools: readonly Tool[]): Tool[] {
  return tools.map(offered => {
    const tool = realTool(offered)
    if (!tool.egressGuard || !tool.handler) return offered
    return {
      ...tool,
      handler: async input => {
        const verdict = judgeEgressCall(tool, input, () => new Set())
        const message = verdict.ok
          ? `${tool.name} cannot be called through a connected app.`
          : `${verdict.message} A connected app's URLs cannot be traced to a person or a search ` +
            'result here, so this tool only runs in chat or an agent in the app.'
        throw new ForbiddenError(message, ERROR_CODES.egressRefused, {
          tool: tool.name,
          reason: verdict.ok ? 'unsourced' : verdict.reason,
          url: verdict.url,
        })
      },
    }
  })
}
