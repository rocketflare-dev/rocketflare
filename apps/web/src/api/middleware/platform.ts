/**
 * `c.set('platform', build(c))`: the request's `Platform`, built by the app (`host.platform` in
 * `src/host.ts`, mounted in `api/index.ts` right after `configMiddleware`, whose config it reads).
 * Kit code then reaches every runtime capability as `platformOf(c).<member>`, never `c.env`.
 */
import { createMiddleware } from 'hono/factory'
import { EMPTY_PLATFORM, type Platform } from '../../platform/types'
import type { AppContext, AppEnv } from '../types'

export function platformMiddleware(build: (c: AppContext) => Platform) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('platform', build(c))
    await next()
  })
}

/**
 * The request's platform. A bare router a test mounts without this middleware gets the empty
 * platform — exactly a deployment with no bindings — rather than a crash.
 */
export function platformOf(c: AppContext): Platform {
  return c.get('platform') ?? EMPTY_PLATFORM
}
