/**
 * Background job contracts, the generic half: every kit job's payload schema, the kit's own
 * variants (`CORE_JOB_VARIANTS`), and `buildJobSchemas(units)`, which an app calls with its unit
 * tuple to get the CLOSED `jobInputSchema` / `jobEnvelopeSchema` (`packages/shared/src/jobs.ts` is
 * that call).
 *
 * `JobSchemasFrom<U>` is the builder's return type, and every closed type below — the app's
 * through `packages/shared/src/jobs.ts`, generic code's through the registry — is read off it, so a
 * type and the schema built for the same units are one computation.
 *
 * Payloads carry ids, never content: a queue message is stored by the platform outside the
 * database's region, so the content stays in a row and the message names it. The gate and
 * `pnpm plugin check` walk every unit's payload schemas and refuse free text
 * (`@rocketflare/kit-tools/dev/job-payloads`).
 *
 * Versioning: the `type` string IS the version seam. A breaking payload change ships as a new type
 * (`email.send.v2`) with its own handler while the old one keeps draining in-flight messages; the
 * old type is removed once the queue is empty of it.
 */
import { z } from 'zod'
import { activityMetadataSchema } from '../activity'
import type { RegisteredUnits } from './registry'
import type { ContractUnit, DeclaredBy } from './units'

// ---- Payloads ------------------------------------------------------------------------------

/**
 * A transactional email: the id of its `email_outbox` row, which holds the recipient, the
 * rendered message and why it was sent. The message never travels in the queue: the caller writes
 * the row (beside the change that caused it), the handler reads it, sends, and clears the content.
 * `tenantId` is the row's organisation, absent for a message tied to none: the consumer runs the
 * job only while that organisation is active, and the handler reads the row under it.
 */
export const emailOutboxPayloadSchema = z.object({
  emailId: z.string().uuid(),
  tenantId: z.string().uuid().optional(),
})
export type EmailOutboxPayload = z.infer<typeof emailOutboxPayloadSchema>

/**
 * @deprecated Use emailOutboxPayloadSchema. `email.send` carries the id of an `email_outbox` row,
 * and a payload in this shape is a message no consumer accepts.
 */
export const emailSendPayloadSchema = z.object({
  to: z.string().email(),
  subject: z.string().min(1).max(500),
  html: z.string().min(1),
  text: z.string().optional(),
  link: z.string().url().optional(),
  tenantId: z.string().uuid().optional(),
  /** Why it was sent (`invitation`, `access_request_decided`, …) — for logs and metrics. */
  reason: z.string().min(1).max(100),
})
/** @deprecated Use EmailOutboxPayload. */
export type EmailSendPayload = z.infer<typeof emailSendPayloadSchema>

/**
 * @deprecated No replacement: the `activity.record` job is retired; a caller inserts the row
 * inline (`recordActivityAs`), deferring it with `waitUntil` on a hot path.
 */
export const activityRecordPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  userId: z.string().uuid().nullable().optional(),
  type: z.string().min(1).max(100),
  subjectType: z.string().min(1).max(100),
  subjectId: z.string().max(200).nullable().optional(),
  metadata: activityMetadataSchema.optional(),
})
/** @deprecated No replacement: the `activity.record` job is retired. */
export type ActivityRecordPayload = z.infer<typeof activityRecordPayloadSchema>

/** Index (chunk + embed) a `documents` row too large to do inline at ingest. */
export const documentIndexPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  documentId: z.string().uuid(),
  /**
   * The text did not change (an upsert re-indexed only because its chunks were embedded by another
   * model), so knowledge-fact extraction must not run again afterwards. Optional so a message
   * enqueued before the field existed reads as absent — extract, the old behaviour plus fact
   * extraction.
   */
  skipExtraction: z.boolean().optional(),
})
export type DocumentIndexPayload = z.infer<typeof documentIndexPayloadSchema>

/**
 * Write the contextual prefix of every passage of one indexed document (`knowledge-context`
 * flag), then re-embed those passages with it. Enqueued after an index whose text changed, and by
 * the backfill (`POST /api/ai/documents/contextualize`); the handler checks the flag again.
 * `contentHash` is the text the enqueue saw: a document edited since is skipped — its newer index
 * enqueues its own.
 */
export const documentContextualizePayloadSchema = z.object({
  tenantId: z.string().uuid(),
  documentId: z.string().uuid(),
  contentHash: z.string().min(1).max(128).optional(),
})
export type DocumentContextualizePayload = z.infer<typeof documentContextualizePayloadSchema>

/** Convert an uploaded file (R2 original → text via Workers AI `toMarkdown`) then index it. */
export const documentConvertPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  documentId: z.string().uuid(),
})
export type DocumentConvertPayload = z.infer<typeof documentConvertPayloadSchema>

/**
 * Re-embed ONE tenant's stale documents (chunks embedded by a model other than `model`), a bounded
 * batch per message; the handler re-enqueues itself while more remain. `model` is the embedder the
 * chain was started for: once the tenant resolves a different one, the message is acked and the
 * chain enqueued for THAT model takes over, so two chains never fight over the same documents.
 */
export const documentReembedPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  model: z.string().min(1).max(200),
})
export type DocumentReembedPayload = z.infer<typeof documentReembedPayloadSchema>

/**
 * Extract knowledge facts from one indexed document. Enqueued after an index whose text
 * changed, when the tenant has the `knowledge-facts` flag and an entity type is registered; the
 * handler checks both again. `contentHash` is the text the enqueue saw: a document edited again
 * since then is skipped — the newer index enqueues its own extraction.
 */
export const knowledgeExtractPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  documentId: z.string().uuid(),
  contentHash: z.string().min(1).max(128).optional(),
  /** Skip a document whose text was already read: set by the reading of stored documents. */
  unreadOnly: z.boolean().optional(),
})
export type KnowledgeExtractPayload = z.infer<typeof knowledgeExtractPayloadSchema>

/**
 * Queue the reading of ONE organisation's stored documents, a page a message: the ones its admin
 * asked for in Settings → Facts. `after` is the last document of the page before.
 */
export const knowledgeBackfillPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  after: z.string().uuid().optional(),
})
export type KnowledgeBackfillPayload = z.infer<typeof knowledgeBackfillPayloadSchema>

/**
 * Fold a conversation's trimmed-off prefix into its rolling summary. The payload carries ids
 * only: the handler recomputes the window from the database, so a message enqueued two turns ago
 * still summarises the right thing.
 */
export const chatCompactPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  conversationId: z.string().uuid(),
  /**
   * Summarise whatever is pending, however little. The automatic path waits for
   * `CHAT_COMPACTION_MIN_CHARS` of uncovered material, because the window slides by a message or
   * two per turn and a model call per sentence costs more than the problem it solves. A person who
   * asked for a summary has already decided it is worth one call — and an optional field is used
   * rather than a new job type because an old consumer reading it as absent behaves exactly as it
   * does today.
   */
  force: z.boolean().optional(),
})
export type ChatCompactPayload = z.infer<typeof chatCompactPayloadSchema>

/**
 * Delete what a deleted tenant left OUTSIDE Postgres (R2 objects, a plugin's own out-of-database
 * state). The tenant row is already gone when this is enqueued — the FK cascade took it — so the
 * payload has to carry everything the purge needs: nothing can be looked up afterwards. `tenantSlug`
 * is carried for the log line alone, because after the delete there is no row left to name.
 */
export const tenantPurgePayloadSchema = z.object({
  tenantId: z.string().uuid(),
  tenantSlug: z.string().max(63).optional(),
})
export type TenantPurgePayload = z.infer<typeof tenantPurgePayloadSchema>

/**
 * Deliver one recorded plugin event to ONE subscriber — a plugin's `eventHandlers` entry, the
 * app's own, or an agent trigger. One message per subscriber, so a failing one retries alone.
 * Ids only: the payload may hold personal data, so it stays in `plugin_events` and the handler
 * reads it from there under the tenant predicate. `subscriber` is the registry's id for it
 * (`handler:<plugin id>:<name>`, `app:<name>`, `trigger:<agent key>:<index>`).
 */
export const eventDeliverPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  eventId: z.string().uuid(),
  subscriber: z.string().min(1).max(300),
})
export type EventDeliverPayload = z.infer<typeof eventDeliverPayloadSchema>

/**
 * Turn one received webhook delivery into its events (`kit:integrations`). Ids only: the payload
 * the vendor sent stays in its `integration_inbox` row, which the handler reads under the tenant
 * predicate. Enqueued by the receiving route once the row is written.
 */
export const integrationsInboxPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  inboxId: z.string().uuid(),
  /**
   * Set by an admin's Replay: this run's own id, so its events get idempotency keys of their own
   * and start runs again. A queue retry of the same message keeps it, so a retry emits nothing twice.
   */
  replayId: z.string().uuid().optional(),
})
export type IntegrationsInboxPayload = z.infer<typeof integrationsInboxPayloadSchema>

/**
 * `integrations.outbound`: one send of one declared outbound webhook, to one connection, for one
 * event. Ids only: the event is re-read from `plugin_events`, and the handler makes the body. Enqueued
 * by the event's delivery to the integrations unit (`./outbound-job.ts`) or by an admin's Replay.
 */
export const integrationsOutboundPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  integrationId: z.string().min(1).max(64),
  key: z.string().min(1).max(64),
  eventId: z.string().uuid(),
  connectionId: z.string().uuid(),
})
export type IntegrationsOutboundPayload = z.infer<typeof integrationsOutboundPayloadSchema>

/**
 * `integrations.list-tools`: ask one MCP server, or the servers of one declared integration, for
 * their tools again, over one connection (`kit:integrations`). Enqueued as an answer uses a list
 * older than the organisation's setting; the handler fetches only what is still old.
 */
export const integrationsListToolsPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  integrationId: z.string().min(1).max(64),
  connectionId: z.string().uuid(),
  mcpServerId: z.string().uuid().optional(),
})
export type IntegrationsListToolsPayload = z.infer<typeof integrationsListToolsPayloadSchema>

// ---- Envelope ------------------------------------------------------------------------------

/**
 * The core variants. A plugin adds its own through `SharedPlugin.jobs`, so this list stays
 * CORE and an app that deletes a feature deletes its line here and nothing else.
 */
export const CORE_JOB_VARIANTS = [
  z.object({ type: z.literal('email.send'), payload: emailOutboxPayloadSchema }),
  z.object({ type: z.literal('document.index'), payload: documentIndexPayloadSchema }),
  z.object({ type: z.literal('document.convert'), payload: documentConvertPayloadSchema }),
  z.object({ type: z.literal('document.reembed'), payload: documentReembedPayloadSchema }),
  z.object({ type: z.literal('chat.compact'), payload: chatCompactPayloadSchema }),
  z.object({ type: z.literal('tenant.purge'), payload: tenantPurgePayloadSchema }),
  z.object({ type: z.literal('event.deliver'), payload: eventDeliverPayloadSchema }),
  z.object({ type: z.literal('knowledge.extract'), payload: knowledgeExtractPayloadSchema }),
  z.object({ type: z.literal('knowledge.backfill'), payload: knowledgeBackfillPayloadSchema }),
  z.object({
    type: z.literal('document.contextualize'),
    payload: documentContextualizePayloadSchema,
  }),
  z.object({ type: z.literal('integrations.inbox'), payload: integrationsInboxPayloadSchema }),
  z.object({
    type: z.literal('integrations.outbound'),
    payload: integrationsOutboundPayloadSchema,
  }),
  z.object({
    type: z.literal('integrations.list-tools'),
    payload: integrationsListToolsPayloadSchema,
  }),
] as const

export type CoreJobType = z.infer<(typeof CORE_JOB_VARIANTS)[number]>['type']

/** The variants the given units declare (`never` for none). */
type UnitJobVariant<U extends readonly ContractUnit[]> = NonNullable<
  DeclaredBy<U[number], 'jobs'>
>[number]

/**
 * Who enqueued a job, as the producer stamps it: the person a request acts for (by which
 * credential, in which tenant), or the unit whose dispatcher enqueued it. A RECORD, never
 * authority: the consumer re-derives a person in the JOB's tenant at run time and builds a unit's
 * system actor itself. Optional: an envelope without one (enqueued before the stamp existed, or by
 * a producer outside the kit's contexts) is dispatched exactly as before.
 */
const jobActorStampSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('person'),
    userId: z.string().uuid(),
    via: z.enum(['session', 'apiKey', 'mcp', 'runRequester', 'callback']),
    /** The tenant the person acted in when the job was enqueued: recorded, never trusted. */
    tenantId: z.string().uuid().nullable(),
  }),
  z.object({ kind: z.literal('system'), unit: z.string().min(1).max(200) }),
])
export type JobActorStamp = z.infer<typeof jobActorStampSchema>

const envelopeFields = {
  id: z.string().uuid(),
  /** ISO-8601; set once by the producer. */
  enqueuedAt: z.string().datetime(),
  /** Reserved for producers that re-enqueue by hand; the platform's count is `message.attempts`. */
  attempt: z.number().int().min(1).optional(),
  /** Who enqueued it ({@link jobActorStampSchema}); stamped by the kit's producer, never an input. */
  actor: jobActorStampSchema.optional(),
}

type EnvelopeFields = typeof envelopeFields

/** One variant with the envelope fields folded in — what `.extend(envelopeFields)` returns. */
type WithEnvelope<T> =
  T extends z.ZodObject<infer Shape, infer Config>
    ? z.ZodObject<Shape & EnvelopeFields, Config>
    : never

/**
 * `.map()` over a tuple answers an ARRAY, and `z.discriminatedUnion` needs a non-empty tuple — so
 * the result is re-described with a mapped type, which preserves both the length and each variant's
 * own shape. The cast asserts nothing the `.map` does not already do.
 */
type Enveloped<T extends readonly unknown[]> = { [K in keyof T]: WithEnvelope<T[K]> }

/**
 * An envelope over ANY job, for code that carries one without dispatching it (a producer stamping
 * it, a log line): the envelope fields over a `{ type, payload }`. No closed set, so no app needed.
 */
export const jobEnvelopeBaseSchema = z.object({
  type: z.string().min(1).max(200),
  payload: z.unknown(),
  ...envelopeFields,
})
export type JobEnvelopeBase = z.infer<typeof jobEnvelopeBaseSchema>

/**
 * The closed job contracts over the kit's variants and the given units', in that order.
 *
 * The spread of an array into a tuple literal is what keeps `z.discriminatedUnion` happy: the type
 * is `[core…, ...UnitVariant[]]`, still non-empty in the type system however many units declare
 * jobs, because the core variants lead it. With none, the tail is `never[]` and this is exactly the
 * core list.
 */
export function buildJobSchemas<const U extends readonly ContractUnit[]>(units: U) {
  const JOB_VARIANTS = [
    ...CORE_JOB_VARIANTS,
    // Cast: `flatMap` answers `JobVariant[]`; the tuple says what those elements are, and a generic
    // body cannot relate the two.
    ...(units.flatMap(unit => unit.jobs ?? []) as UnitJobVariant<U>[]),
  ] as const
  const jobInputSchema = z.discriminatedUnion('type', [...JOB_VARIANTS])
  const jobEnvelopeSchema = z.discriminatedUnion(
    'type',
    JOB_VARIANTS.map(variant => variant.extend(envelopeFields)) as unknown as Enveloped<
      typeof JOB_VARIANTS
    >
  )
  type Type = z.infer<typeof jobEnvelopeSchema>['type']
  const JOB_TYPES: readonly Type[] = JOB_VARIANTS.map(variant => variant.shape.type.value as Type)
  return { JOB_VARIANTS, jobInputSchema, jobEnvelopeSchema, JOB_TYPES }
}

/** What `buildJobSchemas` returns for a unit tuple — the ONE place the closed job types come from. */
type JobSchemasFrom<U extends readonly ContractUnit[]> = ReturnType<typeof buildJobSchemas<U>>
export type JobInputFrom<U extends readonly ContractUnit[]> = z.infer<
  JobSchemasFrom<U>['jobInputSchema']
>
export type JobEnvelopeFrom<U extends readonly ContractUnit[]> = z.infer<
  JobSchemasFrom<U>['jobEnvelopeSchema']
>

// ---- The registered app's closed set, for generic code -------------------------------------
//
// The core variants only, when nothing is registered. Generic code is handed the composed SCHEMA
// as an argument (typed `JobEnvelopeSchema`), never imports the app's.

export type JobEnvelope = JobEnvelopeFrom<RegisteredUnits>
export type JobInput = JobInputFrom<RegisteredUnits>
export type JobType = JobEnvelope['type']
export type JobOf<T extends JobType> = Extract<JobEnvelope, { type: T }>
/** The composed envelope schema generic code is handed by its host. */
export type JobEnvelopeSchema = JobSchemasFrom<RegisteredUnits>['jobEnvelopeSchema']
