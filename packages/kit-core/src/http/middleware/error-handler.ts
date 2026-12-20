/**
 * `app.onError` + `app.notFound`: the ONLY place errors become responses, always in the
 * shared envelope `{ error, statusCode, code?, details? }`. Mapping:
 *   ApiError → its own status/body · HTTPException (Hono built-ins) → status + message ·
 *   ZodError → 400 validation_failed with issues · infrastructure faults (42501, connection)
 *   → typed 500/503 · anything else → 500 with the message hidden outside development.
 * A message names an organisation in the app's word (`ORG_WORD`, `inOrgWords`): "Organisation is
 * suspended" reads "Project is suspended" in an app whose brand calls the tenant a project.
 * Registered first so even config-validation failures get the envelope and a log line.
 */
import { inOrgWords } from '@rocketflare/kit-contracts/branding'
import type { ApiErrorBody } from '@rocketflare/kit-contracts/errors'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { ErrorHandler, NotFoundHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ZodError } from 'zod'
import { orgWordsOf } from '../../config'
import {
  classifyInfrastructureError,
  type InfrastructureFault,
  isApiError,
  mapInfrastructureError,
  RateLimitedError,
  ValidationError,
} from '../errors'
import type { AppContext, AppEnv } from '../types'
import { fallbackLogger, requestLogPath } from './request-logger'

/** One fixed, greppable line per fault — production has structured logs and nothing else. */
const FAULT_MESSAGES: Record<InfrastructureFault, string> = {
  tenant_isolation_violation:
    'TENANT ISOLATION VIOLATION: a row-level security policy rejected a write',
  tenant_scope_conflict: 'TENANT SCOPE CONFLICT: a nested scope asked for a different tenant',
  database_unavailable: 'DATABASE UNAVAILABLE: could not obtain a database connection',
}

export function notFoundBody(path: string): ApiErrorBody {
  return { error: `Not found: ${path}`, statusCode: 404, code: ERROR_CODES.notFound }
}

export const notFoundHandler: NotFoundHandler<AppEnv> = c => c.json(notFoundBody(c.req.path), 404)

function safeGet<K extends keyof AppEnv['Variables']>(c: AppContext, key: K) {
  try {
    return c.get(key)
  } catch {
    return undefined
  }
}

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const logger = safeGet(c, 'logger') ?? fallbackLogger
  const requestId = safeGet(c, 'requestId')
  const config = safeGet(c, 'config')
  const isDev = config?.APP_ENV === 'development'
  // The person reads the message: it names the tenant as the app does.
  const words = config ? orgWordsOf(config) : null
  const worded = (message: string) => (words ? inOrgWords(message, words) : message)

  const fault = classifyInfrastructureError(err)
  if (fault) {
    logger.error(
      { event: fault, path: requestLogPath(c.req.path), method: c.req.method, err },
      FAULT_MESSAGES[fault]
    )
  }

  const mapped =
    mapInfrastructureError(err) ?? (err instanceof ZodError ? new ValidationError(err.issues) : err)

  if (isApiError(mapped)) {
    if (mapped.statusCode >= 500) logger.error({ err, requestId }, mapped.name)
    else logger.debug({ err: mapped, requestId }, mapped.name)
    if (mapped instanceof RateLimitedError && mapped.retryAfterSeconds) {
      c.header('Retry-After', String(mapped.retryAfterSeconds))
    }
    const body = mapped.toJSON()
    return c.json({ ...body, error: worded(body.error) }, mapped.statusCode as ContentfulStatusCode)
  }

  if (mapped instanceof HTTPException) {
    const body: ApiErrorBody = {
      error: worded(mapped.message || 'Request failed'),
      statusCode: mapped.status,
    }
    return c.json(body, mapped.status as ContentfulStatusCode)
  }

  logger.error(
    { err, requestId, path: requestLogPath(c.req.path), method: c.req.method },
    'Unhandled error'
  )
  const body: ApiErrorBody = {
    error: isDev && err instanceof Error ? err.message : 'Internal server error',
    statusCode: 500,
    details: requestId ? { requestId } : undefined,
  }
  return c.json(body, 500)
}
