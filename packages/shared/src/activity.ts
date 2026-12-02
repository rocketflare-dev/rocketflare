/**
 * Activity / audit event contracts. The generic per-tenant log every mutation may append to,
 * and the example fact table for analytics. `metadata` is typed here so the jsonb column agrees.
 */
import { z } from 'zod'
import { paginationQuerySchema } from './pagination'

export const activityMetadataSchema = z.record(z.string(), z.unknown())
export type ActivityMetadata = z.infer<typeof activityMetadataSchema>

/** Which of the three an actor is (`person`, `system`, `public`): who a record was written as. */
export const actorKindSchema = z.enum(['person', 'system', 'public'])
export type ActorKindValue = z.infer<typeof actorKindSchema>

/**
 * Who a record was written as, beside the person it names: the actor's kind, the unit a system
 * actor works for (`kit:core`, a plugin's id), and the credential a person used (`session`,
 * `apiKey`, `mcp`, `runRequester`, `callback`). All null for a row written before records carried
 * an actor, or by a caller that had none. Optional: an older server sends none of the three.
 */
export const actorRecordFields = {
  actorKind: actorKindSchema.nullable().optional(),
  actorUnit: z.string().nullable().optional(),
  actorVia: z.string().nullable().optional(),
}

export const activityEventSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  /** Dotted event name, e.g. `member.invited`. */
  type: z.string(),
  subjectType: z.string().nullable(),
  subjectId: z.string().nullable(),
  metadata: activityMetadataSchema,
  createdAt: z.coerce.date(),
  /** Resolved actor, when the route joins `users`. */
  actor: z.object({ name: z.string(), email: z.string().email() }).nullable().optional(),
  ...actorRecordFields,
})
export type ActivityEvent = z.infer<typeof activityEventSchema>

export const activityListQuerySchema = paginationQuerySchema.extend({
  type: z.string().trim().min(1).max(100).optional(),
  subjectType: z.string().trim().min(1).max(100).optional(),
  subjectId: z.string().trim().min(1).max(200).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})
export type ActivityListQuery = z.infer<typeof activityListQuerySchema>
