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
 * the result as the `email.send` job (`ctx.enqueue({ type: 'email.send', payload: { to, subject,
 * html, text, reason } })`), never inline.
 */
export {
  emailButton,
  emailShell,
  escapeHtml,
} from '@rocketflare/kit-core/email/internal/layout'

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
    ...(ctx.actor && { actor: ctx.actor }),
    waitUntil: ctx.waitUntil,
    ...backgroundMethods(ctx),
  }
}
