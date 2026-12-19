/**
 * Per-request database client: `databaseMiddleware(open)` opens the request's handle with the
 * app's opener (`kit.database` in `src/kit.ts`, mounted in `api/index.ts`), `c.set('db')`, and
 * closes it AFTER the response — and after every promise the request deferred has settled.
 * Hyperdrive or Neon is the pool, so nothing is kept across requests. The handle carries the
 * request's invocation cache (`rememberForRequest`), which lives and dies with it: the platform's
 * opener begins it, and so does this middleware for an opener that does not. `finally`, not post-`next()`:
 * a throwing handler must not leak a socket.
 *
 * Everything a request defers goes through `deferOrAwait` (route `defer`, the auth middleware's
 * session touch, the tracer's flush, the public-site cache), which records it on the request's
 * tracker (`platform/internal/deferred.ts`); the close waits for all of it, so deferred work never
 * queries a closed handle and never reopens one (postgres.js 3.x reconnects on a query after
 * `end()` and the new connection is never ended).
 *
 * Test mechanism (no hooks in src/): tests call `app.request(path, init, env, ctx)` with a real
 * `ExecutionContext` mock (@rocketflare/kit-platform-cloudflare/testing/internal/bindings) whose
 * `waitUntil` collects promises, and `packages/kit-testkit/src/fixtures/request.ts` awaits them — the production close
 * path runs verbatim. If no ExecutionContext is available (Hono's `executionCtx` getter throws) the
 * close is awaited inline, still after the deferred work.
 *
 * Runs on ASSETS paths too, deliberately unconditional: neither driver connects until the first
 * query, so a request that never queries costs nothing and `close()` is a no-op.
 */
import { createMiddleware } from 'hono/factory'
import type { DatabaseHandle } from '../../db/client'
import { beginRequestMemo } from '../../db/internal/request-memo'
import { trackDeferred } from '../../platform/internal/deferred'
import type { WaitUntil } from '../../platform/types'
import type { AppContext, AppEnv } from '../types'

/** The request's execution context, or `null` where Hono has none (tests, Node tooling). */
function runtimeOf(c: AppContext): WaitUntil | null {
  try {
    return c.executionCtx
  } catch {
    return null
  }
}

/**
 * Defer `work` past the response: recorded on the request's tracker (so the request's handle
 * closes after it) and handed to `ctx.waitUntil`; with no ExecutionContext it is awaited instead.
 */
export async function deferOrAwait(c: AppContext, work: () => Promise<unknown>): Promise<void> {
  const runtime = runtimeOf(c)
  const deferred = c.get('deferred') ?? runtime
  const promise = work()
  if (deferred) deferred.waitUntil(promise)
  if (!runtime) await promise
}

/** The request's database middleware over the app's opener (`api/index.ts`). */
export function databaseMiddleware(open: (c: AppContext) => DatabaseHandle) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const deferred = trackDeferred(runtimeOf(c))
    c.set('deferred', deferred)
    const handle = open(c)
    // This request's invocation cache (`db/internal/request-memo.ts`): on its own new client, so
    // it ends with the request and no other invocation ever reads it. A no-op when the opener
    // (`cloudflareDatabase`) already began it.
    beginRequestMemo(handle.db)
    c.set('db', handle.db)
    c.set('dbClose', handle.close)
    c.set('openDatabase', () => open(c))
    try {
      await next()
    } finally {
      await deferred.closeWhenSettled(handle.close)
    }
  })
}
