/**
 * `example-agents` — the kit's three example agents as an APP DOMAIN, shared half: their keys,
 * their prompts' keys, and their input and output schemas, which the server, the run form and the
 * output view all parse.
 *
 * - `summarize-text`: one forced tool call, and an approval before it writes (`ctx.interrupt`);
 * - `research-topic`: a tool loop over the knowledge base, a gated tool and a question to a person;
 * - `triage-research`: decisions (`ctx.decide`) screen the search hits, and only an unsure case
 *   escalates to `research-topic`'s loop.
 *
 * A domain with agents and nothing else: no table, no route, no flag. Its agents need the knowledge
 * base (`feature-knowledge`). Like any unit's shared entry, this module never imports a composer.
 */

import type { SharedDomain } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const EXAMPLE_AGENTS_ID = 'example-agents'

/** The single-call agent, and its prompt. */
export const EXAMPLE_SUMMARIZE_TEXT_AGENT = 'example-agents.summarize-text'
export const EXAMPLE_SUMMARIZE_TEXT_PROMPT = 'example-agents-summarize-text'

/** The agentic agent (a tool loop over the knowledge base), and its prompt. */
export const EXAMPLE_RESEARCH_TOPIC_AGENT = 'example-agents.research-topic'
export const EXAMPLE_RESEARCH_TOPIC_PROMPT = 'example-agents-research-topic'

/** The decisions agent, and the prompt of its answer step. */
export const EXAMPLE_TRIAGE_RESEARCH_AGENT = 'example-agents.triage-research'
export const EXAMPLE_TRIAGE_RESEARCH_PROMPT = 'example-agents-triage-research'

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

// ---- The decisions example agent ----------------------------------------------------------------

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

export const exampleAgentsShared = {
  id: EXAMPLE_AGENTS_ID,
  label: 'Agents (example)',
  agentKeys: [
    EXAMPLE_SUMMARIZE_TEXT_AGENT,
    EXAMPLE_RESEARCH_TOPIC_AGENT,
    EXAMPLE_TRIAGE_RESEARCH_AGENT,
  ],
  promptKeys: [
    EXAMPLE_SUMMARIZE_TEXT_PROMPT,
    EXAMPLE_RESEARCH_TOPIC_PROMPT,
    EXAMPLE_TRIAGE_RESEARCH_PROMPT,
  ],
} as const satisfies SharedDomain
