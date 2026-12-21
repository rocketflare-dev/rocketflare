/**
 * The agent target: one case → one real agent run, IN-PROCESS, through the real runtime —
 * `enqueueRun` (the row, validated input), then the three Workflow step bodies inline (`claimStep` →
 * `executeRun` → `finishStep`) exactly as `AgentRunWorkflow` calls them, over the test platform.
 * `executeRun` throws only to ask for a step retry, so it is retried here up to the same limit the
 * Workflow gives it (`EXECUTE_RETRIES`).
 *
 * A run that PARKS on a person (`ask_human`, an approval) cannot be answered by an eval: the final
 * `finishStep` settles it `cancelled`, the output is null, and the judges score it as the miss it
 * is. The transcript is built from `agent_run_events`, the same rows the run page and the AG-UI
 * projection read.
 */

import {
  type AgentDirectory,
  type AnyAgentDefinition,
  agentOf,
} from '@rocketflare/kit-agents/definition'
import { enqueueRun, getRun } from '@rocketflare/kit-agents/runs/internal/runs'
import { listDecisions } from '@rocketflare/kit-agents/runtime/internal/decisions'
import {
  claimStep,
  EXECUTE_RETRIES,
  type ExecuteOutcome,
  executeRun,
  finishStep,
} from '@rocketflare/kit-agents/runtime/internal/runtime'
import { agentRunEvents } from '@rocketflare/kit-agents/schema'
import { getPrompt } from '@rocketflare/kit-ai/prompts/internal/registry'
import type { EvalCase } from '@rocketflare/kit-contracts/ai/evals'
import { decisionAnswerLabel } from '@rocketflare/kit-contracts/ai/internal/decisions'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { withEvalScope } from '@rocketflare/kit-core/observability/internal/context'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, asc, eq } from 'drizzle-orm'
import { createHarness, type Harness, type JsonValue } from 'vitest-evals'
import { type CaseWorld, caseWorld } from './fixtures'
import type { RecordedDecisions } from './scoring'
import { promptHash, tenantSpend } from './spend'
import { transcriptFromRunEvents } from './transcript'

export interface AgentHarnessOptions {
  /**
   * Seed the case's tenant before the run and answer the agent's INPUT (default: `evalCase.input`
   * as it is) — for an agent whose input names rows (a deal id) that must first exist in the case's
   * own tenant.
   */
  prepare?: (world: CaseWorld, evalCase: EvalCase) => Promise<unknown>
  /**
   * Read what the run left behind, once it settled, into `artifacts.observed` — for an agent whose
   * verdict is a row rather than its output (one that parks on a person has no output at all).
   */
  observe?: (world: CaseWorld, evalCase: EvalCase, input: unknown) => Promise<JsonValue>
}

/**
 * `agents` is the directory to run against: by default the app's, as its agents unit carries it
 * (every unit's agents and `CORE_AGENTS`), read when a case runs; a suite may hand in its own.
 */
export function agentHarness(
  agentKey: AgentKey,
  directory?: AgentDirectory<AnyAgentDefinition>,
  options: AgentHarnessOptions = {}
): Harness<EvalCase, JsonValue | undefined> {
  return createHarness<EvalCase, JsonValue | undefined>({
    name: `rocketflare-agent:${agentKey}`,
    run: async ({ input: evalCase }) => {
      // Imported here, not at the top: the agents unit's module graph is the app's runtime, which a
      // suite handing in its own directory (and a test of this harness) never loads.
      const agents =
        directory ?? (await import('@rocketflare/kit-agents/unit')).agentDirectoryOf(testHost.units)
      const agent = agentOf(agents, agentKey)
      const world = await caseWorld(evalCase, [agent.meta.promptKey])
      const logger = loggerFor(world.cfg, { eval: evalCase.id })
      const input = options.prepare ? await options.prepare(world, evalCase) : evalCase.input
      const started = Date.now()
      // One platform for the run, as the Workflow builds one per `run()` and shares it.
      const platform = testPlatform(world.env)
      const runId = await withEvalScope(async () => {
        const { run } = await enqueueRun(world.db, world.cfg, platform.runs, {
          agents,
          units: testHost.units,
          tenantId: world.tenantId,
          agentKey,
          input,
          userId: world.userId,
        })
        const params = { runId: run.id, tenantId: world.tenantId }
        let outcome: ExecuteOutcome | undefined
        const roles = roleMatrixOf(testHost.units)
        if (await claimStep(world.db, platform, logger, params, { roles })) {
          for (let attempt = 0; attempt <= EXECUTE_RETRIES && !outcome; attempt++) {
            try {
              outcome = await executeRun(world.db, world.cfg, world.env, logger, params, {
                platform,
                agents,
                units: testHost.units,
                contracts: testHost.contracts,
                round: 0,
              })
            } catch (err) {
              if (attempt === EXECUTE_RETRIES) throw err
            }
          }
        }
        await finishStep(world.db, platform, logger, params, outcome, { cfg: world.cfg, roles })
        return run.id
      })
      const totalMs = Date.now() - started

      const row = await getRun(world.db, world.tenantId, runId)
      if (!row) throw new Error(`agent run ${runId} vanished`)
      if (row.status === 'failed') throw new Error(`agent run failed: ${row.error ?? 'no reason'}`)
      const events = await world.db
        .select({ type: agentRunEvents.type, data: agentRunEvents.data })
        .from(agentRunEvents)
        .where(and(eq(agentRunEvents.tenantId, world.tenantId), eq(agentRunEvents.runId, runId)))
        .orderBy(asc(agentRunEvents.seq))
      const output = (row.output ?? undefined) as JsonValue | undefined
      const transcript = transcriptFromRunEvents(events, row.input, output, row.error)
      // The TEMPLATE (override or default), not the interpolated text: every case has its own
      // tenant name, and "which prompt ran" must hash the same across cases.
      // Every `ctx.decide` answer, keyed for `DecisionJudge` — read from the table, not a model.
      const decisions: RecordedDecisions = {}
      for (const d of await listDecisions(world.db, world.tenantId, runId)) {
        decisions[d.key] = Object.fromEntries(
          Object.entries(d.answers).map(([id, a]) => [
            id,
            {
              type: a.type,
              label: decisionAnswerLabel(a),
              confidence: a.confidence,
              ...(a.noul !== undefined && { noul: a.noul }),
              ...(a.probabilities && { probabilities: a.probabilities }),
            },
          ])
        )
      }
      const prompt = (
        await getPrompt(world.db, testHost.units, world.tenantId, agent.meta.promptKey as 'chat')
      ).effectiveText
      return {
        output,
        events: transcript.events,
        usage: {
          toolCalls: transcript.toolCalls.length,
          ...(await tenantSpend(world.db, world.tenantId)),
        },
        timings: { totalMs },
        artifacts: {
          retrieved: transcript.retrieved,
          status: row.status,
          runId,
          promptKey: agent.meta.promptKey,
          promptHash: promptHash(prompt),
          decisions: decisions as unknown as JsonValue,
          ...(options.observe && { observed: await options.observe(world, evalCase, input) }),
        },
      }
    },
  })
}
