// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/jobs.ts`. Do not edit: it is written from the kit's own file.
/**
 * Background job contracts for `JOBS_QUEUE`, composed for THIS app. One discriminated union on
 * `type`; the producer (`apps/web/src/api/services/jobs.ts`) validates a `JobInput` and stamps the
 * envelope, the consumer (`apps/web/src/api/queues/jobs.ts`) parses `jobEnvelopeSchema` from
 * `message.body` and rejects anything that does not match (acked, never retried — a poison message
 * cannot loop).
 *
 * The payload schemas, the kit's variants and the builder are generic (`./kit/jobs.ts`); this
 * module publishes `contracts.jobs`, which `buildJobSchemas` built from the app's unit tuple
 * (`./units.ts`), so `jobInputSchema`,
 * `jobEnvelopeSchema`, `JobType` and `JOB_TYPES` are all DERIVED from one list (core + every
 * plugin's and domain's variants) rather than four hand-kept ones that can disagree.
 */
import type { JobEnvelopeFrom, JobInputFrom } from '@rocketflare/kit-contracts/registry/jobs'
import { type CONTRACT_UNITS, contracts } from './units'

export {
  type ChatCompactPayload,
  CORE_JOB_VARIANTS,
  type CoreJobType,
  chatCompactPayloadSchema,
  type DocumentContextualizePayload,
  type DocumentConvertPayload,
  type DocumentIndexPayload,
  type DocumentReembedPayload,
  documentContextualizePayloadSchema,
  documentConvertPayloadSchema,
  documentIndexPayloadSchema,
  documentReembedPayloadSchema,
  type EmailOutboxPayload,
  type EventDeliverPayload,
  emailOutboxPayloadSchema,
  eventDeliverPayloadSchema,
  type KnowledgeExtractPayload,
  knowledgeExtractPayloadSchema,
  type TenantPurgePayload,
  tenantPurgePayloadSchema,
} from '@rocketflare/kit-contracts/registry/jobs'

/**
 * Core first, then every unit's variants; `jobInputSchema` is what a caller hands to `enqueueJob`
 * (the envelope fields are stamped by the producer), `jobEnvelopeSchema` the on-the-wire message
 * body (the same discriminant plus `id`, `enqueuedAt`, `attempt?`), `JOB_TYPES` every type in
 * declaration order.
 */
export const { JOB_VARIANTS, jobInputSchema, jobEnvelopeSchema, JOB_TYPES } = contracts.jobs

export type JobInput = JobInputFrom<typeof CONTRACT_UNITS>
export type JobEnvelope = JobEnvelopeFrom<typeof CONTRACT_UNITS>

/** Every job type this app knows, derived from the variants rather than kept beside them. */
export type JobType = JobEnvelope['type']

/**
 * The envelope narrowed to one `type` — what a handler receives. The kit's own declaration: the
 * registered units are this app's, so it is this module's `JobType` and `JobEnvelope` exactly.
 */
export type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
