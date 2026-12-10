/**
 * The Worker's `scheduled` entry: `scheduledHandler(host)` turns Cloudflare's `ScheduledController`
 * into the one thing the dispatch reads — the cron expression — and hands it to kit-core's
 * `relayScheduled` over an invocation built from the app's host (`./internal/invocation.ts`):
 * through the platform's relay (`./dispatch.ts`, the Worker's own placed `fetch`) when it has
 * one, else `dispatchScheduled` in this invocation. Config is validated like `fetch`: invalid
 * config throws before any task runs.
 *
 * Local testing against `pnpm dev` (the Worker runs inside Vite, on the one dev port):
 *   curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=0+4+*+*+*"
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { relayScheduled } from '@rocketflare/kit-core/jobs/internal/scheduled'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import { invocationOf } from './internal/invocation'

/** The Worker's `scheduled` handler for the app's host (`worker.ts`). */
export function scheduledHandler<E extends RegisteredBindings>(host: CoreHost & EnvHost<E>) {
  return async (controller: ScheduledController, env: E, ctx: ExecutionContext): Promise<void> => {
    const inv = invocationOf(host, env, ctx)
    await relayScheduled(host, inv, controller.cron, controller.scheduledTime)
  }
}
