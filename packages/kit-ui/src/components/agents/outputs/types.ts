/**
 * The per-agent OUTPUT contract, the twin of `../forms/types.ts`: what the run page's Output tab
 * renders a settled run's `output` with. An agent's `output` is validated by the runtime against
 * its own `outputSchema`, so each entry ships the SAME shared schema and parses before rendering —
 * a run written by an older build simply falls through to the raw JSON.
 *
 * The app keeps its own entries (`pages/agents/outputs`); a unit supplies one for each of its
 * agents through `UiPlugin.agentOutputs`. `Component` belongs in a lazy module, as a page does:
 * the host renders it inside a `Suspense`.
 *
 * `artifacts` is the zero-server-change FALLBACK, used only when the run's table rows are empty:
 * an agent that never called `ctx.artifact()` can still put its result on the Artifacts tab by
 * deriving one from the output it already returns.
 */
import type { AgentArtifact } from '@rocketflare/kit-contracts/ai/artifacts'
import type { ComponentType } from 'react'
import type { z } from 'zod'

export interface AgentOutputProps<Output = unknown> {
  output: Output
  runId: string
}

export interface AgentOutput<Output = unknown> {
  schema: z.ZodType<Output, unknown>
  Component: ComponentType<AgentOutputProps<Output>>
  /**
   * Artifacts derived from the output for an agent that declares none of its own. They are shaped
   * like table rows but never stored — `id` is synthesised from the run so React keys are stable.
   */
  artifacts?: (output: Output, runId: string) => AgentArtifact[]
}
