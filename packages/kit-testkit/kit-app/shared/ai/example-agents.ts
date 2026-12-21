// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/ai/example-agents.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's own agents that belong to no domain: their keys, as a unit, and their input/output
 * schemas. An agent usually belongs to a domain, its key and schemas in the domain's contracts (the
 * kit's three example agents are the `example-agents` domain: `pnpm examples add example-agents`
 * copies it in), so the list is empty in the kit, which is a working state. Their keys reach the
 * kit's builders the way any plugin's or domain's do: `../units.ts` puts this unit first in
 * `CONTRACT_UNITS`, which is why they lead `AGENT_KEYS`. `./agents.ts` publishes all of it,
 * through `../units.ts`.
 *
 * A leaf: `../units.ts` imports it, so it imports nothing but zod — no composer, and, as for any
 * unit, nothing derived from the kit's registry.
 */

/**
 * Stable identifier for each of these agents. Append LAST; delete a line with its agent. Each one's
 * definition is a `CORE_AGENTS` entry in the server's agent registry.
 */
export const CORE_AGENT_KEYS = [] as const

/**
 * These agents as a contract unit; `app` is the reserved id for the app's own lists. Each one
 * runs with the prompt of its own key (`AGENT_PROMPTS` in the server's agent registry), so
 * the prompt keys are the agent keys.
 */
export const exampleAgentsUnit = {
  id: 'app',
  agentKeys: CORE_AGENT_KEYS,
  promptKeys: CORE_AGENT_KEYS,
} as const
