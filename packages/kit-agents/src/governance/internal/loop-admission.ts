/**
 * How a tool loop is admitted: the ONE construction of a {@link ToolLoopAdmission} that judges real
 * tools, used by the runtime for every run (`ctx.admission`) and by the plugin facade for an agent
 * context the runtime did not build.
 *
 * The second case exists because a plugin's own tests, and code that wraps a context, hand
 * `agentCtx` an object with no admission. Refusing it (`tool_loop_unadmitted`) is safe but breaks
 * them; admitting it unchecked would reopen the hole the admission closed. So the facade runs the
 * same judgement on it instead: the run it names, when there is one in this organisation, supplies
 * the agent's own ceiling and its audit facts; otherwise the strictest limit the organisation set
 * on any agent or unit applies. Either way the trifecta is refused and every call is audited.
 */

import type { AiInferenceDatabase } from '@rocketflare/kit-ai/models/internal/database'
import { autonomyLimits } from '@rocketflare/kit-ai/schema'
import { type ToolApproval, ToolLoopAdmission } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { admitAgentTools, tightenTools } from '@rocketflare/kit-ai/tool-loop/internal/governance'
import type { MaxAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import { lowerAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq } from 'drizzle-orm'
import type { AgentsConfig } from '../../config'
import type { AgentDirectory } from '../../definition'
import type { AgentsDatabase } from '../../internal/database'
import { agentRuns } from '../../schema'
import { auditedTools, type ToolAuditDeps } from '../audit'
import { tenantAutonomyFor } from '../autonomy-limits'

/**
 * A run's admission: before the first turn the loop's tools are refused above the lower of the
 * agent's `maxAutonomy` and the organisation's limit, or when they hold the trifecta; the tools it
 * runs record each call in the audit record and, under a limit, ask a person first.
 */
export function runLoopAdmission(
  meta: { key: string; maxAutonomy?: MaxAutonomy },
  tenantLimit: MaxAutonomy | undefined,
  toolAudit: ToolAuditDeps,
  logger: Pick<Logger, 'warn' | 'error'>
): ToolLoopAdmission {
  return new ToolLoopAdmission({
    admit: tools => {
      admitAgentTools(meta, tools, logger, tenantLimit)
    },
    auditTools: tools => tightenTools(auditedTools(tools, toolAudit), tenantLimit),
  })
}

/** What the facade reads off an agent context the runtime did not build. */
interface UnadmittedAgentContext {
  db: AgentsDatabase
  cfg: Partial<Pick<AgentsConfig, 'AGENT_AUDIT_FULL_ARGS'>>
  logger: Logger
  tenantId: string
  runId: string
  userId: string | null
  /** Who the context acts as, what its tool audit rows are written as (absent: none). */
  actor?: Actor
  approvals?: ReadonlyMap<string, ToolApproval>
}

/** The agent key the audit record shows for a loop that belongs to no run. */
export const OUTSIDE_RUN_AGENT_KEY = 'unknown'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The admission for a context the runtime did not build — never an open one. The run named by
 * `ctx.runId` in `ctx.tenantId`, when it exists, is judged exactly as the runtime judges it: its
 * agent's `maxAutonomy` and the organisation's limit on that agent. With no such run, the
 * strictest limit the organisation set anywhere applies and the audit rows carry
 * {@link OUTSIDE_RUN_AGENT_KEY}.
 */
export async function admissionOutsideRuntime(
  ctx: UnadmittedAgentContext,
  agents: AgentDirectory
): Promise<ToolLoopAdmission> {
  const run = UUID.test(ctx.runId)
    ? (
        await ctx.db
          .select({
            agentKey: agentRuns.agentKey,
            domain: agentRuns.domain,
            requestedByUserId: agentRuns.requestedByUserId,
          })
          .from(agentRuns)
          .where(and(eq(agentRuns.id, ctx.runId), eq(agentRuns.tenantId, ctx.tenantId)))
          .limit(1)
      )[0]
    : undefined
  const meta = run ? agents.get(run.agentKey)?.meta : undefined
  const agentKey = run?.agentKey ?? OUTSIDE_RUN_AGENT_KEY
  const tenantLimit = run
    ? await tenantAutonomyFor(ctx.db, agents, ctx.tenantId, run.agentKey)
    : await strictestTenantAutonomy(ctx.db, ctx.tenantId)
  ctx.logger.warn(
    { runId: ctx.runId, agentKey, runFound: Boolean(run) },
    'agent tool loop: the context carried no admission, so the plugin API judged its tools itself'
  )
  return runLoopAdmission(
    { key: agentKey, ...(meta?.maxAutonomy && { maxAutonomy: meta.maxAutonomy }) },
    tenantLimit,
    {
      db: ctx.db,
      tenantId: ctx.tenantId,
      runId: ctx.runId,
      agentKey,
      domain: run?.domain ?? (meta ? agents.unitOf(agentKey) : OUTSIDE_RUN_AGENT_KEY),
      actorUserId: run ? run.requestedByUserId : ctx.userId,
      actor: ctx.actor,
      approvals: ctx.approvals ?? new Map(),
      fullArgs: ctx.cfg.AGENT_AUDIT_FULL_ARGS === true,
      logger: ctx.logger,
    },
    ctx.logger
  )
}

/** The lowest autonomy limit the organisation set on any agent or unit; none = no ceiling. */
async function strictestTenantAutonomy(
  db: AiInferenceDatabase,
  tenantId: string
): Promise<MaxAutonomy | undefined> {
  const rows = await db
    .select({ maxAutonomy: autonomyLimits.maxAutonomy })
    .from(autonomyLimits)
    .where(eq(autonomyLimits.tenantId, tenantId))
  return rows.reduce<MaxAutonomy | undefined>(
    (low, r) => lowerAutonomy(low, r.maxAutonomy),
    undefined
  )
}
