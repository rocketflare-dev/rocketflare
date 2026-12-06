/**
 * The Worker's `email` entry: `emailHandler(host)` runs kit-core's `dispatchEmail` over an
 * invocation built from the app's host (`./internal/invocation.ts`).
 *
 * The message is passed as it arrives, not copied field by field into an `InboundEmail` as the
 * queue entry copies its batch: Cloudflare's `ForwardableEmailMessage` already IS an
 * `InboundEmail`, and a plugin's handler is typed against the runtime's message
 * (`EmailHandler` in `@rocketflare/kit-sdk/email`) and may use a member the neutral type does not
 * name (`reply`). The dispatch itself reads only the neutral members.
 *
 * Local testing against `pnpm dev` (the Worker runs inside Vite, on the one dev port):
 *   curl -X POST 'http://localhost:3000/cdn-cgi/handler/email?from=me@example.com&to=receipts@example.com' \
 *     --data-binary @message.eml
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { dispatchEmail } from '@rocketflare/kit-core/email/internal/inbound'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import { invocationOf } from './internal/invocation'

/** The Worker's `email` handler for the app's host (`worker.ts`). */
export function emailHandler<E extends RegisteredBindings>(host: CoreHost & EnvHost<E>) {
  return async (message: ForwardableEmailMessage, env: E, ctx: ExecutionContext): Promise<void> => {
    await dispatchEmail(host, invocationOf(host, env, ctx), message)
  }
}
