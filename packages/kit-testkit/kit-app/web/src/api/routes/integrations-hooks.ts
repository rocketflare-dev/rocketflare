// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/integrations-hooks.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/hooks/integrations`: where vendors deliver webhooks to the integrations an organisation
 * connected. Public: no session, the signature is the authentication.
 *
 *   POST /e/:endpointId       an `endpoint` delivery, one URL per connection
 *   POST /a/:integrationId    an `app` delivery, one URL per integration (Zoom-style)
 *
 * Thin: `receiveWebhookAt` is the deployment gate (the public form of
 * `requireFeature('integrations')`) and one service, `receiveWebhook`, which holds every check in its
 * order (rate limit, body cap, handshake, verify, the organisation, the inbox, the job) and answers
 * every miss with the same 404. A vendor-fixed path is a unit's public `outsideMounts` entry over
 * `integrationWebhookRouter` (`@rocketflare/kit-sdk/integrations`).
 */
import { createRouter } from '@rocketflare/kit-core/http/router'
import { webhookMiss } from '@rocketflare/kit-integrations/webhooks-receive'
import { receiveWebhookAt } from '@rocketflare/kit-integrations/webhooks-router'

export const integrationsHooksRouter = createRouter()

integrationsHooksRouter.post('/e/:endpointId', c =>
  receiveWebhookAt(c, { mode: 'endpoint', id: c.req.param('endpointId') })
)

integrationsHooksRouter.post('/a/:integrationId', c =>
  receiveWebhookAt(c, { mode: 'app', id: c.req.param('integrationId') })
)

// Any other method or path beneath the prefix is the same miss.
integrationsHooksRouter.all('*', () => {
  throw webhookMiss()
})
