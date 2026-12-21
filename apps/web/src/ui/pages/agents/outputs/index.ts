/**
 * Output registry keyed by `agentKey`, the twin of `forms/`: the run page's typed view of a
 * settled run's output (`AgentOutput`, kit-ui's `components/agents/outputs/types`).
 *
 * **An agent's output view is its unit's**: a domain or a plugin supplies one per agent through
 * its UI half's `agentOutputs` (the kit's `example-agents` domain shows how: `pnpm examples add
 * example-agents`), merged in below. `AGENT_OUTPUTS` is for an agent the app registers in
 * `CORE_AGENTS` (`api/services/agents/registry.ts`) rather than in a domain: one entry here, its
 * component from a lazy module. Hard-coding `agentKey === '…'` inside one component is the shape
 * that makes an app's next agent a diff against core code rather than an entry beside the others.
 *
 * An agent with no entry gets the raw JSON view, which is a real answer rather than an apology: the
 * output is a validated object and reading it is sometimes the whole point.
 */
import type { AgentOutput } from '@rocketflare/kit-ui/components/agents/outputs/types'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { kitUi } from '@/ui/kit'

const AGENT_OUTPUTS: Partial<Record<AgentKey, AgentOutput>> = {}

/** The app's entries plus every unit's (the app's assembly, `ui/kit.ts`). */
const ALL_OUTPUTS: Partial<Record<AgentKey, AgentOutput>> = {
  ...AGENT_OUTPUTS,
  ...(Object.assign({}, ...kitUi.units.map(u => u.agentOutputs ?? {})) as Partial<
    Record<AgentKey, AgentOutput>
  >),
}

/** `undefined` means "no typed view" — the caller renders the JSON. */
export function outputFor(agentKey: string): AgentOutput | undefined {
  return ALL_OUTPUTS[agentKey as AgentKey]
}

export type {
  AgentOutput,
  AgentOutputProps,
} from '@rocketflare/kit-ui/components/agents/outputs/types'
