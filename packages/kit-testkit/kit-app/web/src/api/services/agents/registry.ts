// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/services/agents/registry.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's agents: `AGENTS` maps every `AgentKey` to its definition (`definition.ts` says what a
 * definition is) — the example agents in `CORE_AGENTS` plus every installed unit's. App-owned:
 * adding an agent = a key in `@rocketflare/shared/ai/agents`, a file in `examples/` (its definition
 * and its prompt) and one entry in each list here. No migration.
 *
 * The kit never imports this file: a route, a cron or the Workflow body hands `agentDirectory` to
 * the services it calls.
 */

import { type AnyAgentDefinition, createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { toolInputSchema } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { PromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { onceRecord } from '@rocketflare/kit-core/units/live-record'
import type { AgentInfo, AgentKey } from '../../../../../shared/ai/agents'
import { serverUnits } from '../../../units/server'
import { researchTopicAgent, researchTopicPrompt } from './examples/research-topic'
import { summarizeTextAgent, summarizeTextPrompt } from './examples/summarize-text'
import { triageResearchAgent, triageResearchPrompt } from './examples/triage-research'

// What an agent is moved to `definition.ts`; re-exported so an agent file that imports its types
// from here still compiles. New code imports them from `./definition`.
export type {
  AgentContext,
  AgentDefinition,
  AgentEvent,
  AgentInterruptAnswer,
  AgentInterruptAsk,
  AgentRunEnv,
  AnyAgentDefinition,
} from '@rocketflare/kit-agents/definition'

/** The built-in agents. A plugin adds its own through `ServerPlugin.agents`. */
const CORE_AGENTS = {
  'summarize-text': summarizeTextAgent,
  'research-topic': researchTopicAgent,
  'triage-research': triageResearchAgent,
} satisfies Record<string, AnyAgentDefinition>

/**
 * The built-in agents' prompts, keyed by the prompt key each agent's `meta.promptKey` names (the
 * keys `exampleAgentsUnit` declares in `@rocketflare/shared/ai/agents`). `src/kit.ts` hands them to
 * the agents unit, which carries them into the prompt registry beside the kit's own; a plugin's or
 * a domain's prompts are its unit's `prompts`.
 */
export const AGENT_PROMPTS = {
  'summarize-text': summarizeTextPrompt,
  'research-topic': researchTopicPrompt,
  'triage-research': triageResearchPrompt,
} satisfies Record<string, PromptDefinition>

/**
 * Core plus every installed plugin's. `AGENT_KEYS` already carries a plugin's keys, and the
 * plugin's own `agents` is checked against the keys IT declared — so the only thing this merge
 * asserts is that the two halves together cover the union. Merged on first use, never at import,
 * so a module that imports this one (a cron or job path through `kit.ts`) reads no unit list
 * while the barrels may still be evaluating; then the same object, which a test may write into.
 */
export const AGENTS = onceRecord(
  () =>
    ({
      ...CORE_AGENTS,
      ...(Object.assign({}, ...serverUnits.map(p => p.agents ?? {})) as Record<
        string,
        AnyAgentDefinition
      >),
    }) as Record<AgentKey, AnyAgentDefinition>
)

/** Each unit agent's owner, by key; a key absent here is a built-in agent. Built on first use. */
let agentUnits: ReadonlyMap<string, string> | undefined
function agentUnitsOf(): ReadonlyMap<string, string> {
  agentUnits ??= new Map(
    serverUnits.flatMap(unit => Object.keys(unit.agents ?? {}).map(key => [key, unit.id] as const))
  )
  return agentUnits
}

/**
 * The unit that owns an agent: the plugin's or domain's id, else `core`. What `agent_runs.domain`
 * is stamped with at enqueue, so a run keeps the unit it started in.
 */
export function unitOfAgent(key: string): string {
  return agentUnitsOf().get(key) ?? CORE_UNIT_ID
}

/** The definition of a known key. Shell callers (tests, scripts); kit code reads `agentDirectory`. */
export function getAgent(key: AgentKey): AnyAgentDefinition {
  return AGENTS[key]
}

export function isAgentKey(key: string): key is AgentKey {
  return Object.hasOwn(AGENTS, key)
}

/**
 * This registry as the kit reads it (`definition.ts` `AgentDirectory`): a route, a cron or the
 * Workflow body hands it to the agent services, which never import the registry themselves. Read
 * live, so a test that swaps an `AGENTS` entry is seen through it.
 */
export const agentDirectory = createAgentDirectory(AGENTS, unitOfAgent)

/**
 * `GET /api/agents` — the metas without their zod schemas, which are not serialisable.
 *
 * **`inputJsonSchema` is the zod schema converted once** by the same `toolInputSchema()` the tool
 * loop uses, so there is one conversion in the repo rather than two that can disagree. It is what
 * lets the UI label a run's input (`summariseInput`) and build a form for an agent with no
 * hand-written one (`formFor`'s middle rung) — both of which read this field and nothing else, so
 * omitting it does not fail, it silently degrades to a JSON box.
 *
 * Built once per isolate: `AGENTS` is a module constant, so the conversion cannot change between
 * requests and a Worker should not pay for it on each one.
 */
let agentInfoCache: AgentInfo[] | null = null

export function listAgentInfo(): AgentInfo[] {
  agentInfoCache ??= Object.values(AGENTS).map(a => ({
    key: a.meta.key,
    title: a.meta.title,
    description: a.meta.description,
    promptKey: a.meta.promptKey,
    exclusive: a.meta.exclusive,
    approvers: a.meta.approvers ?? 'requester',
    ...(a.meta.policy ? { policy: a.meta.policy } : {}),
    unit: unitOfAgent(a.meta.key),
    ...(a.meta.maxAutonomy ? { maxAutonomy: a.meta.maxAutonomy } : {}),
    ...(a.meta.startedBy ? { startedBy: a.meta.startedBy } : {}),
    inputJsonSchema: toolInputSchema(a.meta.inputSchema),
  }))
  return agentInfoCache
}
