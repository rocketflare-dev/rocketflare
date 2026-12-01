/**
 * `createAgentRunWorkflow(host)` — the class factory behind the ONE Workflow class, bound as
 * `AGENT_RUN_WORKFLOW`, and the Cloudflare adapter for the run-engine seam. The run itself —
 * claim, `execute#N`, `resume#N`, `expire#N`, finish, and every rule about them — is `runAgentRun`
 * in `agent-run-body.ts`, written against the neutral `Step` (`src/platform/types.ts`); this file
 * turns a `WorkflowStep` into one and hands the body the config and platform the app's host builds
 * once per `run()`. The starting side (`create`, `get` → `status` / `terminate` / `sendEvent`) is
 * `platform.runs` (`src/platform/cloudflare/runs.ts`).
 *
 * `src/worker.ts` declares the class: `export class AgentRunWorkflow extends
 * createAgentRunWorkflow(host) {}` — a CLASS declaration under the toml's `class_name`, never
 * `export const`, so the generated binding type stays `Workflow<AgentRunParams>`. Never exported
 * from `api/index.ts`.
 */

import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowSleepDuration,
  type WorkflowStep,
  type WorkflowStepConfig,
} from 'cloudflare:workers'
import { MAX_INTERRUPT_ROUNDS } from '@rocketflare/shared/ai/agents'
import type { RegisteredBindings } from '@rocketflare/shared/kit/registry'
import type { EnvHost } from '../../platform/host'
import type { Step, StepOptions } from '../../platform/types'
import type { AgentRunParams } from '../services/agents/runs'
import type { ExecuteOutcome } from '../services/agents/runtime'
import { runAgentRun } from './agent-run-body'

export { withStepDatabase } from './agent-run-body'

/**
 * A `WorkflowStep` as the neutral `Step`. The casts are the platform's own constraints, not ours:
 * `step.do` wants an `Rpc.Serializable` result (the body returns small plain objects, which is
 * what the constraint protects) and its durations are template-literal types a `Duration` matches
 * at runtime. `isControlFlow` is absent: Workflows never throws to steer a run, and it buffers an
 * event that arrives before the wait, so `arrived` is never asked.
 */
export function cloudflareStep(step: WorkflowStep): Step {
  // Always called AS A METHOD of `step`: under `wrangler dev` (and in production) `step` is an RPC
  // stub, whose members are remote-method proxies with no `bind` / `call` — `step.do.bind(step)`
  // throws "The RPC receiver does not implement the method \"bind\"" on the first step.
  const doStep = step as unknown as {
    do(
      name: string,
      ...rest: [() => Promise<unknown>] | [WorkflowStepConfig, () => Promise<unknown>]
    ): Promise<unknown>
  }
  return {
    do: (<T>(name: string, ...rest: [() => Promise<T>] | [StepOptions, () => Promise<T>]) =>
      (rest.length === 1
        ? doStep.do(name, rest[0])
        : doStep.do(name, rest[0] as WorkflowStepConfig, rest[1])) as Promise<T>) as Step['do'],
    waitForEvent: (name, options) =>
      step.waitForEvent(name, {
        type: options.type,
        ...(options.timeout !== undefined
          ? { timeout: options.timeout as WorkflowSleepDuration }
          : {}),
      }),
  }
}

/**
 * The Workflow class over the app's host. Each `run()` builds the invocation's config and platform
 * once (`host.config`, `host.platform`) and shares them across the run's steps; nothing is cached
 * across calls.
 */
export function createAgentRunWorkflow<E extends RegisteredBindings>(host: EnvHost<E>) {
  return class AgentRunWorkflow extends WorkflowEntrypoint<E, AgentRunParams> {
    /**
     * The runaway guard's round count. An instance field so the test can lower it: the behaviour
     * under test is what happens AT the cap, and 32 rounds of real queries is latency-bound on a
     * slow link (30 s on a real Neon branch). Nothing else sets it.
     */
    maxInterruptRounds: number = MAX_INTERRUPT_ROUNDS

    async run(event: WorkflowEvent<AgentRunParams>, step: WorkflowStep): Promise<ExecuteOutcome> {
      const config = host.config(this.env)
      return runAgentRun(event.payload, cloudflareStep(step), {
        env: this.env,
        config,
        platform: host.platform(this.env, config),
        maxInterruptRounds: this.maxInterruptRounds,
      })
    }
  }
}
