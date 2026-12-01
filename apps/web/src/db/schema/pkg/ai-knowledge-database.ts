/**
 * The view of kit-ai's `knowledge` context (documents, chunks, retrieval, facts): the inference
 * view and the tables the context owns. `./ai-spend-database.ts` says how the views stack; the
 * conversation context reads the whole package's, `./ai-database.ts`.
 */
import type { KitDatabase } from '../../client'
import type { AiInferenceSchema } from './ai-inference-database'

export type AiKnowledgeSchema = AiInferenceSchema &
  typeof import('../chunks') &
  typeof import('../document-groups') &
  typeof import('../documents') &
  typeof import('../knowledge-entities') &
  typeof import('../knowledge-facts') &
  typeof import('../knowledge-value-judgements')

export type AiKnowledgeDatabase = KitDatabase<AiKnowledgeSchema>
