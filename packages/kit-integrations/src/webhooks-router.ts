/**
 * The receiving webhook routes' handler over a request (`receiveWebhookAt`), and a router of one
 * target for a vendor whose URL is fixed in its console (`integrationWebhookRouter`).
 *
 * The kit's own routes (`/api/hooks/integrations/e/:endpointId`, `/a/:integrationId`) are the app's
 * `api/routes/integrations-hooks.ts`. A unit whose vendor cannot be given those mounts
 * `integrationWebhookRouter({ mode: 'app', id })` as a public `outsideMounts` entry at the vendor's
 * path, with its reason: the same gate, the same service and the same answers.
 */
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { clientIp } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import type { IntegrationsConfig } from './config'
import type { IntegrationsDatabase } from './internal/database'
import {
  receiveWebhook,
  type WebhookTarget,
  webhookMiss,
  webhooksShipped,
} from './webhooks-receive'

/**
 * Receive one delivery for `target` from the request: the deployment gate (the public form of
 * `requireFeature('integrations')`), then `receiveWebhook`, whose answer it sends as given.
 */
export async function receiveWebhookAt(c: AppContext, target: WebhookTarget): Promise<Response> {
  // The app composes this package's unit, so its config slice and tables are the request's; seen
  // from another package's program (the SDK's) they are the registry's types, hence the views.
  const cfg = c.get('config') as unknown as IntegrationsConfig
  const db = c.get('db') as unknown as IntegrationsDatabase
  const host = hostOf(c)
  if (!webhooksShipped(cfg, host)) throw webhookMiss()
  const platform = platformOf(c)
  const answer = await receiveWebhook(
    {
      db,
      cfg,
      host,
      limiter: platform.rateLimiter ?? null,
      jobs: platform.jobs,
      logger: c.get('logger'),
    },
    target,
    { request: c.req.raw, ip: clientIp({ get: name => c.req.header(name) }) }
  )
  if (answer.contentType) c.header('Content-Type', answer.contentType)
  const status = answer.status as 200
  return answer.body === null ? c.body(null, status) : c.body(answer.body, status)
}

/**
 * A router answering `POST` at its mount's own path for one target, every other method the same
 * 404: for a public `outsideMounts` entry at a vendor-fixed path.
 */
export function integrationWebhookRouter(target: WebhookTarget) {
  const router = createRouter()
  router.post('/', c => receiveWebhookAt(c, target))
  router.all('*', () => {
    throw webhookMiss()
  })
  return router
}
