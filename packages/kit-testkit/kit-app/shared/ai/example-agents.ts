// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/ai/example-agents.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's own agents that belong to no domain: their keys, as a unit, and their input/output
 * schemas (a domain's agents live in the domain). The kit's example agents start here, as the
 * `example-agent-*` surfaces of `.rocketflare.json`; once `pnpm examples remove` takes them the
 * list is empty, which is a working state: add an agent here or in a domain. Their keys reach the
 * kit's builders the way any plugin's or domain's do: `../units.ts` puts this unit first in
 * `CONTRACT_UNITS`, which is why they lead `AGENT_KEYS`. `./agents.ts` publishes all of it,
 * through `../units.ts`.
 *
 * A leaf: `../units.ts` imports it, so it imports nothing but zod — no composer, and, as for any
 * unit, nothing derived from the kit's registry.
 */
import { z } from 'zod'

/** Stable identifier for each of these agents. Append LAST; delete a line with its agent. */
export const CORE_AGENT_KEYS = ['summarize-text', 'research-topic', 'triage-research'] as const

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

// ---- The example agent --------------------------------------------------------------------------

/** Longest text the example agent accepts (characters). */
export const SUMMARIZE_TEXT_MAX_CHARS = 20_000

export const summarizeTextInputSchema = z.object({
  text: z.string().trim().min(1).max(SUMMARIZE_TEXT_MAX_CHARS),
  style: z.enum(['bullets', 'paragraph']).default('bullets'),
  /** Also store the summary as a searchable document (`documents`/`chunks`) via `ingestText`. */
  index: z.boolean().default(false),
})
export type SummarizeTextInput = z.infer<typeof summarizeTextInputSchema>

export const summarizeTextOutputSchema = z.object({
  summary: z.string().min(1),
  keyPoints: z.array(z.string().min(1)).max(20),
  /** Set when `input.index` was true — the `documents` row holding the summary. */
  documentId: z.string().uuid().optional(),
})
export type SummarizeTextOutput = z.infer<typeof summarizeTextOutputSchema>

// ---- The research agent -------------------------------------------------------------------------

/** Longest research question the agent accepts (characters). */
export const RESEARCH_TOPIC_MAX_CHARS = 2_000
/** Most citations an answer may carry — one per document consulted, not per passage. */
export const RESEARCH_TOPIC_MAX_CITATIONS = 20

export const researchTopicInputSchema = z.object({
  topic: z.string().trim().min(1).max(RESEARCH_TOPIC_MAX_CHARS),
})
export type ResearchTopicInput = z.infer<typeof researchTopicInputSchema>

/** A document the answer actually drew on — the id is checked against what search returned. */
export const researchCitationSchema = z.object({
  documentId: z.string().uuid(),
  title: z.string(),
})
export type ResearchCitation = z.infer<typeof researchCitationSchema>

export const researchTopicOutputSchema = z.object({
  /** The answer in Markdown; cites documents by title. */
  answer: z.string().min(1),
  citations: z.array(researchCitationSchema).max(RESEARCH_TOPIC_MAX_CITATIONS),
  /** Model turns the run spent (a run that found nothing still answers, saying so). */
  turns: z.number().int().nonnegative(),
})
export type ResearchTopicOutput = z.infer<typeof researchTopicOutputSchema>

// ---- The decisions example agent ----------------------------------------------------------

/** Longest question `triage-research` accepts (characters). */
export const TRIAGE_RESEARCH_MAX_CHARS = 2_000

export const triageResearchInputSchema = z.object({
  question: z.string().trim().min(1).max(TRIAGE_RESEARCH_MAX_CHARS),
})
export type TriageResearchInput = z.infer<typeof triageResearchInputSchema>

/**
 * How the run ended. `answered` = the screened passages were enough; `not_covered` = they
 * confidently were not (an honest "the knowledge base does not say"); `escalated` = no question
 * could settle it, so the full `research-topic` loop answered instead.
 */
export const TRIAGE_ROUTES = ['answered', 'not_covered', 'escalated'] as const

export const triageResearchOutputSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(researchCitationSchema).max(RESEARCH_TOPIC_MAX_CITATIONS),
  route: z.enum(TRIAGE_ROUTES),
  /** Passages search returned, and how many the relevance screen kept. */
  screened: z.number().int().nonnegative(),
  kept: z.number().int().nonnegative(),
})
export type TriageResearchOutput = z.infer<typeof triageResearchOutputSchema>
