// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/health.ts`. Do not edit: it is written from the kit's own file.
/**
 * Public probes, mounted at `/api` (kept under `/api/` so they never collide with an
 * SPA route). `/health` = liveness (config, version and the build the Worker runs), `/ready` = readiness (SELECT 1 through
 * the request's DB handle; 503 envelope when the database is unreachable).
 */
import type { Branding } from '@rocketflare/kit-contracts/branding'
import { workerBuildId } from '@rocketflare/kit-core/http/middleware/app-build'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { sql } from 'drizzle-orm'

export const healthRouter = createRouter()

healthRouter.get('/health', c => {
  const cfg = c.get('config')
  const branding: Branding = {
    name: cfg.APP_NAME,
    tagline: cfg.APP_TAGLINE,
    loginPanelArt: cfg.LOGIN_PANEL_ART,
    logoUrl: cfg.APP_LOGO_URL,
    faviconUrl: cfg.APP_FAVICON_URL,
  }
  return c.json({
    status: 'ok',
    version: cfg.RELEASE_VERSION,
    env: cfg.APP_ENV,
    build: workerBuildId(),
    ...branding,
  })
})

healthRouter.get('/ready', async c => {
  try {
    await c.get('db').execute(sql`SELECT 1`)
    return c.json({ status: 'ready' })
  } catch (err) {
    c.get('logger').error({ err }, 'Readiness check failed')
    return c.json(
      { error: 'Database unavailable', statusCode: 503, code: 'database_unavailable' },
      503
    )
  }
})
