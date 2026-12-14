/**
 * Inbound email dispatcher: the Worker's `email` handler, reached through Cloudflare Email
 * Routing when a rule's action is "Send to a Worker". Core handles no address itself — every
 * handler comes from a unit's `emailHandlers` (an installed plugin's `ServerPlugin.emailHandlers`), keyed by the LOCAL PART of
 * the recipient (`receipts` takes `receipts@…` and `receipts+anything@…`), with `*` as the
 * catch-all. A message no handler claims is rejected with a permanent SMTP error, so a typo'd
 * address bounces rather than vanishing.
 *
 * The context is the cron's `TaskContext` shape on purpose — config validated as `fetch` does it,
 * the message's platform, one DB client per message closed after everything the handler deferred,
 * a logger tagged with the handler — so a
 * plugin adapts it with `emailCtx` exactly as it adapts a cron with `cronCtx`. Keep the handler
 * itself short: store the raw message, write a row, enqueue the real work. Email Workers run under
 * the ordinary CPU limit, and a message the handler throws on is retried by the sending server
 * (a temporary failure), never silently dropped.
 *
 * The Worker's `email` entry (`@rocketflare/kit-platform-cloudflare/email`) builds the invocation
 * and calls `dispatchEmail`; the dispatch reads only the neutral `InboundEmail`.
 */

import { platformActingAs } from '../../jobs/internal/job-actor'
import type { TaskContext } from '../../jobs/internal/scheduled'
import { loggerFor } from '../../observability/logger'
import { systemActor } from '../../permissions/internal/system-actor'
import type { CoreHost, Invocation } from '../../platform/host'
import type { InboundEmail } from '../../platform/types'
import { type CoreUnit, KIT_UNIT_IDS } from '../../units/units'
import { EMAIL_CATCH_ALL, emailLocalPart } from './email-address'

export { EMAIL_CATCH_ALL, emailLocalPart, emailSubaddress } from './email-address'

/** What an email handler is given — the cron's context, for the same reasons. */
export type EmailContext = TaskContext

/**
 * One handler, generic over the message type it is written against: kit-core dispatches the
 * neutral `InboundEmail`; a plugin's handler (`@rocketflare/kit-sdk/email`) is typed against the
 * runtime's message, which is one. `handle` is a METHOD so such a handler still fits here.
 */
export interface EmailHandler<M extends InboundEmail = InboundEmail> {
  /**
   * The recipient's local part this handler owns, lower-case and without a `+tag` (`receipts`), or
   * `*` for every address no other handler claims. Two plugins claiming one local part is a
   * `packages/kit-testkit/checks/config/plugins.test.ts` failure; at runtime the first installed wins.
   */
  localPart: string
  /** A name for the logs. */
  name: string
  handle(message: M, ctx: EmailContext): Promise<void>
}

/** The handler for `to`: an exact local-part match first, then the catch-all, else undefined. */
export function resolveEmailHandler(
  to: string,
  registry: readonly EmailHandler[]
): EmailHandler | undefined {
  const local = emailLocalPart(to)
  return (
    registry.find(h => h.localPart === local) ?? registry.find(h => h.localPart === EMAIL_CATCH_ALL)
  )
}

/** Every unit's handlers, in list order. Derived per message, never at import. */
export function emailHandlersOf(units: readonly CoreUnit[]): readonly EmailHandler[] {
  return units.flatMap(unit => unit.emailHandlers ?? [])
}

/**
 * Routes one message in one invocation over the host's units. `registry` replaces the derived
 * handlers for a test. The handle is opened only once a handler claims the message, and closed
 * through `closeWhenSettled`.
 */
export async function dispatchEmail(
  host: CoreHost,
  inv: Invocation,
  message: InboundEmail,
  registry: readonly EmailHandler[] = emailHandlersOf(host.units)
): Promise<void> {
  const { env, config, platform } = inv
  const logger = loggerFor(config, { handler: 'email' }, platform.telemetry)
  const handler = resolveEmailHandler(message.to, registry)
  if (!handler) {
    // Addresses only, never the body or subject: a log line is not a mail archive.
    logger.warn({ to: message.to, from: message.from }, 'email: no handler for this recipient')
    message.setReject('Unknown recipient')
    return
  }

  const handle = inv.openDatabase()
  const handlerLogger = logger.child({ emailHandler: handler.name })
  // The unit whose handler claimed the message acts: nobody proved who sent it.
  const actor = systemActor(
    host.units.find(unit => unit.emailHandlers?.includes(handler))?.id ?? KIT_UNIT_IDS.core
  )
  try {
    await handler.handle(message, {
      env,
      config,
      db: handle.db,
      logger: handlerLogger,
      platform: platformActingAs(platform, actor),
      actor,
      units: host.units,
      contracts: host.contracts,
      waitUntil: p => inv.waitUntil(p),
    })
  } catch (error) {
    // Rethrown: an exception is a temporary failure, so the sending server retries. Rejecting here
    // would turn a database blip into a permanent bounce.
    handlerLogger.error({ err: error, to: message.to }, 'email: handler failed')
    throw error
  } finally {
    await inv.closeWhenSettled(handle.close)
  }
}
