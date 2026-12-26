/**
 * pino factory for every context. Request logging goes through hono-pino
 * (`middleware/request-logger.ts`) which wraps a logger from here; queue/scheduled/scripts call
 * `createLogger` directly. Workers have no stdout: pino's `browser` mode writes structured
 * objects via `console.*`, which `[observability.logs]` ships as JSON. In `APP_ENV=development`
 * the `hono-pino/debug-log` writer pretty-prints instead.
 */
import { createHandler as debugLog } from 'hono-pino/debug-log'
import pino from 'pino'
import type { CoreConfig } from '../config'
import type { AppConfig } from '../config/registry'
import { type LoggedError, scrubLogFields, serializeError } from './log-error'
import type { Telemetry } from './telemetry'

export type Logger = pino.Logger
export type LogLevel = AppConfig['LOG_LEVEL']

export interface LoggerOptions {
  level: LogLevel
  /** Human-readable output (development only). */
  pretty?: boolean
  /** Fields attached to every line, e.g. `{ env, release }`. */
  base?: Record<string, unknown>
  /**
   * A second destination for every line at or above its level: pino's browser `transmit`, so on
   * the Worker (pino's browser build) and not under Node, where only the line itself is written.
   * The app's `platform.telemetry.logTransmit` (`./telemetry`) reaches it through
   * `loggerOptionsFor`.
   */
  transmit?: LogTransmit
}

/** pino's browser `transmit`: `send` receives each line at or above `level` (the logger's, unset). */
export interface LogTransmit {
  level?: string
  // biome-ignore lint/suspicious/noExplicitAny: pino's own LogEvent, handed over untouched
  send: (level: string, event: any) => void
}

/**
 * What pino is built with. Exported so a test can drive the browser build (the Worker's) with these
 * settings. Errors go through `serializeError`: named fields only, a failed query's values and
 * anything credential-shaped scrubbed, never pino's every-property `stdSerializers.err`.
 */
export function loggerSettings(options: LoggerOptions) {
  return {
    level: options.level,
    base: options.base ?? {},
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: serializeError, error: serializeError },
    // An Error under any other key, and a query-shaped object, never written as it is.
    formatters: { log: scrubLogFields },
    browser: {
      asObject: true,
      formatters: { log: scrubLogFields },
      ...(options.transmit && { transmit: options.transmit }),
      // Run the serializers in a Worker too: without this an Error reaches console.* raw and logs as `{}`.
      serialize: true,
      ...(options.pretty
        ? {
            write: debugLog({
              colorEnabled: true,
              normalLogFormat: '[{time}] {levelLabel} - {msg} {bindings}',
              bindingsFormatter: bindings =>
                bindings && Object.keys(bindings).length > 0 ? JSON.stringify(bindings) : '',
              timeFormatter: time =>
                time
                  ? new Date(time).toLocaleTimeString('en-GB', {
                      hour12: false,
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : '',
            }),
          }
        : {}),
    },
  }
}

export function createLogger(options: LoggerOptions): Logger {
  // `base` as a child's bindings: the browser build ignores it as a setting.
  const { base, ...settings } = loggerSettings(options)
  return guardLoneErrors(pino({ ...settings, base: {} }).child({ ...base }))
}

const LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])

/**
 * A lone Error (`logger.error(err)`) is logged as `{ err }` under its scrubbed message, on the
 * logger and every child. Left to pino, the browser build (the Worker's) sends a lone Error through
 * its own every-property serializer, and the Node build writes its raw message as `msg`: either
 * would write a failed query's values that `serializeError` keeps out.
 */
function guardLoneErrors(logger: Logger): Logger {
  return new Proxy(logger, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      if (prop === 'child') {
        return (...args: unknown[]) => guardLoneErrors(value.apply(target, args))
      }
      if (typeof prop !== 'string' || !LEVELS.has(prop)) return value
      return (...args: unknown[]) => {
        const [first, ...rest] = args
        if (!(first instanceof Error)) {
          // The fields scrubbed here too, so a log transmit (which never sees `formatters.log`)
          // receives them as the line is written.
          const fields =
            typeof first === 'object' && first !== null && !Array.isArray(first)
              ? scrubLogFields(first as Record<string, unknown>)
              : first
          return value.apply(target, fields === first ? args : [fields, ...rest])
        }
        const { message } = serializeError(first) as LoggedError
        return value.apply(target, [{ err: first }, ...(rest.length > 0 ? rest : [message])])
      }
    },
  })
}

/**
 * Logger options derived from validated config — the one mapping every entry point uses. An entry
 * point passes its platform's `telemetry`, whose `logTransmit` becomes the logger's `transmit`.
 */
export function loggerOptionsFor(
  cfg: CoreConfig,
  extra: Record<string, unknown> = {},
  telemetry?: Telemetry | null
): LoggerOptions {
  const transmit = telemetry?.logTransmit
  return {
    level: cfg.LOG_LEVEL,
    pretty: cfg.APP_ENV === 'development',
    base: { env: cfg.APP_ENV, release: cfg.RELEASE_VERSION, ...extra },
    ...(transmit && { transmit }),
  }
}

/** Convenience for non-request contexts: `loggerFor(cfg, { handler: 'scheduled' }, telemetry)`. */
export function loggerFor(
  cfg: CoreConfig,
  extra: Record<string, unknown> = {},
  telemetry?: Telemetry | null
): Logger {
  return createLogger(loggerOptionsFor(cfg, extra, telemetry))
}
