/**
 * A mount whose router is loaded on its first request, so its routes and everything they import
 * cost nothing at Worker startup (docs/CONCEPTS.md §10, "Worker startup"). Every mount slot takes one:
 * `mounts`, `publicMounts` and `publicSites.router` accept `() => import('./routes').then(m => m.router)`
 * where they accept a router.
 *
 * Hono has no lazy `route()`, and calling a loaded router's `fetch()` would start a NEW context and
 * lose what the kit's middleware set on `c` (config, contracts, auth, platform, unitId). So the
 * router is dispatched inside the CURRENT context: on the first request under the prefix the loader
 * runs (once per isolate: concurrent first requests share one load, and a rejected load is tried
 * again on the next request), the router is mounted under the prefix on a private Hono app, and each
 * request is matched against that app's router and its handlers run with the same `c`: the list
 * `app.route(prefix, router)` would have put in the outer match. When nothing matches, the outer
 * request is put back and the outer chain continues, so the 404 is the app's own.
 *
 * Hono internals relied on, Hono pinned exactly for it (4.13.16; kit-core's `lazy-router` test
 * guards each one): `Hono#router.match(method, path)` and its result shape, the `HonoRequest`
 * constructor `(raw, path, matchResult)` from `hono/request` (exported, constructor undocumented),
 * and an own `req` property on the context shadowing its getter (a `HonoRequest` reads its params
 * from the match it was built with). Data an OUTER middleware validated (`c.req.valid`) is not
 * carried into the inner request; no kit middleware validates before a mount.
 */
import type { Context, ErrorHandler, Hono, MiddlewareHandler, Next } from 'hono'
import { HonoRequest } from 'hono/request'
import type { RouterRoute } from 'hono/types'
import { loadOnce } from './load-once'
import { errorHandler } from './middleware/error-handler'
import { createRouter } from './router'
import type { AppEnv } from './types'

/** A router loaded on first use: `() => import('./routes').then(m => m.router)`. */
export type RouterLoader = () => Promise<Hono<AppEnv>>

/** What a mount slot takes: the router itself, or its loader. */
export type MountedRouter = Hono<AppEnv> | RouterLoader

type Matched = [[MiddlewareHandler<AppEnv>, RouterRoute], unknown][]

/**
 * `app.route(prefix, router)` for a router; for a loader, one handler on `${prefix}/*` (which also
 * matches the prefix itself) that loads the router on first use and dispatches it in the current
 * context. `onError` must be the handler `app.onError` was given (Hono keeps it private), so a
 * thrown error is answered at the handler that threw, as under an eager mount: the kit's envelope
 * by default.
 */
export function mountRouter(
  app: Hono<AppEnv>,
  prefix: string,
  router: MountedRouter,
  onError: ErrorHandler<AppEnv> = errorHandler
): void {
  if (typeof router === 'function') app.all(`${prefix}/*`, lazyRouter(prefix, router, onError))
  else app.route(prefix, router)
}

function lazyRouter(
  prefix: string,
  loader: RouterLoader,
  onError: ErrorHandler<AppEnv>
): MiddlewareHandler<AppEnv> {
  let mounted: Hono<AppEnv> | undefined
  const load = loadOnce(async () => {
    // `route` keeps a router's own `onError`, as it does for an eager mount.
    mounted = createRouter().route(prefix, await loader())
    return mounted
  })

  return async (c, next) => {
    const app = mounted ?? (await load())
    // The outer dispatch matched a HEAD as GET; `c.req.method` is still the raw HEAD.
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method
    const match = app.router.match(method, c.req.path)
    const handlers = match[0] as unknown as Matched
    if (handlers.length === 0) return next()
    const outer = c.req
    const inner = new HonoRequest(c.req.raw, c.req.path, match as never)
    // One body cache: a body an outer middleware read is not read from the stream again.
    inner.bodyCache = outer.bodyCache
    setReq(c, inner)
    // Falling through (no inner handler answered) continues the OUTER chain with the outer request.
    const fallThrough: Next = async () => {
      setReq(c, outer)
      await next()
    }
    await compose(handlers, onError)(c, fallThrough)
  }
}

function setReq(c: Context<AppEnv>, req: HonoRequest): void {
  Object.defineProperty(c, 'req', { value: req, configurable: true, writable: true })
}

/**
 * A copy of Hono's `compose` (Hono 4.13.16), which Hono does not export: the inner
 * handlers must run as one chain with the outer `next` at its end, exactly as they would inside
 * the outer `compose`. It differs in one way only: no `onNotFound`, because the outer chain owns
 * the 404. Re-check it against Hono's when Hono's version moves.
 */
function compose(handlers: Matched, onError: ErrorHandler<AppEnv>) {
  return (c: Context<AppEnv>, next: Next): Promise<Context<AppEnv>> => {
    let index = -1
    const dispatch = async (i: number): Promise<Context<AppEnv>> => {
      if (i <= index) throw new Error('next() called multiple times')
      index = i
      let res: Response | undefined
      let isError = false
      let handler: MiddlewareHandler<AppEnv> | Next | undefined
      const entry = handlers[i]
      if (entry) {
        handler = entry[0][0]
        c.req.routeIndex = i
      } else {
        handler = i === handlers.length ? next : undefined
      }
      if (handler) {
        try {
          res = (await handler(c, () => dispatch(i + 1).then(() => undefined))) ?? undefined
        } catch (err) {
          if (!(err instanceof Error)) throw err
          c.error = err
          res = await onError(err, c)
          isError = true
        }
      }
      if (res && (c.finalized === false || isError)) c.res = res
      return c
    }
    return dispatch(0)
  }
}
