/**
 * `WorkflowCtx` — a plugin's half of a durable multi-step run.
 *
 * **Unexercised.** No plugin registers a workflow step yet, so everything here is derived from
 * the core `AgentRunWorkflow` (`@rocketflare/kit-platform-cloudflare/agent-run`) rather than from a
 * plugin that needed it. It is deliberately minimal: what the core workflow demonstrably needs, and
 * nothing speculative beyond it. Widen it when a second workflow exists to widen it FOR, not
 * before.
 *
 * It exists at all because three of the rules below are things a plugin would otherwise get wrong
 * once, in production, in a way that reads as an application bug:
 *
 * 1. **A duplicate step name within one run throws, here, immediately.** To the platform a step
 *    name IS that step's identity, and a repeated one replays the first call's recorded result
 *    rather than running again. Reuse `'execute'` across an
 *    approval round and the second attempt silently returns the first one's answer, which reads
 *    exactly like "the agent ignored my approval". Carrying the round in the name (`execute#0`,
 *    `execute#1`) is the fix, and this guard is what makes forgetting it loud.
 * 2. **Each step gets a FRESH database client**, opened when the step body starts and closed when
 *    it ends, whatever happens. A client shared across steps is a client held open across a
 *    checkpoint — and across a park that may be days. `step` therefore HANDS `fn` the handle rather
 *    than letting a plugin capture one.
 * 3. **Everything is awaited.** A step has no `waitUntil`, so nudges are collected and settled
 *    before the step returns.
 *
 * A step's return value is CHECKPOINTED, so it has to survive a round trip: keep it a small plain
 * object (`{ id, status }`) — a row with a `Date` on it comes back as a string. It is also stored
 * by the platform outside the database's region: a step returns ids and statuses, and the content
 * it read or produced (a model's answer, an error's text, a person's data) goes to a row the next
 * step reads (`.claude/rules/kit/cloudflare.md`, "Queues, Workflows and Durable Objects").
 *
 * This file is the neutral half: `workflowCtxOn(step, invocation)` over the platform's `Step`
 * (`src/platform/types.ts`), with the invocation's config, platform and database opener handed
 * in. Adapting a Cloudflare `WorkflowStep` and building the invocation is the platform's
 * (`@rocketflare/kit-platform-cloudflare/step`), the way the app's host builds the agent run's, once
 * per `run()`.
 */

import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import { type DatabaseHandle, tenantDatabase } from '@rocketflare/kit-core/db/client'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import type { Duration, Step, StepOptions } from '@rocketflare/kit-core/platform/types'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { type StepRealtime, stepRealtime } from './realtime-step'
import type { Logger, PluginBindings, PluginContext, PluginPlatform, PluginUnits } from './types'

export type { StepOptions } from '@rocketflare/kit-core/platform/types'

/** What a step body is handed: the base context, with a client that belongs to THIS step. */
export interface StepCtx extends PluginContext {
  /** The step's own name, so a log line can say which one it came from. */
  name: string
  /** Nudges, collected and awaited before the step returns. */
  realtime: StepRealtime
}

export interface WorkflowCtx {
  config: AppConfig
  env: PluginBindings
  logger: Logger
  /** The run's capabilities, built once for this `run()` and shared by its steps. */
  platform: PluginPlatform
  /**
   * Run one durable step. The name must be unique within the run — see rule 1 above; a repeat
   * throws here rather than silently replaying.
   */
  step<T>(name: string, options: StepOptions, fn: (ctx: StepCtx) => Promise<T>): Promise<T>
  step<T>(name: string, fn: (ctx: StepCtx) => Promise<T>): Promise<T>
  /**
   * Park the instance until somebody sends this event, or the timeout expires.
   *
   * Two things bite here and neither is visible in a test. An event TYPE may contain only
   * `[A-Za-z0-9_-]` — a `.` is rejected with `workflow.invalid_event_type`, which first fires on a
   * real approval in production. And **instance retention, not the timeout, is the real bound on a
   * park**: 30 days on Paid, 3 on Free, after which the instance is gone and only a read-path
   * expiry plus a restart recover it.
   *
   * The payload is deliberately `unknown`: the core answer is that **the answer is a ROW**,
   * written before the instance was woken. A payload on the wire is a second source of truth that
   * can disagree with the audit row.
   */
  waitForEvent(name: string, options: { type: string; timeout?: Duration }): Promise<unknown>
}

/**
 * One run's invocation, as the engine's adapter builds it once per `run()`: the bindings handed
 * through to the plugin, the validated config, the platform, and how to open a database.
 */
interface WorkflowInvocation {
  env: PluginBindings
  config: AppConfig
  logger: Logger
  platform: PluginPlatform
  /** The app's units, as the run's host holds them (`kit.units`). */
  units: PluginUnits
  /** The app's contracts, as the run's host holds them (`kit.contracts`). */
  contracts: KitContracts
  /** A fresh handle; each step opens its own and closes it when the step ends. */
  openDatabase(): DatabaseHandle
  /**
   * Who the run acts as, handed to every step (`ctx.actor`). Absent: the system actor of `unit`.
   */
  actor?: Actor
  /**
   * The organisation the run works for (its row's or its params', never a guess): every step's `db`
   * is then scoped to it. Absent: the actor's, when it has one; else the steps get the owner's
   * handle and scope it themselves (`tenantDatabase`).
   */
  tenantId?: string
  /**
   * The unit whose Workflow this is (a plugin's id, a domain's): whose system actor the steps run
   * as when no `actor` is handed in, as a queued job with no stamp runs as its unit's. Absent too:
   * kit-core's. A step always carries an actor.
   */
  unit?: string
}

/** Thrown when a run reuses a step name — see rule 1. */
export class DuplicateStepNameError extends Error {
  constructor(name: string) {
    super(
      `Workflow step '${name}' has already run in this instance. A step name is its identity to ` +
        'the platform, so a repeat replays the first call’s recorded result instead of running ' +
        'again. Carry the round in the name (`sync#0`, `sync#1`), as the agent-run workflow does.'
    )
    this.name = 'DuplicateStepNameError'
  }
}

/**
 * Adapt a run's `Step` into the plugin surface.
 *
 * The name set lives in this closure rather than anywhere durable, on purpose: it catches a reused
 * name within ONE execution, which is where the mistake is written. A replay legitimately re-runs
 * the same names, and the platform's own cache is what answers those.
 */
export function workflowCtxOn(step: Step, invocation: WorkflowInvocation): WorkflowCtx {
  const { env, config, logger, platform, units, contracts } = invocation
  // This module dispatches a plugin's Workflow steps, so it is one of the places a system actor
  // is built (`permissions/internal/system-actor`).
  const actor = invocation.actor ?? systemActor(invocation.unit ?? KIT_UNIT_IDS.core)
  const tenantId = invocation.tenantId ?? ('tenantId' in actor ? actor.tenantId : null)
  const seen = new Set<string>()

  function run<T>(
    name: string,
    options: StepOptions | undefined,
    fn: (ctx: StepCtx) => Promise<T>
  ): Promise<T> {
    if (seen.has(name)) throw new DuplicateStepNameError(name)
    seen.add(name)
    const body = async () => {
      // One database client for one step, closed whatever happens.
      const handle = invocation.openDatabase()
      const db = tenantId ? tenantDatabase(handle.db, tenantId) : handle.db
      const stepLogger = logger.child({ step: name })
      const realtime = stepRealtime(platform.realtime, { db, platform, units, logger: stepLogger })
      try {
        return await fn({
          db,
          config,
          logger: stepLogger,
          env,
          platform,
          units,
          contracts,
          actor,
          name,
          realtime,
        })
      } finally {
        await realtime.settle()
        await handle.close()
      }
    }
    return options ? step.do(name, options, body) : step.do(name, body)
  }

  function stepFn<T>(
    name: string,
    a: StepOptions | ((ctx: StepCtx) => Promise<T>),
    b?: (ctx: StepCtx) => Promise<T>
  ): Promise<T> {
    return typeof a === 'function'
      ? run(name, undefined, a)
      : run(name, a, b as (ctx: StepCtx) => Promise<T>)
  }

  return {
    config,
    env,
    logger,
    platform,
    step: stepFn,
    waitForEvent: (name, options) => step.waitForEvent(name, options),
  }
}
