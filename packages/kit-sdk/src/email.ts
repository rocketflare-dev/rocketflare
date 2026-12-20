/**
 * Email: the layout a unit's outbound messages are drawn in (below), and inbound email: `EmailCtx`
 * for a `ServerPlugin.emailHandlers` entry.
 *
 * It is `CronCtx` under another name, because the host builds it the same way — config validated,
 * one DB client for the message, a `waitUntil` that genuinely exists — and it keeps the cron's rule
 * that there is NO ambient tenant: an inbound message names an address, not an organisation, and
 * which tenant it belongs to is the handler's decision (a per-tenant token in the subaddress, a
 * settings row), made before any write.
 *
 * The handler itself stays short: store the raw message (`message.raw`, at most 25 MiB), write a
 * row, `ctx.enqueue` the parsing. A throw is a temporary failure the sending server retries; a
 * message the handler wants bounced is `message.setReject(reason)`.
 */

import type { RegisteredEmailMessage } from '@rocketflare/kit-contracts/registry/registry'
import type {
  EmailHandler as CoreEmailHandler,
  EmailContext,
} from '@rocketflare/kit-core/email/internal/inbound'
import {
  enqueueOutboxEmail,
  queueEmail as queueOutboxEmail,
  writeOutboxEmail,
} from '@rocketflare/kit-core/email/internal/outbox'
import { requireJobsQueue } from '@rocketflare/kit-core/jobs/internal/producer'
import type { InboundEmail } from '@rocketflare/kit-core/platform/types'
import { type BackgroundMethods, backgroundMethods } from './jobs'
import type { PluginContext } from './types'

export {
  EMAIL_CATCH_ALL,
  emailLocalPart,
  emailSubaddress,
} from '@rocketflare/kit-core/email/internal/email-address'
export type { EmailContext } from '@rocketflare/kit-core/email/internal/inbound'

/**
 * Outbound: the kit's own email layout, so a unit's messages look like the kit's. `emailShell(
 * ctx.config, subject, bodyHtml)` is the whole document (the app's name above, "Sent by …" below),
 * `emailButton(url, label)` the call to action, `escapeHtml` for every value put in a body. Send
 * the result with `queueEmail(ctx, …)` (below; `writeEmail` then `enqueueEmail` to write it inside a
 * transaction), never inline and never as a hand-built `email.send`
 * job: that job carries the id of an outbox row, not the message.
 */
export {
  emailButton,
  emailShell,
  escapeHtml,
} from '@rocketflare/kit-core/email/internal/layout'

/** A transactional email a unit queues: the rendered message, why, and its organisation. */
export interface QueuedEmail {
  to: string
  subject: string
  html: string
  text?: string
  /** The one URL the recipient must reach: logged prominently where no sender is configured. */
  link?: string
  /** Why it is sent (`<unit id>.<what>`), kept on the outbox row after the send for support. */
  reason: string
  /** The organisation it is for; `null` for a message tied to none. */
  tenantId: string | null
}

/**
 * Queue a transactional email from any context (a route's, a job's, a cron task's, an inbound
 * email's): the message is written to the kit's `email_outbox` row on `ctx.db`, and the `email.send`
 * job carries only that row's id, so the recipient and the message never travel in a queue
 * message. The kit's handler sends it and clears the row's content. It writes the row AND enqueues
 * the job at once, so call it after your own transaction has committed, on `ctx.db`, never with a
 * transaction's handle: a job enqueued before the commit can run before the row is visible, find
 * nothing, and the email is never sent. Where the row should commit with its cause, use
 * `writeEmail` inside the transaction and `enqueueEmail` after it (below). Answers the row's id. A
 * deployment without `JOBS_QUEUE` throws before anything is written.
 */
export async function queueEmail(
  ctx: Pick<PluginContext, 'db' | 'platform' | 'actor'>,
  email: QueuedEmail
): Promise<{ emailId: string }> {
  const { emailId } = await queueOutboxEmail(ctx.db, ctx.platform.jobs, {
    ...email,
    text: email.text ?? '',
  })
  return { emailId }
}

/** A written outbox row, as its `email.send` job names it: `writeEmail` answers it. */
export interface EmailRef {
  emailId: string
  /** The organisation the row is for; `null` for a message tied to none. */
  tenantId: string | null
}

/**
 * The first half of `queueEmail`, for an email that must commit with the change that caused it:
 * write the outbox row on `ctx.db`, the transaction's handle (`{ ...ctx, db: tx }`), and enqueue
 * nothing. Hand the answer to `enqueueEmail` once the transaction has committed; a rollback takes
 * the row with it, and nothing was queued. A deployment without `JOBS_QUEUE` throws before
 * anything is written, so the cause rolls back rather than commit an email no job will send.
 */
export async function writeEmail(
  ctx: Pick<PluginContext, 'db' | 'platform' | 'actor'>,
  email: QueuedEmail
): Promise<EmailRef> {
  requireJobsQueue(ctx.platform.jobs)
  const { emailId, tenantId } = await writeOutboxEmail(ctx.db, {
    ...email,
    text: email.text ?? '',
  })
  return { emailId, tenantId }
}

/**
 * The second half: queue the `email.send` job for a row `writeEmail` wrote, AFTER its transaction
 * has committed (never inside it: the job could run before the row is visible and drop it). The
 * job carries the ref alone. A failure between the commit and this call leaves the row `pending`
 * and unsent: the outbox's nightly sweep marks it `expired` and clears it after seven days, and
 * resends nothing.
 */
export async function enqueueEmail(
  ctx: Pick<PluginContext, 'platform' | 'actor'>,
  ref: EmailRef
): Promise<void> {
  await enqueueOutboxEmail(ctx.platform.jobs, { emailId: ref.emailId, tenantId: ref.tenantId })
}

/**
 * The message a plugin's handler receives: the runtime's own, as the app registers it
 * (`KitRegistry['emailMessage']`, `src/env.ts`: Cloudflare's `ForwardableEmailMessage`), so a
 * handler may use every member of it; the neutral `InboundEmail` when nothing is registered.
 */
export type PluginEmailMessage =
  RegisteredEmailMessage<InboundEmail> extends infer M extends InboundEmail ? M : InboundEmail

/**
 * A `ServerPlugin.emailHandlers` entry, typed against the runtime's message
 * (`PluginEmailMessage`); the kit's dispatch reads only the neutral `InboundEmail` part.
 */
export interface EmailHandler extends CoreEmailHandler<PluginEmailMessage> {}

/** One inbound message's context. */
export interface EmailCtx extends PluginContext, BackgroundMethods {
  waitUntil(promise: Promise<unknown>): void
}

/** Adapt the core `EmailContext`. The only place a plugin's email half names a core internal. */
export function emailCtx(ctx: EmailContext): EmailCtx {
  return {
    db: ctx.db,
    config: ctx.config,
    logger: ctx.logger,
    env: ctx.env,
    platform: ctx.platform,
    units: ctx.units,
    contracts: ctx.contracts,
    actor: ctx.actor,
    waitUntil: ctx.waitUntil,
    ...backgroundMethods(ctx),
  }
}
