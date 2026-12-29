/**
 * The rate-limit and operation-lock POLICY, over the platform's `rateLimiter` and `locks`
 * (`src/platform/types.ts`; on Cloudflare its rate limiting bindings, a KV sliding window for any
 * other limit, and KV lock keys: `packages/kit-platform-cloudflare/src/internal/rate-limits.ts` —
 * approximate: not atomic, eventually consistent, right for login throttling, not for billing). Which key, which limit, the 429 and its
 * `Retry-After`, the 409 for a held lock: here. Keyed by client IP (`cf-connecting-ip`, falling
 * back to `x-forwarded-for`) and route name; a no-op when the platform has no limiter (no
 * `RATE_LIMIT_KV` bound: local dev). Applied PER MOUNT in `index.ts` / `routes/auth/index.ts`,
 * never inside a handler.
 */
import { createMiddleware } from 'hono/factory'
import type { Locks, RateLimiter } from '../../platform/types'
import { ConflictError, RateLimitedError } from '../errors'
import type { AppEnv } from '../types'
import { platformOf } from './platform'

/**
 * The standard limits, in requests a minute. Both tomls bind one of Cloudflare's rate limiters for
 * each, which adds almost no wait; any other number, and any window but 60 seconds, is counted in KV,
 * a third of a second or more before the route starts. So choose one of these for a route that is
 * called often: `rateLimit({ name, limit: RATE_LIMITS_PER_MINUTE.normal, window: 60 })`. An app
 * that wants another binds its own by name, `RATE_LIMIT_<max>_PER_MINUTE`, in both tomls.
 */
export const RATE_LIMITS_PER_MINUTE = {
  /** Sign-in, a form that sends mail: a person does it a few times. */
  strict: 10,
  /** A form or an action one person repeats. */
  low: 30,
  /** An ordinary route, for one person. */
  normal: 60,
  /** A public page or API, for one IP. */
  relaxed: 120,
  /** A vendor's webhook, or a page that asks often. */
  high: 300,
  /** Many people behind one key: an organisation, an office's IP. */
  shared: 600,
  /** A flood guard before anything else is read. */
  flood: 3000,
} as const

export interface RateLimitOptions {
  /** Distinguishes routes sharing one IP; part of the key. */
  name: string
  max: number
  windowSeconds: number
}

export type { RateLimitDecision } from '../../platform/types'

/**
 * 429 `rate_limited` once `key` is over its window: the error carries `retryAfterSeconds`, which
 * the error handler sends as `Retry-After`. `limiter` is REQUIRED — a caller with none passes
 * `null` on purpose, and then nothing is limited.
 */
export async function enforceRateLimit(
  limiter: RateLimiter | null,
  key: string,
  options: Pick<RateLimitOptions, 'max' | 'windowSeconds'>
): Promise<void> {
  if (!limiter) return
  const decision = await limiter.check(key, options)
  if (!decision.allowed) {
    throw new RateLimitedError(
      'Too many requests, please try again later',
      decision.retryAfterSeconds
    )
  }
}

export function clientIp(headers: { get(name: string): string | null | undefined }): string {
  return (
    headers.get('cf-connecting-ip') ??
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  )
}

export function rateLimit(options: RateLimitOptions) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const limiter = platformOf(c).rateLimiter
    if (!limiter) return next()
    const ip = clientIp({ get: name => c.req.header(name) })
    const decision = await limiter.check(`rl:${options.name}:${ip}`, options)
    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds))
      throw new RateLimitedError(
        'Too many requests, please try again later',
        decision.retryAfterSeconds
      )
    }
    await next()
  })
}

/** 10 requests / minute / IP — magic-link request, dev-login, OAuth start, invite accept. */
export const authRateLimit = rateLimit({
  name: 'auth',
  max: RATE_LIMITS_PER_MINUTE.strict,
  windowSeconds: 60,
})

/**
 * Per-tenant mutex: `operationLock(locks, 'tenant:delete:<id>', fn)`. A second caller while `fn`
 * runs gets 409 `operation_in_progress`; the TTL is the crash safety net, and the lock is released
 * on every path, a throwing `fn` included. `locks` is REQUIRED: with `null` (no lock store — local
 * dev without the binding) `fn` simply runs.
 */
export async function operationLock<T>(
  locks: Locks | null,
  key: string,
  fn: () => Promise<T>,
  ttlSeconds = 600
): Promise<T> {
  if (!locks) return fn()
  if (!(await locks.acquire(key, ttlSeconds))) {
    throw new ConflictError('Operation already in progress', 'operation_in_progress')
  }
  try {
    return await fn()
  } finally {
    await locks.release(key).catch(() => {})
  }
}
