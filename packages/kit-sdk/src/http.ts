/**
 * `RequestCtx` — everything a plugin's route handler needs, as one injected object.
 *
 * A plugin route is a core route in every respect: `createRouter()`, `validate()` with a contract
 * from the plugin's own shared entry, an authorisation check, a tenant predicate on every query,
 * typed errors. What differs is only where it is REGISTERED (`ServerPlugin.mounts`) and how it
 * reaches the host — through this context rather than through nine imports.
 *
 * **The adapter is the seam.** `requestCtx(c)` reads the core `RouteContext` and nothing else
 * reads it, which is why `cfg` can stay `cfg` inside core while every plugin says `config`.
 *
 * The error helpers return `never` and THROW rather than returning an error to throw, so that
 * `if (!row) ctx.notFound('Note not found')` leaves `row` non-null on the next line —
 * `throw ctx.notFound(...)` narrows too but reads worse, and `return ctx.notFound(...)` does not
 * narrow at all.
 *
 * **That narrowing needs `ctx` to be EXPLICITLY annotated**, which is the one trap in this file:
 *
 *     const ctx: RequestCtx = requestCtx(c)   // narrows
 *     const ctx = requestCtx(c)               // does NOT narrow
 *
 * TypeScript applies never-return narrowing only when every name in the call target is explicitly
 * typed, and an inferred `const` is not. The inferred spelling still throws at runtime, so nothing
 * misbehaves — the compiler simply goes on believing the row may be undefined, and the resulting
 * error surfaces in whatever file next touches it rather than here.
 */

import { isEmbeddableImageMimeType, isEmbeddableMimeType } from '@rocketflare/kit-contracts/files'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import { RateLimitedError } from '@rocketflare/kit-core/http/errors'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { clientIp } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { pageWindow } from '@rocketflare/kit-core/http/pagination'
import { uuidParam, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext, AppEnv } from '@rocketflare/kit-core/http/types'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  type CookieJar as CoreCookieJar,
  clearFlowCookie as coreClearFlowCookie,
  cookieJar as coreCookieJar,
  readFlowCookie as coreReadFlowCookie,
  setFlowCookie as coreSetFlowCookie,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '@rocketflare/kit-core/identity/sessions/cookies'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import type { MiddlewareHandler } from 'hono'
import type { PluginAuth } from './auth'
import { type PersonCtx, personCtx } from './person'
import type { PluginContext } from './types'

export type { AppRouter } from '@rocketflare/kit-core/http/router'
export type { CookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
export type { PersonCtx, RequestVisibility } from './person'

/**
 * A unit's own cookies, as {@link cookieJar} hands them out: every `get`, `set` and `delete` names
 * a cookie under `__Host-<unitId>_`, or throws. `unitId` is the unit whose mount answered.
 */
export interface UnitCookieJar extends CoreCookieJar {
  readonly unitId: string
}

/** The kit's own cookies: never a unit's, whatever its id (a unit `oauth` owns no `__Host-oauth_state`). */
const KIT_COOKIE_NAMES: ReadonlySet<string> = new Set([
  SESSION_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
])

/** Throws unless `name` is `__Host-<unitId>_<something>` and not one of the kit's own cookies. */
function assertUnitCookieName(unitId: string, name: string): void {
  const prefix = `__Host-${unitId}_`
  if (KIT_COOKIE_NAMES.has(name) || !name.startsWith(prefix) || name.length === prefix.length) {
    throw new Error(
      `Cookie '${name}' is not the ${unitId} unit's own: name it '${prefix}…' (the kit's session and OAuth-state cookies are never a unit's)`
    )
  }
}

/**
 * The request's cookies and the response's `Set-Cookie`, scoped to the unit whose mount is
 * answering (a domain's, a plugin's, its public or outside mount): it reads, writes and clears only
 * cookies named `__Host-<unitId>_…`, so a unit never reads the session cookie's value nor writes
 * over a kit cookie. A core route (no unit stamped) gets none: it throws. On a local http app the
 * name is written under the port's dev name, as the session's.
 */
export function cookieJar(c: AppContext): UnitCookieJar {
  const unitId = c.get('unitId')
  if (unitId === undefined) {
    throw new Error("cookieJar: only a unit's own route has a cookie jar (no unit is stamped here)")
  }
  const jar = coreCookieJar(c)
  return {
    unitId,
    get: name => {
      assertUnitCookieName(unitId, name)
      return jar.get(name)
    },
    set: (name, value, options) => {
      assertUnitCookieName(unitId, name)
      jar.set(name, value, options)
    },
    delete: (name, options) => {
      assertUnitCookieName(unitId, name)
      jar.delete(name, options)
    },
  }
}

/**
 * A unit's own in-flight auth flow (an OAuth connect's state, PKCE verifier, return path), held in
 * a short-lived cookie the kit's own sign-in uses too: `setFlowCookie(cookieJar(c), name, value)`
 * writes a 10-minute HttpOnly, SameSite=Lax cookie, `readFlowCookie` reads it on the callback and
 * `clearFlowCookie` removes it. The name must be `__Host-<unit id>_…`, the unit's own: another
 * unit's prefix, a bare name and the kit's session and OAuth-state cookies throw.
 */
export function setFlowCookie(jar: UnitCookieJar, name: string, value: string): void {
  assertUnitCookieName(jar.unitId, name)
  coreSetFlowCookie(jar, name, value)
}

/** Read a unit's own flow cookie (`setFlowCookie` says which names). */
export function readFlowCookie(jar: UnitCookieJar, name: string): string | undefined {
  assertUnitCookieName(jar.unitId, name)
  return coreReadFlowCookie(jar, name)
}

/** Clear a unit's own flow cookie (`setFlowCookie` says which names). */
export function clearFlowCookie(jar: UnitCookieJar, name: string): void {
  assertUnitCookieName(jar.unitId, name)
  coreClearFlowCookie(jar, name)
}

export type {
  PluginMount,
  PluginPublicMount,
  PluginPublicMountOptions,
  PublicSiteCsp,
  PublicSiteFormPath,
  PublicSitesDeclaration,
} from './plugin-types'
/**
 * The three things a plugin builds a router out of. They are functions rather than context methods
 * because they run at MODULE scope, when the router is defined and no request exists yet.
 */
/** `{ limit, offset }` from a validated `?page=&pageSize=`, for a plugin's own query module. */
export { createRouter, pageWindow, validate }

/**
 * What a route handler is handed.
 *
 * Everything on it is already bound to THIS request and THIS tenant, which is the property that
 * matters: there is no method here that can be pointed at another organisation by accident, and a
 * `tenantId` parameter arriving from a client is therefore always a bug rather than sometimes one.
 */
export interface RequestCtx extends PersonCtx {
  // ---- reading the request ---------------------------------------------------------------------

  /**
   * A `:id`-style parameter that must be a UUID. Anything else is a 404, never a database error —
   * which also stops the route being a probe for which id shapes exist.
   */
  uuid(name: string): string
  /** The value `validate('json' | 'query' | 'param', schema)` already parsed. */
  valid<T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie'): T

  /**
   * Let a same-origin page FRAME this one response (`X-Frame-Options: SAMEORIGIN` + CSP
   * `frame-ancestors 'self'` instead of `DENY` + `'none'`) — the opt-in `/api/files/:id` uses for
   * the document viewer's PDF embed. Pass the content type of the body you are about to return,
   * read from YOUR row, never from the request: only an `EMBEDDABLE_MIME_TYPES` type
   * (`@rocketflare/kit-contracts/files`, `application/pdf`) or an `EMBEDDABLE_IMAGE_MIME_TYPES`
   * raster image (PNG, JPEG, GIF, WebP; never SVG) is let through, and the answer says
   * whether it was. Call it before any early return (an `If-None-Match` 304 included), or a
   * revalidation from inside the frame loses the header and the embed goes blank.
   */
  embeddable(contentType: string): boolean

  // ---- escaping ------------------------------------------------------------------------------

  /**
   * A snapshot of this context that outlives the handler.
   *
   * There is exactly one situation this is for: a plugin hands a CALLBACK to a library, and the
   * library calls it somewhere no Hono context exists. The analytics plugin's cube security
   * function is the worked example — drizzle-cube invokes it per query, and reaching for
   * `c.get('auth')` in there is reaching for a request that has gone.
   *
   * Build it IN the handler and pass it down. `RequestCtx` itself is deliberately NOT widened to
   * work outside a handler: half its methods are about a request (`valid`, `uuid`, `defer`), and a
   * context that silently half-works is worse than one that is a different type.
   */
  detached(): DetachedCtx
}

/**
 * What survives the handler: data and a database, no request.
 *
 * It carries no `defer` (nothing left to attach the work to), no `valid`/`uuid` (no request to read)
 * and no `guard` (the ability is a request-scoped object). Everything it DOES carry is either a
 * value or a handle the caller is already responsible for.
 */
export interface DetachedCtx extends PluginContext {
  tenantId: string
  userId: string
  role: PluginAuth['role']
  isAdmin: boolean
  /** As on `RequestCtx`: the role inside the unit that built this snapshot. */
  unitRole: PluginAuth['unitRole']
  isUnitAdmin: boolean
  features: readonly string[]
  scope: AccessScope
  /** As on `RequestCtx` — a value, so it survives the request that resolved it. */
  groups: readonly GroupRef[]
}

/**
 * Build a plugin's request context from the core one.
 *
 * This is the ONLY function in the plugin surface that names `withAuthAndDb`, `c.get(...)` or
 * `cfg` — which is what makes "a plugin receives everything as injected context" a rule a source
 * scan can enforce rather than a habit.
 */
export function requestCtx(c: AppContext): RequestCtx {
  const route = withAuthAndDb(c)
  // The unit whose mount is answering (stamped in `api/index.ts`); absent on a core route.
  const unitId = c.get('unitId')
  const person = personCtx({
    ...hostOf(c),
    db: route.db,
    config: route.cfg,
    logger: route.logger,
    env: c.env,
    platform: platformOf(c),
    tracer: route.tracer,
    defer: route.defer,
    auth: route.auth,
    tenantId: route.tenantId,
    ...(unitId !== undefined && { unitId }),
  })
  // Assigned onto it, not spread: a spread would read the lazy `scope`.
  return Object.assign(person, {
    uuid: (name: string) => uuidParam(c, name),
    valid: <T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie') =>
      (c.req as unknown as { valid(t: string): T }).valid(target),
    embeddable: (contentType: string) => {
      const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
      if (!isEmbeddableMimeType(type) && !isEmbeddableImageMimeType(type)) return false
      c.set('embeddable', true)
      return true
    },
    detached: (): DetachedCtx => ({
      db: person.db,
      config: person.config,
      logger: person.logger,
      env: person.env,
      platform: person.platform,
      units: person.units,
      contracts: person.contracts,
      actor: person.actor,
      tenantId: person.tenantId,
      userId: person.userId,
      role: person.role,
      isAdmin: person.isAdmin,
      unitRole: person.unitRole,
      isUnitAdmin: person.isUnitAdmin,
      features: person.features,
      scope: person.scope,
      groups: person.groups,
    }),
  })
}

/** The standard limits a minute, which Cloudflare counts with almost no wait: use one where it fits. */
export { RATE_LIMITS_PER_MINUTE } from '@rocketflare/kit-core/http/middleware/rate-limit'

/** A unit route's own rate limit: `rateLimit({ name, limit, window, key? })`. */
export interface UnitRateLimitOptions {
  /**
   * The limit's name inside the unit: the bucket is `<unitId>:<name>`, so no other unit shares it.
   * Non-empty, no `:`; `rateLimit` throws at definition otherwise.
   */
  name: string
  /**
   * Requests allowed per window, per key: a positive integer. One of `RATE_LIMITS_PER_MINUTE` with
   * a window of 60 is counted with almost no wait; any other limit waits for KV.
   */
  limit: number
  /** The window, in seconds: a positive integer. */
  window: number
  /**
   * Who is counted. Default: the signed-in person (`user:<id>`), else the client IP (`ip:<ip>`) on
   * a public mount. Return a value of your own (an organisation id, a form token) to count by it;
   * it is namespaced under the unit and the name all the same. A value over
   * 200 bytes is counted by its SHA-256.
   */
  key?: (c: AppContext) => string
}

/** Longest `key()` result kept as written (UTF-8 bytes); a longer one is counted by its hash. */
const UNIT_RATE_LIMIT_KEY_MAX_BYTES = 200

/**
 * Why `options` cannot define a limit, or null: `name` a non-empty string with no `:` (it is one
 * segment of the bucket), `limit` and `window` positive integers.
 */
function unitRateLimitProblem(options: UnitRateLimitOptions): string | null {
  const { name, limit, window } = options
  if (typeof name !== 'string' || name === '' || name.includes(':'))
    return `name must be a non-empty string without ':' (got ${JSON.stringify(name)})`
  if (!Number.isSafeInteger(limit) || limit < 1)
    return `limit must be a positive integer (got ${String(limit)})`
  if (!Number.isSafeInteger(window) || window < 1)
    return `window must be a positive integer number of seconds (got ${String(window)})`
  return null
}

/**
 * `who` as written while it fits the bucket name, else `sha256:<hex>` of it: a KV key is at most
 * 512 bytes, and a route's own `key()` may return anything (a form token, a long id).
 */
async function boundedKey(who: string): Promise<string> {
  const bytes = new TextEncoder().encode(who)
  if (bytes.length <= UNIT_RATE_LIMIT_KEY_MAX_BYTES) return who
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `sha256:${Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Rate-limit one of a unit's routes: `router.post('/x', rateLimit({ name: 'x', limit:
 * RATE_LIMITS_PER_MINUTE.strict, window: 60 }), validate(…), handler)`. Over the limit it answers 429 `rate_limited` in the kit's error
 * envelope with `Retry-After`. The bucket is `rl:unit:<unitId>:<name>:<key>`, under the unit whose
 * mount answers, so it can collide neither with the kit's own limits (`rl:<name>:<ip>`) nor with
 * another unit's. Like the kit's limits it runs over the platform's limiter (on
 * Cloudflare its rate limiting bindings and `RATE_LIMIT_KV`: approximate, not for billing) and does nothing where there is none (local dev).
 */
export function rateLimit(options: UnitRateLimitOptions): MiddlewareHandler<AppEnv> {
  const problem = unitRateLimitProblem(options)
  if (problem) throw new TypeError(`rateLimit: ${problem}`)
  return async (c, next) => {
    const limiter = platformOf(c).rateLimiter
    if (!limiter) return next()
    const unitId = c.get('unitId') ?? CORE_UNIT_ID
    const userId = c.get('auth')?.user.id
    const who = await boundedKey(
      options.key?.(c) ??
        (userId ? `user:${userId}` : `ip:${clientIp({ get: name => c.req.header(name) })}`)
    )
    const decision = await limiter.check(`rl:unit:${unitId}:${options.name}:${who}`, {
      max: options.limit,
      windowSeconds: options.window,
    })
    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds))
      throw new RateLimitedError(
        'Too many requests, please try again later',
        decision.retryAfterSeconds
      )
    }
    await next()
  }
}
