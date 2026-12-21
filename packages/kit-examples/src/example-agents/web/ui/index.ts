/**
 * `example-agents`' UI half: no page and no nav item, only what the kit's agent pages render for
 * its agents. `agentForms` is the run form `Run <agent>` opens (the empty draft and the schema
 * here, the fields in a lazy module), and `agentOutputs` the typed view of a settled run's output
 * on the run page (the schema here, the view in a lazy module, and the artifacts fallback). An
 * agent with neither still runs: the form is built from its input schema and the output is shown
 * as JSON.
 */
import {
  EXAMPLE_AGENTS_ID,
  EXAMPLE_RESEARCH_TOPIC_AGENT,
  EXAMPLE_SUMMARIZE_TEXT_AGENT,
  EXAMPLE_TRIAGE_RESEARCH_AGENT,
  exampleAgentsShared,
  researchTopicInputSchema,
  researchTopicOutputSchema,
  summarizeTextInputSchema,
  summarizeTextOutputSchema,
  triageResearchOutputSchema,
} from '@rocketflare/kit-examples/example-agents/shared'
import { type AgentForm, type AgentOutput, defineDomainUi } from '@rocketflare/kit-sdk/ui-wiring'
import { lazy } from 'react'
import type { ResearchTopicDraft } from './forms/research-topic'
import type { SummarizeTextDraft } from './forms/summarize-text'
import { researchTopicArtifacts, summarizeTextArtifacts } from './outputs/artifacts'

const SummarizeTextForm = lazy(() => import('./forms/summarize-text'))
const ResearchTopicForm = lazy(() => import('./forms/research-topic'))
const SummarizeTextOutputView = lazy(() => import('./outputs/summarize-text'))
const ResearchTopicOutputView = lazy(() => import('./outputs/research-topic'))
const TriageResearchOutputView = lazy(() => import('./outputs/triage-research'))

const summarizeTextForm: AgentForm<SummarizeTextDraft> = {
  initial: { text: '', style: 'bullets', index: false },
  schema: summarizeTextInputSchema,
  Component: SummarizeTextForm,
}

const researchTopicForm: AgentForm<ResearchTopicDraft> = {
  initial: { topic: '' },
  schema: researchTopicInputSchema,
  Component: ResearchTopicForm,
}

export const exampleAgentsUi = defineDomainUi({
  id: EXAMPLE_AGENTS_ID,
  shared: exampleAgentsShared,
  // No page of its own: its agents run from the kit's agent pages.
  routes: [],
  // `triage-research` has no hand-written form: the one built from its input schema is enough.
  agentForms: {
    [EXAMPLE_SUMMARIZE_TEXT_AGENT]: summarizeTextForm as AgentForm,
    [EXAMPLE_RESEARCH_TOPIC_AGENT]: researchTopicForm as AgentForm,
  },
  agentOutputs: {
    [EXAMPLE_SUMMARIZE_TEXT_AGENT]: {
      schema: summarizeTextOutputSchema,
      Component: SummarizeTextOutputView,
      artifacts: summarizeTextArtifacts,
    } as AgentOutput,
    [EXAMPLE_RESEARCH_TOPIC_AGENT]: {
      schema: researchTopicOutputSchema,
      Component: ResearchTopicOutputView,
      artifacts: researchTopicArtifacts,
    } as AgentOutput,
    [EXAMPLE_TRIAGE_RESEARCH_AGENT]: {
      schema: triageResearchOutputSchema,
      Component: TriageResearchOutputView,
    } as AgentOutput,
  },
})
