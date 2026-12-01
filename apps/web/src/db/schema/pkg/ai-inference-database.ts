/**
 * The view of kit-ai's `inference` context (models, providers, prompts, the tool surfaces): the
 * spend view and the tables the context owns. `./ai-spend-database.ts` says how the views stack.
 */
import type { KitDatabase } from '../../client'
import type { AiSpendSchema } from './ai-spend-database'

export type AiInferenceSchema = AiSpendSchema &
  typeof import('../agent-models') &
  typeof import('../ai-configs') &
  typeof import('../autonomy-limits') &
  typeof import('../prompt-overrides')

export type AiInferenceDatabase = KitDatabase<AiInferenceSchema>
