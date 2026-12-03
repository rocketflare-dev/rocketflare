/**
 * The Cloudflare side of the neutral `Step` (`src/platform/types.ts`): a Workflows `WorkflowStep`
 * adapted, for the agent run's Workflow class (`api/workflows/agent-run.ts`) and for a plugin's
 * own Workflow (`workflowCtx`, the shell barrel `plugins/api/index.ts`). Here rather than beside
 * the agent run's class so a plugin's workflow keeps it when an app deletes the agents feature.
 */
import type { WorkflowSleepDuration, WorkflowStep, WorkflowStepConfig } from 'cloudflare:workers'
import type { Step, StepOptions } from '@rocketflare/kit-core/platform/types'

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
