/**
 * The relay (#389): the queue consumer and the cron entry hand each message, and each tick, to the
 * Worker's OWN `fetch` over the `SELF` service binding, so the work runs where requests are placed
 * (`[placement]`), near the database, and not wherever Cloudflare ran the consumer or the trigger.
 * It is a `fetch` to the default entrypoint, never RPC or a named entrypoint: placement ignores
 * both. This rests on observed placement behaviour (the #389 probe), not a documented guarantee.
 *
 * Two halves, both here:
 *
 * - `cloudflareDispatch(env, config)` is the platform's `dispatch` member (kit-core's neutral
 *   `Dispatcher`): one `POST /__internal/dispatch` per message or tick, the verdict read from the
 *   answer. `null` without the `SELF` binding or the `INTERNAL_DISPATCH_SECRET` secret (tests,
 *   plain Node, a copy that has not added them): the consumer and the cron entry then run the
 *   work in-process, as they always did.
 * - `withInternalDispatch(host, fetch)` wraps the Worker's `fetch` (`worker.ts`) and answers that
 *   path BEFORE the Hono app, so no middleware, CORS or auth sees it. It admits a request only when
 *   its `x-internal-dispatch` header equals the secret (compared in constant time, over SHA-256
 *   digests) AND its URL's host is `DISPATCH_HOST`. A request from the internet carries a hostname
 *   routed to the Worker, never a `.internal` one. `request.cf` proves nothing: a queue consumer's
 *   self-call carries it (#418). Anything else is handed to the app unchanged, which answers it as
 *   it answers any unknown path: a refused request cannot be told from a path that does not exist.
 *
 * The admitted request runs kit-core's own `runJob` / `dispatchScheduled`, never `platform.dispatch`
 * again, so a relayed message is never relayed twice.
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import { hashToken, safeEqual } from '@rocketflare/kit-core/crypto/internal/hash'
import { runJob } from '@rocketflare/kit-core/jobs/internal/consumer'
import { dispatchScheduled } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { CronVerdict, Dispatcher, JobVerdict } from '@rocketflare/kit-core/platform/types'
import { invocationOf } from './internal/invocation'

/** The route the relay posts to. Answered by `withInternalDispatch`, never by the app. */
export const DISPATCH_PATH = '/__internal/dispatch'

/** The relay's host: `.internal` is reserved, so only a call over a binding carries it. */
export const DISPATCH_HOST = 'dispatch.internal'

/** The header carrying `INTERNAL_DISPATCH_SECRET`. */
export const DISPATCH_SECRET_HEADER = 'x-internal-dispatch'

/** The binding this file reads: the Worker's own default entrypoint (`[[services]]`, both tomls). */
export interface DispatchBindings {
  SELF?: Fetcher
}

/** One relayed unit of work, as the route's body. */
type DispatchBody =
  | { kind: 'job'; envelope: unknown; attempts: number }
  | { kind: 'cron'; cron: string; scheduledTime: number }

/**
 * The platform's relay, or `null` without the `SELF` binding or the secret: the work then runs in
 * the invocation that received it.
 */
export function cloudflareDispatch(
  env: DispatchBindings,
  config: Pick<CoreConfig, 'INTERNAL_DISPATCH_SECRET'>
): Dispatcher | null {
  const worker = env.SELF
  const secret = config.INTERNAL_DISPATCH_SECRET
  if (!worker || !secret) return null
  const post = async (body: DispatchBody): Promise<unknown> => {
    // A service binding reaches the Worker whatever the URL names; the gate reads the host.
    const res = await worker.fetch(`https://${DISPATCH_HOST}${DISPATCH_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [DISPATCH_SECRET_HEADER]: secret },
      body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`dispatch: the relay answered ${res.status}`)
    return res.json()
  }
  return {
    async job(envelope, attempts) {
      return jobVerdictOf(await post({ kind: 'job', envelope, attempts }))
    },
    async cron(cron, scheduledTime) {
      return cronVerdictOf(await post({ kind: 'cron', cron, scheduledTime }))
    },
  }
}

function jobVerdictOf(value: unknown): JobVerdict {
  const v = value as { ack?: unknown; retry?: unknown; delaySeconds?: unknown } | null
  if (v?.ack === true) return { ack: true }
  if (v?.retry === true && typeof v.delaySeconds === 'number') {
    return { retry: true, delaySeconds: v.delaySeconds }
  }
  throw new Error('dispatch: the relay answered no verdict')
}

function cronVerdictOf(value: unknown): CronVerdict {
  const v = value as { tasks?: unknown; failed?: unknown } | null
  if (typeof v?.tasks === 'number' && typeof v.failed === 'number') {
    return { tasks: v.tasks, failed: v.failed }
  }
  throw new Error('dispatch: the relay answered no cron report')
}

/** The body, or `null` when it is not one the relay sends. */
function dispatchBodyOf(value: unknown): DispatchBody | null {
  const v = value as Record<string, unknown> | null
  if (v?.kind === 'job' && Number.isInteger(v.attempts) && (v.attempts as number) >= 1) {
    return { kind: 'job', envelope: v.envelope, attempts: v.attempts as number }
  }
  if (v?.kind === 'cron' && typeof v.cron === 'string' && typeof v.scheduledTime === 'number') {
    return { kind: 'cron', cron: v.cron, scheduledTime: v.scheduledTime }
  }
  return null
}

/**
 * Whether `request` may run relayed work: the relay's host, and the secret header equal to the
 * configured secret. No secret configured admits nothing.
 */
async function admitsDispatch(request: Request, secret: string | undefined): Promise<boolean> {
  if (new URL(request.url).hostname !== DISPATCH_HOST) return false
  const given = request.headers.get(DISPATCH_SECRET_HEADER)
  if (!secret || given === null) return false
  // Digests first: equal lengths whatever was sent, so the compare's time says nothing.
  return safeEqual(await hashToken(given), await hashToken(secret))
}

type FetchHandler<E> = (
  request: Request,
  env: E,
  ctx: ExecutionContext
) => Response | Promise<Response>

/** The Worker's `fetch` with the relay's route in front of it (`worker.ts`). */
export function withInternalDispatch<E extends RegisteredBindings>(
  host: CoreHost & EnvHost<E>,
  next: FetchHandler<E>
): FetchHandler<E> {
  return async (request, env, ctx) => {
    if (request.method !== 'POST' || new URL(request.url).pathname !== DISPATCH_PATH) {
      return next(request, env, ctx)
    }
    const config = host.config(env)
    if (!(await admitsDispatch(request, config.INTERNAL_DISPATCH_SECRET))) {
      return next(request, env, ctx)
    }
    const body = dispatchBodyOf(await request.json().catch(() => null))
    if (!body) return new Response(null, { status: 400 })
    const platform = host.platform(env, config)
    if (body.kind === 'job') {
      const logger = loggerFor(config, { handler: 'dispatch', kind: 'job' }, platform.telemetry)
      const verdict = await runJob(body.envelope, body.attempts, {
        env,
        config,
        logger,
        platform,
        units: host.units,
        contracts: host.contracts,
        createDb: () => host.database(env, config),
      })
      return Response.json(verdict)
    }
    const reports = await dispatchScheduled(host, invocationOf(host, env, ctx), body.cron)
    const verdict: CronVerdict = {
      tasks: reports.length,
      failed: reports.filter(r => r.status === 'failed').length,
    }
    return Response.json(verdict)
  }
}
