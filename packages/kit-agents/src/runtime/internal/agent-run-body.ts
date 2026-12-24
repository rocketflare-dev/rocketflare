/**
 * The agent run's durable body — written against the neutral `Step`
 * (`@rocketflare/kit-core/platform/types`), so any run engine can drive it: Cloudflare Workflows
 * adapts its `WorkflowStep` in `@rocketflare/kit-platform-cloudflare/agent-run`
 * (`AgentRunWorkflow`, the class `worker.ts` exports), and another runtime's run engine calls the
 * same function. The instance id starts as the run id (`enqueueRun` creates it after the
 * `agent_runs` row exists) and becomes `<runId>-r1`, `-r2`… if a park has to be restarted on a lost
 * instance (`nudgeOrRestartInstance`). The steps — the engine checkpoints between them:
 *   claim       → `claimRun` (row is the gate; a cancelled-while-queued run exits here)
 *   execute#N   → the whole tool loop INSIDE one step (`retries: 2`, `timeout: 10 minutes`); the
 *                 runtime rethrows only faults a retry can fix, and the retry re-claims through the
 *                 same row. `awaiting_input` back means a person now owes the run an answer
 *   resume#N    → `step.waitForEvent(AGENT_RESUME_EVENT)` — the durable park. The
 *                 resolve route flips the row `awaiting_input → running` and THEN wakes us, so the
 *                 next `execute#N+1` re-enters `run()` from the top and finds the answer as a row
 *   expire#N    → nobody answered inside `AGENT_INTERRUPT_TIMEOUT`: settle `cancelled`, `error` NULL
 *   finish      → backstop settle + final nudge, then the settle is announced
 *                 (`kit.agent-run.settled`, `announceRunSettled` — once per run, keyed on its id,
 *                 so a retried `finish` or a restarted instance announces nothing new; a failure
 *                 to announce is logged, never the run's). A run settled before its claim (a
 *                 cancel while queued) is announced by the `claim` step that finds it so.
 * **Every step name carries its round.** A step name is its identity to the platform: a fixed
 * `'execute'` called twice replays the first call's result, and the bug reads as "the agent ignored
 * my approval". `MAX_INTERRUPT_ROUNDS` bounds the loop — a correctness guard, not a capacity one
 * (Workflows allows 10,000 steps an instance; 32 rounds is two steps each).
 * The loop body is un-step-shaped on purpose, and that is now a settled decision rather than a gap:
 * one `step.do` per model turn was investigated and rejected (`docs/CONCEPTS.md` §9 Known gaps has
 * the evidence). Short version — steps do not nest, so per-turn steps need `run()` to move outside
 * `step.do`, and the engine replays everything outside a step, which would double the
 * `agent_run_events` timeline unless every emit and tool call got its own step. Meanwhile wall clock
 * per step is ours to set (the 10 minutes below is policy, raise it if a run needs longer), CPU per
 * step excludes I/O and goes to 300 s via `[limits] cpu_ms`, and a retry resumes from the run's
 * records instead of redoing work: the checkpoint, and the turn journal (`agent_run_turns` — each
 * model turn and tool result, so a retry neither re-bills a turn nor re-runs a finished tool).
 * Each step opens its OWN DB client (`deps.openDatabase`, either driver) and closes it in `finally`;
 * Hyperdrive or Neon is the pool.
 */

import {
  AGENT_RESUME_EVENT,
  MAX_INTERRUPT_ROUNDS,
} from '@rocketflare/kit-contracts/registry/agents'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import {
  type DatabaseHandle,
  type DatabaseSchema,
  type SchemaDatabase,
  tenantDatabase,
} from '@rocketflare/kit-core/db/client'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { Duration, Step } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import type { AgentsConfig } from '../../config'
import type { AgentDirectory, AnyAgentDefinition } from '../../definition'
import { type AgentRunParams, getRun } from '../../runs/internal/runs'
import { announceRunSettled } from '../../runs/internal/settled'
import { agentDirectoryOf } from '../../unit'
import {
  claimStep,
  EXECUTE_RETRIES,
  type ExecuteOutcome,
  executeRun,
  finishStep,
  type RunPlatform,
} from './runtime'

/**
 * One DB client per step, closed whatever happens (rule: `.claude/rules/kit/cloudflare.md`). `fn` is
 * handed the database `open` returns, typed as it is: the app's, for `deps.openDatabase`.
 */
export async function withStepDatabase<S extends DatabaseSchema, T>(
  open: () => DatabaseHandle<S>,
  fn: (db: SchemaDatabase<S>) => Promise<T>
): Promise<T> {
  const handle = open()
  try {
    return await fn(handle.db)
  } finally {
    await handle.close()
  }
}

export interface AgentRunDeps {
  /**
   * The invocation's bindings: what the agent is handed as `ctx.env`. Never read for a capability
   * — those come from `platform`.
   */
  env: RegisteredBindings
  /**
   * Opens one database handle (the app's `kit.database` over this invocation's bindings and
   * config); each step opens its own and closes it (`withStepDatabase`).
   */
  openDatabase: () => DatabaseHandle
  /** The invocation's validated config, built once per `run()` by the engine's adapter. */
  config: AgentsConfig
  /**
   * The app's agents. Default: the directory the agents unit in `units` carries
   * (`agentDirectoryOf`); a list with no agents unit throws `AgentDirectoryMissingError`.
   */
  agents?: AgentDirectory<AnyAgentDefinition>
  /**
   * The run's platform, built once per `run()` call by the engine's adapter (the app's host) and
   * shared by its steps: `realtime` takes each step's nudges, `ai` answers the agent's models when
   * no keyed provider does, `runs` starts and wakes other runs, `versionId` is recorded on the row.
   * Required: a caller without one passes a platform whose members are `null`.
   */
  platform: RunPlatform
  /**
   * The app's units (`host.units`): who hears the run's settle (`kit.agent-run.settled`).
   * Required: a caller with none passes `[]`, and the settle is announced to nobody.
   */
  units: readonly CoreUnit[]
  /** The app's contracts (`kit.contracts`), beside `units`. */
  contracts: KitContracts
  /**
   * The runaway guard's round count. Overridable so a test can lower it: the behaviour under test
   * is what happens AT the cap, and 32 rounds of real queries is latency-bound on a slow link.
   */
  maxInterruptRounds?: number
}

export async function runAgentRun(
  params: AgentRunParams,
  step: Step,
  {
    env,
    openDatabase: open,
    config: cfg,
    platform,
    units,
    contracts,
    // After `units`: a default reads the bindings to its left, and only those.
    agents = agentDirectoryOf(units),
    maxInterruptRounds = MAX_INTERRUPT_ROUNDS,
  }: AgentRunDeps
): Promise<ExecuteOutcome> {
  // Every step works in the run's organisation: Postgres answers it with those rows only.
  const openDatabase = () => {
    const handle = open()
    return { ...handle, db: tenantDatabase(handle.db, params.tenantId) }
  }
  const logger = loggerFor(
    cfg,
    { handler: 'workflow', workflow: 'agent-run', ...params },
    platform.telemetry
  )
  const settled = { jobs: platform.jobs, units, logger }
  // The app's role matrix: who hears the run's subject change at the claim and the finish.
  const roles = roleMatrixOf(units)

  const claimed = await step.do('claim', () =>
    withStepDatabase(openDatabase, async db => {
      const ok = await claimStep(db, platform, logger, params, { cfg, roles })
      // Not claimable: settled before it ran (a cancel while queued) — or gone, which announces
      // nothing. Inside the step, so a replayed claim does not announce again.
      if (!ok) await announceRunSettled(db, settled, params)
      return ok
    })
  )
  if (!claimed) return { runId: params.runId, status: 'skipped' }

  let outcome: ExecuteOutcome | undefined
  // One round per human decision: `execute#N` runs the agent, `resume#N` parks the INSTANCE on
  // the answer. The `#N` is not decoration — a step name is its identity, so a second
  // `step.do('execute')` would hand back the FIRST one's cached result and the run would look
  // like it had ignored the approval.
  for (let round = 0; ; round++) {
    try {
      outcome = await step.do(
        `execute#${round}`,
        {
          retries: { limit: EXECUTE_RETRIES, delay: '10 seconds', backoff: 'exponential' },
          timeout: '10 minutes',
        },
        () =>
          withStepDatabase(openDatabase, db =>
            executeRun(db, cfg, env, logger, params, { agents, platform, units, contracts, round })
          )
      )
    } catch (err) {
      if (step.isControlFlow?.(err)) throw err
      // Past its retries (or a fault outside the runtime's classification): finish settles the
      // row. `outcome` is cleared deliberately — carrying a PREVIOUS round's `awaiting_input`
      // into the fall-through would tell `finish` the run is parked when it is not.
      logger.error({ err }, 'agent-run: execute step failed')
      outcome = undefined
      break
    }

    if (outcome.status !== 'awaiting_input') break

    if (round >= maxInterruptRounds) {
      // A correctness guard, not a capacity one: an agent that asks the same question every
      // round would otherwise grow step state without bound inside one instance. The row is
      // parked here, and `finish` reads `status: 'failed'` in this outcome as "abandoned" —
      // failed with a sentence, not cancelled, because a runaway agent is a bug.
      outcome = {
        runId: params.runId,
        status: 'failed',
        errorCode: 'agent_interrupt_rounds_exceeded',
      }
      break
    }

    try {
      // The payload is ignored on purpose: the answer is already a row, written by the resolve
      // route before it woke us, and re-entering `execute` reads it. The event is
      // a nudge. `AGENT_RESUME_EVENT` is a constant with no `.` in it: Workflows rejects one
      // (`workflow.invalid_event_type`), and the body stays portable to engines that would not.
      await step.waitForEvent(`resume#${round}`, {
        type: AGENT_RESUME_EVENT,
        // `[vars]`, so a string: the engine parses it, and `Duration` is a template-literal type
        // no runtime value can satisfy structurally. A bad duration is a failure on the first
        // park, which is what `.dev.vars.example` documents.
        timeout: cfg.AGENT_INTERRUPT_TIMEOUT as Duration,
        // An engine that drops an event nobody waits on (OpenWorkflow) asks this first: the
        // resolve route flips the row `awaiting_input → running` BEFORE it sends, so a row that
        // has already left `awaiting_input` means the answer landed while we were getting here.
        arrived: () =>
          withStepDatabase(openDatabase, async db => {
            const row = await getRun(db, params.tenantId, params.runId)
            return row?.status !== 'awaiting_input'
          }),
      })
    } catch (err) {
      // A park on an engine that suspends by throwing (OpenWorkflow) is not a timeout.
      if (step.isControlFlow?.(err)) throw err
      // Nobody answered inside `AGENT_INTERRUPT_TIMEOUT`. `finishStep`'s expiry arm settles the
      // parked row `cancelled` with `error` NULL — a cancel is a status, not a message.
      logger.info({ err, round }, 'agent-run: nobody answered, expiring the park')
      outcome = await step.do(`expire#${round}`, () =>
        withStepDatabase(openDatabase, db =>
          finishStep(db, platform, logger, params, outcome, {
            roles,
            privacyOf: key => agents.get(key)?.meta.modelCall?.privacy,
            maxInterruptRounds,
          })
        )
      )
      break
    }
  }

  return step.do('finish', () =>
    withStepDatabase(openDatabase, async db => {
      const finished = await finishStep(db, platform, logger, params, outcome, {
        cfg,
        roles,
        privacyOf: key => agents.get(key)?.meta.modelCall?.privacy,
        maxInterruptRounds,
      })
      await announceRunSettled(db, settled, params)
      return finished
    })
  )
}
