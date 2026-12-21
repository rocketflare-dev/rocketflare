/**
 * The `triage-research` agent: one search, a `ctx.decide.sift` relevance screen, a
 * `ctx.decide` "is this answerable?" triage, then code routes — answer from the kept passages,
 * say the knowledge base does not cover it, or escalate to `research-topic`. `Decisions` scores the
 * recorded answers per question (no model call) against `expected.decisions`; the rest judge the
 * answer as `research-topic`'s suite does. Run it once with a TypeSafe key in `.dev.vars` and once
 * without to compare Jev with the chat-model fallback on the same cases.
 */

import {
  agentHarness,
  ContainsJudge,
  DecisionJudge,
  describeCases,
  FaithfulnessJudge,
  loadDataset,
  RubricJudge,
  SchemaJudge,
  TrajectoryJudge,
} from '@rocketflare/kit-evals'
import {
  EXAMPLE_TRIAGE_RESEARCH_AGENT,
  triageResearchOutputSchema,
} from '@rocketflare/kit-examples/example-agents/shared'

describeCases('agent · example-agents · triage-research', {
  harness: agentHarness(EXAMPLE_TRIAGE_RESEARCH_AGENT),
  judges: [
    TrajectoryJudge('superset'),
    SchemaJudge(triageResearchOutputSchema),
    DecisionJudge(),
    ContainsJudge(),
    FaithfulnessJudge(),
    RubricJudge(),
  ],
  cases: loadDataset('example-agents-triage-research'),
})
