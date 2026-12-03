/**
 * The view of kit-ai's `knowledge` context (documents, chunks, retrieval, facts): the inference
 * view and the tables the context owns. `../../spend/internal/database.ts` says how the views
 * stack; the conversation context reads the whole package's, `../../internal/database.ts`.
 */
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import type { AiInferenceSchema } from '../../models/internal/database'

export type AiKnowledgeSchema = AiInferenceSchema &
  typeof import('../tables/chunks') &
  typeof import('../tables/document-groups') &
  typeof import('../tables/documents') &
  typeof import('../tables/knowledge-entities') &
  typeof import('../tables/knowledge-facts') &
  typeof import('../tables/knowledge-value-judgements')

export type AiKnowledgeDatabase = KitDatabase<AiKnowledgeSchema>
