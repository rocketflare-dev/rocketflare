/**
 * `email.send`: send one `email_outbox` row through `email/outbound.ts`, then clear its content.
 *
 * - The row is read under the job's tenant (`outboxRowWhere`). None: the organisation was deleted
 *   (the FK cascaded) or the row was pruned, and the message is acknowledged.
 * - A row that is no longer `pending` was settled by an earlier delivery and is NOT sent again: a
 *   redelivery after a send is a no-op (delivery is at least once).
 * - A provider failure is thrown, so the consumer retries with backoff and the row keeps its
 *   content for the retry. The "sender not configured" dev fallback is a successful outcome
 *   (logged, `logged`, no error).
 * - Settling is a compare-and-set on `pending`: it records the outcome, the provider's id and the
 *   time, and clears the recipient and the message. `reason` and the tenant stay, for support.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import { and, eq } from 'drizzle-orm'
import type { JobContext } from '../jobs/internal/consumer'
import { CLEARED_CONTENT, outboxRowWhere, SITE_INVITATION } from './internal/outbox'
import { sendEmail } from './outbound'
import { emailOutbox } from './tables/email-outbox'

export async function handleEmailSend(job: JobOf<'email.send'>, ctx: JobContext): Promise<void> {
  const ref = { emailId: job.payload.emailId, tenantId: job.payload.tenantId ?? null }
  const logger = ctx.logger.child(ref)
  const [row] = await ctx.db.select().from(emailOutbox).where(outboxRowWhere(ref))
  if (!row) {
    logger.info('email.send: no outbox row (organisation deleted or row pruned), skipped')
    return
  }
  if (row.status !== 'pending' || !row.recipient || !row.subject || !row.html) {
    logger.info({ status: row.status }, 'email.send: already settled, not sent again')
    return
  }
  const message = {
    to: row.recipient,
    subject: row.subject,
    html: row.html,
    text: row.text ?? '',
    link: row.link ?? undefined,
    fromName: row.fromName ?? undefined,
    confidential: row.reason === SITE_INVITATION,
  }
  const result = await sendEmail(ctx.config, logger, message, ctx.platform.mailer)
  if (result.error) {
    throw new Error(`email.send failed: ${result.error}`)
  }
  await ctx.db
    .update(emailOutbox)
    .set({
      ...CLEARED_CONTENT,
      status: result.delivered ? 'sent' : 'logged',
      providerId: result.id ?? null,
      sentAt: new Date(),
    })
    .where(and(outboxRowWhere(ref), eq(emailOutbox.status, 'pending')))
  logger.info(
    { reason: row.reason, delivered: result.delivered, providerId: result.id },
    'email.send: sent'
  )
}
