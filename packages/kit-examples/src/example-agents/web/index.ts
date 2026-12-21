/**
 * `example-agents` — the kit's three example agents as an app domain's server half: each agent's
 * definition and its prompt, in the domain's `agents` and `prompts` (docs/CONCEPTS.md §20). Which
 * one to copy for what:
 *
 * - `server/summarize-text.ts` — one forced tool call, a write behind `ctx.once`, and the simplest
 *   approval (`ctx.interrupt`): the agent to start from;
 * - `server/research-topic.ts` — a tool loop over the knowledge base, a tool gated on a person
 *   (`requiresApproval`), a question to a person from inside a tool, steering notes;
 * - `server/triage-research.ts` — decisions (`ctx.decide`) screen what search found, code routes,
 *   and only an unsure case runs `research-topic`'s loop.
 *
 * Their run forms and output views are the UI half's (`ui/index.ts`); their eval suites are in
 * `evals/`, which `pnpm examples add` copies into `apps/evals/`.
 */

import {
  EXAMPLE_AGENTS_ID,
  EXAMPLE_RESEARCH_TOPIC_AGENT,
  EXAMPLE_RESEARCH_TOPIC_PROMPT,
  EXAMPLE_SUMMARIZE_TEXT_AGENT,
  EXAMPLE_SUMMARIZE_TEXT_PROMPT,
  EXAMPLE_TRIAGE_RESEARCH_AGENT,
  EXAMPLE_TRIAGE_RESEARCH_PROMPT,
  exampleAgentsShared,
} from '@rocketflare/kit-examples/example-agents/shared'
import { defineDomain } from '@rocketflare/kit-sdk/domain'
import { researchTopicAgent, researchTopicPrompt } from './server/research-topic'
import { summarizeTextAgent, summarizeTextPrompt } from './server/summarize-text'
import { triageResearchAgent, triageResearchPrompt } from './server/triage-research'

export const exampleAgents = defineDomain({
  id: EXAMPLE_AGENTS_ID,
  shared: exampleAgentsShared,
  agents: {
    [EXAMPLE_SUMMARIZE_TEXT_AGENT]: summarizeTextAgent,
    [EXAMPLE_RESEARCH_TOPIC_AGENT]: researchTopicAgent,
    [EXAMPLE_TRIAGE_RESEARCH_AGENT]: triageResearchAgent,
  },
  prompts: {
    [EXAMPLE_SUMMARIZE_TEXT_PROMPT]: summarizeTextPrompt,
    [EXAMPLE_RESEARCH_TOPIC_PROMPT]: researchTopicPrompt,
    [EXAMPLE_TRIAGE_RESEARCH_PROMPT]: triageResearchPrompt,
  },
})
