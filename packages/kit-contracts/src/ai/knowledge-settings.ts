/**
 * Settings → Knowledge: whether facts are read from this organisation's documents, what they are
 * collected about, and what that has cost. `GET /api/ai/knowledge`, `PUT /api/ai/knowledge/facts`,
 * `POST /api/ai/knowledge/facts/read`.
 */
import { z } from 'zod'

/**
 * Who decides whether facts are on: `organisation`, its own admins, here; `platform`, whoever runs
 * the app decided for this organisation. Where facts are off in Admin there are no settings: 404.
 */
export const KNOWLEDGE_FACTS_DECIDERS = ['organisation', 'platform'] as const

export const knowledgeSettingsSchema = z.object({
  facts: z.object({
    enabled: z.boolean(),
    decidedBy: z.enum(KNOWLEDGE_FACTS_DECIDERS),
    /** What facts are collected about: the entity types the app's domains and plugins declare. */
    entityTypes: z.array(
      z.object({
        type: z.string(),
        label: z.string(),
        facts: z.array(z.object({ key: z.string(), description: z.string().nullable() })),
      })
    ),
    /** The organisation's stored documents with text. */
    documents: z.object({
      total: z.number().int().nonnegative(),
      /**
       * Never read for facts, or not since their text, the fact types or the model that reads them
       * changed, and nobody has asked for them.
       */
      unread: z.number().int().nonnegative(),
      /** Asked for, and waiting to be read. */
      waiting: z.number().int().nonnegative(),
      /** What reading the unread ones would cost, about. Null: the model has no known price. */
      unreadCostMicrocents: z.number().int().nonnegative().nullable(),
      /** The same for every document not waiting: reading them all again. */
      allCostMicrocents: z.number().int().nonnegative().nullable(),
    }),
  }),
  spend: z.object({
    /** Reading facts, over the last 30 days. Null when no call had a known price. */
    factsLast30DaysMicrocents: z.number().int().nonnegative().nullable(),
    /** Calls in those 30 days whose model has no known price: not in the figure above. */
    factsUnpricedCalls: z.number().int().nonnegative(),
    /** Everything the knowledge base spent since midnight UTC: what the daily limit counts. */
    knowledgeTodayMicrocents: z.number().int().nonnegative(),
    /** The daily limit, in dollars. Null: none is set. */
    dailyLimitUsd: z.number().nonnegative().nullable(),
  }),
})
export type KnowledgeSettings = z.infer<typeof knowledgeSettingsSchema>

export const updateKnowledgeFactsRequestSchema = z.object({ enabled: z.boolean() })
export type UpdateKnowledgeFactsRequest = z.infer<typeof updateKnowledgeFactsRequestSchema>

/** `again`: the documents already read too, with today's model and fact types. */
export const readStoredDocumentsRequestSchema = z.object({ again: z.boolean().default(false) })
export type ReadStoredDocumentsRequest = z.input<typeof readStoredDocumentsRequestSchema>
