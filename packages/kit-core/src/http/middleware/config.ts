/**
 * `c.set('config', load(c.env))`, with the app's loader (`configMiddleware(kit.config)`). Runs after
 * the request logger so a config failure is logged with a request id, and before everything that
 * reads `c.get('config')`.
 */
import { createMiddleware } from 'hono/factory'
import type { ConfigLoader } from '../../platform/host'
import type { AppEnv } from '../types'

export const configMiddleware = (load: ConfigLoader) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set('config', load(c.env))
    await next()
  })
