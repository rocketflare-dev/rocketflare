/**
 * The Worker's `scheduled` entry: `scheduledHandler(host)` turns Cloudflare's `ScheduledController`
 * into the one thing the dispatch reads — the cron expression — and runs kit-core's
 * `dispatchScheduled` over an invocation built from the app's host (`./invocation.ts`). Config is
 * validated like `fetch`: invalid config throws before any task runs.
 *
 * Local testing against `wrangler dev`:
 *   curl "http://localhost:3001/cdn-cgi/local/scheduled?cron=0+4+*+*+*"
 */
import type { RegisteredBindings } from '@rocketflare/shared/kit/registry'
import { dispatchScheduled } from '../../api/scheduled'
import type { CoreHost, EnvHost } from '../host'
import { invocationOf } from './invocation'

/** The Worker's `scheduled` handler for the app's host (`worker.ts`). */
export function scheduledHandler<E extends RegisteredBindings>(host: CoreHost & EnvHost<E>) {
  return async (controller: ScheduledController, env: E, ctx: ExecutionContext): Promise<void> => {
    await dispatchScheduled(host, invocationOf(host, env, ctx), controller.cron)
  }
}
