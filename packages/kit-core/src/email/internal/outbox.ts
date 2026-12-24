/**
 * The email outbox: a transactional email is a row (`email_outbox`), and the `email.send` job
 * carries its id. The caller writes the row beside the change that caused it, in the same
 * transaction where it has one (`writeOutboxEmail(tx, …)`), and enqueues once that has committed
 * (`enqueueOutboxEmail`); `queueEmail` is both for a caller with no transaction. The handler
 * (`../email-send.ts`) reads the row, sends, and clears the content (`../tables/email-outbox.ts`).
 *
 * The magic-link email never comes here: a person is waiting on it, so it is sent inline.
 */
import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import { and, eq, isNull, type SQL } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { enqueueJob, requireJobsQueue } from '../../jobs/internal/producer'
import type { ValidatedJobs } from '../../platform/types'
import type { EmailMessage } from '../outbound'
import { emailOutbox } from '../tables/email-outbox'

/** The `reason` of an external person's invitation, which no log may name (`EmailMessage.confidential`). */
export const SITE_INVITATION = 'site_invitation'

/** One email to queue: the rendered message, why it is sent, and the organisation it is for. */
export interface OutboxEmail extends EmailMessage {
  /** `invitation`, `access_request_decided`, … — kept on the row after the send. */
  reason: string
  /** `null` for a message tied to no organisation. */
  tenantId: string | null
}

/** The row's identity as a job names it: its id and its tenant (`null` for none). */
export interface OutboxRef {
  emailId: string
  tenantId: string | null
}

/** Write the row. Call it inside the cause's transaction where there is one. */
export async function writeOutboxEmail(db: KitDatabase, email: OutboxEmail): Promise<OutboxRef> {
  const [row] = await db
    .insert(emailOutbox)
    .values({
      tenantId: email.tenantId,
      reason: email.reason,
      recipient: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      link: email.link ?? null,
      fromName: email.fromName ?? null,
    })
    .returning({ id: emailOutbox.id })
  if (!row) throw new Error('writeOutboxEmail: insert returned no row')
  return { emailId: row.id, tenantId: email.tenantId }
}

/** Queue the send of a written row: the message carries its id and tenant, never its content. */
export async function enqueueOutboxEmail(
  jobs: ValidatedJobs | null | undefined,
  ref: OutboxRef
): Promise<void> {
  await enqueueJob(jobs, {
    type: 'email.send',
    payload: ref.tenantId
      ? { emailId: ref.emailId, tenantId: ref.tenantId }
      : { emailId: ref.emailId },
  })
}

/**
 * Write the row and queue its send, for a caller with no transaction of its own. The queue is
 * proved first, so a deployment without `JOBS_QUEUE` throws `JobsQueueNotConfiguredError` before
 * anything is written.
 */
export async function queueEmail(
  db: KitDatabase,
  jobs: ValidatedJobs | null | undefined,
  email: OutboxEmail
): Promise<OutboxRef> {
  requireJobsQueue(jobs)
  const ref = await writeOutboxEmail(db, email)
  await enqueueOutboxEmail(jobs, ref)
  return ref
}

/** The row a job names, under its tenant (or the no-tenant rows), never by id alone. */
export function outboxRowWhere(ref: OutboxRef): SQL | undefined {
  return and(
    eq(emailOutbox.id, ref.emailId),
    ref.tenantId ? eq(emailOutbox.tenantId, ref.tenantId) : isNull(emailOutbox.tenantId)
  )
}

/** The columns a settled row clears. */
export const CLEARED_CONTENT = {
  recipient: null,
  subject: null,
  html: null,
  text: null,
  link: null,
  fromName: null,
} as const

/**
 * kit-core's `onJobDropped`: an `email.send` the consumer acknowledged without running (its
 * organisation is not active, or the person who caused it lost access) settles its row `dropped`
 * and clears the content, as a send would. Other kit-core jobs keep no state to restore.
 */
export async function dropOutboxEmail(db: KitDatabase, job: JobEnvelope): Promise<void> {
  if (job.type !== 'email.send') return
  const payload = job.payload as { emailId: string; tenantId?: string }
  const ref = { emailId: payload.emailId, tenantId: payload.tenantId ?? null }
  await db
    .update(emailOutbox)
    .set({ ...CLEARED_CONTENT, status: 'dropped', sentAt: new Date() })
    .where(and(outboxRowWhere(ref), eq(emailOutbox.status, 'pending')))
}
