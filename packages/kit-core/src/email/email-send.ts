/**
 * `email.send`: deliver a pre-rendered email through `services/email.ts`. A provider
 * failure is thrown so the consumer retries with backoff; the "sender not configured" dev fallback is
 * a successful outcome (logged, `delivered: false`, no error) and is acked.
 */
import type { JobOf } from '@rocketflare/kit-contracts/registry/jobs'
import { sendEmail } from './outbound'
import type { JobContext } from '../jobs/internal/consumer'

export async function handleEmailSend(job: JobOf<'email.send'>, ctx: JobContext): Promise<void> {
  const { to, subject, html, text, link, reason, tenantId } = job.payload
  const logger = ctx.logger.child({ reason, tenantId })
  const message = { to, subject, html, text: text ?? '', link }
  const result = await sendEmail(ctx.config, logger, message, ctx.platform.mailer)
  if (result.error) {
    throw new Error(`email.send failed: ${result.error}`)
  }
  logger.info({ delivered: result.delivered, providerId: result.id }, 'email.send: sent')
}
