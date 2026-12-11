/**
 * `createAgentRunWorkflow(host)` — the class factory behind the ONE Workflow class, bound as
 * `AGENT_RUN_WORKFLOW`, and the Cloudflare adapter for the run-engine seam. The run itself —
 * claim, `execute#N`, `resume#N`, `expire#N`, finish, and every rule about them — is `runAgentRun`
 * in `agent-run-body.ts`, written against the neutral `Step` (`src/platform/types.ts`); this file
 * turns a `WorkflowStep` into one and hands the body the config and platform the app's host builds
 * once per `run()`. The starting side (`create`, `get` → `status` / `terminate` / `sendEvent`) is
 * `platform.runs` (`runs.ts`). The body is imported on the first `run()` in an isolate: the class
 * must exist at Worker startup (Cloudflare resolves `class_name` then), its engine need not (CONCEPTS
 * §10, "Worker startup").
 *
 * `src/worker.ts` declares the class: `export class AgentRunWorkflow extends
 * createAgentRunWorkflow(host) {}` — a CLASS declaration under the toml's `class_name`, never
 * `export const`, so the generated binding type stays `Workflow<AgentRunParams>`. Never exported
 * from `api/index.ts`.
 */

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { AgentRunParams } from '@rocketflare/kit-agents/runs/internal/runs'
import type { ExecuteOutcome } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { MAX_INTERRUPT_ROUNDS } from '@rocketflare/kit-contracts/registry/agents'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import { cloudflareStep } from './step'

/**
 * What a run's Workflow instance is created with (`event.payload`): the run's id, tenant and
 * agent. An app that overrides `run()` on its subclass types the event with it.
 */
export type { AgentRunParams }

/**
 * The Workflow class over the app's host. Each `run()` builds the invocation's config and platform
 * once (`host.config`, `host.platform`) and shares them across the run's steps; nothing is cached
 * across calls.
 */
export function createAgentRunWorkflow<E extends RegisteredBindings>(host: EnvHost<E> & CoreHost) {
  return class AgentRunWorkflow extends WorkflowEntrypoint<E, AgentRunParams> {
    /**
     * The runaway guard's round count. An instance field so the test can lower it: the behaviour
     * under test is what happens AT the cap, and 32 rounds of real queries is latency-bound on a
     * slow link (30 s on a real Neon branch). Nothing else sets it.
     */
    maxInterruptRounds: number = MAX_INTERRUPT_ROUNDS

    async run(event: WorkflowEvent<AgentRunParams>, step: WorkflowStep): Promise<ExecuteOutcome> {
      const config = host.config(this.env)
      const { runAgentRun } = await import(
        '@rocketflare/kit-agents/runtime/internal/agent-run-body'
      )
      return runAgentRun(event.payload, cloudflareStep(step), {
        env: this.env,
        openDatabase: () => host.database(this.env, config),
        config,
        platform: host.platform(this.env, config),
        units: host.units,
        contracts: host.contracts,
        maxInterruptRounds: this.maxInterruptRounds,
      })
    }
  }
}
