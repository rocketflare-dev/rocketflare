/**
 * The ONLY sanctioned way to read auth in a route.
 *   `const { db, tenantId, user } = withAuthAndDb(c)`  — tenant required: 403 `no_tenant` /
 *                                                        `pending_approval` when there is none
 *   `const { db, user } = withAuth(c)`                  — tenant-free (the caller's profile,
 *                                                        /admin)
 *   `const { db, user } = withAccountAuth(c)`           — tenant-free AND about the person's
 *                                                        whole account (create an organisation,
 *                                                        pending invitations, access requests):
 *                                                        403 `insufficient_scope` for an API key,
 *                                                        which acts only within its organisation
 * Never `c.get('auth' | 'db')` by hand in a route. `defer(fn)` runs a side effect through
 * `waitUntil` (awaited inline when there is no ExecutionContext — tests, Node tooling) and logs
 * instead of throwing, so an email or activity write can never fail the response. `realtime`
 * bundles that `defer` with the platform's hub for `realtime/internal/realtime.ts` nudges — routes
 * pass it to services, never address the hub themselves; a route with no `withAuth` builds the same
 * handle with `requestRealtime(c)`. `tracer` is the request's
 * Langfuse batcher (or the no-op) for `withAgentTrace` / `traceChatClient`.
 */
import type { PinoLogger } from 'hono-pino'
import type { AppConfig } from '../config/registry'
import { type Database, type DatabaseHandle, ownerDatabase } from '../db/client'
import { notificationAnnouncer } from '../events/internal/notification-events'
import { assertAccountSession } from '../identity/api-keys/internal/api-key-session'
import { noopTracer, type Tracer } from '../observability/internal/tracer'
import { requireUuid } from '../permissions/internal/assert-can'
import type { Defer } from '../platform/types'
import type { Realtime } from '../realtime/internal/realtime'
import type { User } from '../schema'
import { deferOrAwait } from './middleware/database'
import { noTenantError, requireAuth } from './middleware/internal/permissions'
import { platformOf } from './middleware/platform'
import { unitsOf } from './middleware/units'
import type { AppContext, AuthContext } from './types'

export type { Defer } from '../platform/types'

export interface TenantFreeRouteContext {
  auth: AuthContext
  user: User
  /** Null when the session has no membership — use `withAuthAndDb` to require one. */
  tenantId: string | null
  db: Database
  cfg: AppConfig
  logger: PinoLogger
  defer: Defer
  realtime: Realtime
  /** Per-request tracer; flushed by `tracerMiddleware` after the handler (streams flush themselves). */
  tracer: Tracer
}

export interface RouteContext extends TenantFreeRouteContext {
  tenantId: string
}

export function makeDefer(c: AppContext): Defer {
  return fn => {
    void deferOrAwait(c, () =>
      fn().catch(err => {
        c.get('logger').warn({ err }, 'Deferred side effect failed')
      })
    )
  }
}

/**
 * The request's `Realtime`: nudges through the platform's hub, notifications announced to the units
 * that subscribe. For a route that reads its session itself (`/auth`, an invitation's accept); every
 * other one has it as `withAuth(c).realtime`.
 */
export function requestRealtime(c: AppContext, defer: Defer = makeDefer(c)): Realtime {
  return {
    defer,
    hub: platformOf(c).realtime,
    announceNotifications: notificationAnnouncer(() => ({
      db: c.get('db'),
      platform: platformOf(c),
      units: unitsOf(c),
      logger: c.get('logger'),
    })),
  }
}

export function withAuth(c: AppContext): TenantFreeRouteContext {
  const auth = requireAuth(c)
  const defer = makeDefer(c)
  return {
    auth,
    user: auth.user,
    tenantId: auth.tenantId,
    db: c.get('db'),
    cfg: c.get('config'),
    logger: c.get('logger'),
    defer,
    realtime: requestRealtime(c, defer),
    tracer: safeTracer(c),
  }
}

/**
 * Tenant-free, and reaching past the current organisation into the person's account. An API key
 * belongs to ONE organisation: it may act there and on its creator's own profile, never on the
 * creator's other organisations, invitations or access requests — so a key is refused here.
 * Its `db` is the owner's handle: what the person belongs to spans organisations.
 */
export function withAccountAuth(c: AppContext): TenantFreeRouteContext {
  const ctx = withAuth(c)
  assertAccountSession(ctx.auth)
  return { ...ctx, db: ownerDatabase(ctx.db) }
}

/** A router mounted without `tracerMiddleware` (tests of a bare router) still gets a tracer. */
function safeTracer(c: AppContext): Tracer {
  try {
    return c.get('tracer') ?? noopTracer
  } catch {
    return noopTracer
  }
}

export function withAuthAndDb(c: AppContext): RouteContext {
  const ctx = withAuth(c)
  if (!ctx.tenantId) throw noTenantError(ctx.auth)
  return { ...ctx, tenantId: ctx.tenantId }
}

/**
 * A `:id`-style param that must be a UUID; anything else is a 404 (never a DB error). A service
 * that asserts its own ability takes the RAW param and calls `requireUuid` after that check, so a
 * caller without the permission still sees the 403 first.
 */
export function uuidParam(c: AppContext, name: string): string {
  return requireUuid(c.req.param(name), name)
}

/**
 * A SECOND database client for a streaming response (SSE). `databaseMiddleware` ends the request's
 * client in `waitUntil` as soon as the handler returns the Response — which for `streamSSE` is
 * before the stream body runs — so writes made while streaming need their own handle, closed in the
 * stream's `finally`. Opened with the middleware's own opener (`kit.database`), so the same driver
 * and URL.
 */
export function streamDatabase(c: AppContext): DatabaseHandle {
  const open = c.get('openDatabase')
  if (!open) throw new Error('streamDatabase: no database opener (databaseMiddleware not mounted)')
  return open()
}
