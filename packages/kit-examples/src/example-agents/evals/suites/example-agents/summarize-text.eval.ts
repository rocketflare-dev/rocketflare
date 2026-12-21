/**
 * The `summarize-text` agent: one forced `submit_summary` call. The structured output must
 * parse (`Schema`), keep the facts that matter (`Contains`), follow the requested style and add
 * nothing (`Rubric`), and stay cheap (`Budget` — it is a single model call).
 */

import {
  agentHarness,
  BudgetJudge,
  ContainsJudge,
  describeCases,
  loadDataset,
  RubricJudge,
  SchemaJudge,
} from '@rocketflare/kit-evals'
import {
  EXAMPLE_SUMMARIZE_TEXT_AGENT,
  summarizeTextOutputSchema,
} from '@rocketflare/kit-examples/example-agents/shared'

describeCases('agent · example-agents · summarize-text', {
  harness: agentHarness(EXAMPLE_SUMMARIZE_TEXT_AGENT),
  judges: [
    SchemaJudge(summarizeTextOutputSchema),
    ContainsJudge(),
    RubricJudge(),
    BudgetJudge({ maxMs: 60_000, maxTokens: 6_000 }),
  ],
  cases: loadDataset('example-agents-summarize-text'),
})
