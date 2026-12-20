/**
 * The eval kit — everything a suite imports. See .claude/skills/rf-evals/reference.md for the how-to and the
 * `rf-evals` skill's `reference.md` for the judge catalogue.
 */

// An eval script that measures a provider directly (a bake-off, an audit) builds its client the
// way the kit does (kit-evals is dev-only, so the kit-internal client is reachable here).
export {
  type ChatClientOptions,
  createChatClient,
} from '@rocketflare/kit-ai/models/internal/client'
export type { ChatClient } from '@rocketflare/kit-ai/models/types'
// The eval scope an app's own target's spans carry, as the kit's targets' do.
export { withEvalScope } from '@rocketflare/kit-core/observability/internal/context'
export { type AgentHarnessOptions, agentHarness } from './agent-target'
export { type ChatHarnessOptions, chatHarness } from './chat-target'
export {
  type Corpus,
  type CorpusDoc,
  checkCorpus,
  listCorpora,
  loadCorpus,
  type RetrievalCase,
} from './corpus'
export { loadDataset, parseDataset } from './dataset'
export { type DescribeCasesOptions, describeCases } from './describe'
export {
  EVAL_JUDGE_MODEL,
  EVAL_JUDGE_PROVIDER,
  EVAL_MODEL,
  EVAL_PROVIDER,
  evalSkipReason,
  skipEvals,
} from './env'
// An app's own target (one that drives a domain service rather than an agent or a chat turn)
// builds on the same pieces as the kit's three: the case's world (`caseWorld`), its spend
// (`tenantSpend`), its prompt's hash (`promptHash`) and the eval scope its spans carry.
export { type CaseWorld, type CorpusWorld, caseWorld, corpusWorld } from './fixtures'
export { judgeHarness } from './judge-harness'
export {
  BudgetJudge,
  ContainsJudge,
  DecisionJudge,
  type EvalJudge,
  FaithfulnessJudge,
  MatchesJudge,
  PlacementJudge,
  ReferenceJudge,
  RubricJudge,
  SchemaJudge,
  TrajectoryJudge,
} from './judges'
export { EVAL_PROVIDERS, type EvalProviderName, evalEmbeddings } from './providers'
export { ContextPrecision, MRR, RecallAtK, retrievalHarness } from './retrieval'
export * from './scoring'
export { type SkillDoc, type SkillHarnessOptions, skillHarness } from './skill-target'
export { promptHash, tenantSpend } from './spend'
