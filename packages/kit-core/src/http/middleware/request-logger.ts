/**
 * Request id + hono-pino request logging. Runs FIRST (before config) so every
 * later failure — including config validation — carries a `requestId`. Because it precedes
 * `configMiddleware` it calls the app's loader itself (`requestLogger(kit.config)`); if that throws it falls back to a
 * plain `info` logger and lets `configMiddleware` raise the real error one step later.
 *
 * The root pino logger is memoised per env object (one per isolate in production). Given the app's
 * platform factory (`requestLogger(kit.config, kit.platform)`), the root logger takes the log
 * transmit of the platform's `telemetry` (`observability/telemetry.ts`), built once per env.
 */

import type { MiddlewareHandler } from 'hono'
import { requestId } from 'hono/request-id'
import { pinoLogger } from 'hono-pino'
import { scopedTenantOf, tenantScopeMode } from '../../db/client'
import type { LoggedError } from '../../observability/log-error'
import { serializeError } from '../../observability/log-error'
import { createLogger, type Logger, loggerOptionsFor } from '../../observability/logger'
import type { Telemetry } from '../../observability/telemetry'
import type { ConfigLoader, PlatformFactory } from '../../platform/host'
import type { AppContext, AppEnv } from '../types'

const rootLoggers = new WeakMap<object, Logger>()

/** Fallback used only when the env fails validation; the real error surfaces from configMiddleware. */
export const fallbackLogger: Logger = createLogger({ level: 'info' })

function rootLoggerFor<E>(env: object, load: ConfigLoader, platform?: PlatformFactory<E>): Logger {
  const cached = rootLoggers.get(env)
  if (cached) return cached
  let logger: Logger
  try {
    const config = load(env)
    let telemetry: Telemetry | null | undefined
    try {
      telemetry = platform?.(env as E, config).telemetry
    } catch {
      // `platformMiddleware` builds it again for the request and raises the real error there.
    }
    logger = createLogger(loggerOptionsFor(config, {}, telemetry))
  } catch {
    return fallbackLogger
  }
  rootLoggers.set(env, logger)
  return logger
}

/**
 * The path as it goes into a log line: the token in `/api/invite/:token` is a credential until the
 * invitation is accepted, so it never reaches the logs.
 */
export function requestLogPath(path: string): string {
  return path.replace(/^\/api\/invite\/[^/]+/, '/api/invite/[redacted]')
}

/** Row-level security for this request: on in this deployment, and holding its database handle. */
function rlsBindings(c: AppContext) {
  const config = c.get('config')
  const db = c.get('db')
  if (!config || !db) return {}
  return {
    rls: {
      enabled: tenantScopeMode(config) === 'enforce',
      scoped: scopedTenantOf(db) !== undefined,
    },
  }
}

/** `hono/request-id`: honours an incoming `X-Request-Id`, else `crypto.randomUUID()`; echoed on the response. */
export const requestIdMiddleware: MiddlewareHandler<AppEnv> = requestId()

/**
 * hono-pino: `c.get('logger')` + one line per response, its level from the config `load` gives
 * (the app's `kit.config`). Mount right after `requestIdMiddleware`. `platform` (the app's
 * `kit.platform`) is read only for its `telemetry`; without it, no transmit.
 */
export const requestLogger = <E>(
  load: ConfigLoader,
  platform?: PlatformFactory<E>
): MiddlewareHandler<AppEnv> =>
  pinoLogger({
    pino: c => rootLoggerFor(c.env as object, load, platform),
    http: {
      // hono-pino reads `requestId` from context (set by requestIdMiddleware just before).
      referRequestIdKey: 'requestId',
      // One compact line per request; the defaults dump every request/response header.
      onReqBindings: c => ({ req: { method: c.req.method, url: requestLogPath(c.req.path) } }),
      onResBindings: c => ({ res: { status: c.res.status }, ...rlsBindings(c as AppContext) }),
      // hono-pino's default message is the raw `c.error.message`: a failed query's values. The
      // error's scrubbed message instead (`serializeError`).
      onResMessage: c =>
        c.error ? (serializeError(c.error) as LoggedError).message : 'Request completed',
    },
  }) as unknown as MiddlewareHandler<AppEnv>
