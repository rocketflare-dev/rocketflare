/**
 * The view of kit-ai's `inference` context (models, providers, prompts, the tool surfaces): the
 * spend view and the tables the context owns. `../../spend/internal/database.ts` says how the views
 * stack.
 */
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import type { AiSpendSchema } from '../../spend/internal/database'

export type AiInferenceSchema = AiSpendSchema &
  typeof import('../tables/agent-models') &
  typeof import('../tables/ai-configs') &
  typeof import('../../tool-loop/tables/autonomy-limits') &
  typeof import('../../prompts/tables/prompt-overrides')

export type AiInferenceDatabase = KitDatabase<AiInferenceSchema>
