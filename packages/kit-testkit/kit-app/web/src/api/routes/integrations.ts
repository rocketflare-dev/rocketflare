// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/integrations.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/integrations`: the organisation's integrations, its installations of them and the
 * connections under them, the reader's own included. Mounted with `requireFeature('integrations')`,
 * so a deployment that does not ship the capability has no such routes at all (404
 * `feature_disabled`).
 *
 * - `GET  /`                          — the overview: one card per integration the reader may read.
 * - `PUT  /:integrationId/installation` — turn on or off, policy, settings, the organisation's own app.
 * - `GET  /connections`                — the connections the reader may see, a page at a time.
 * - `POST /:integrationId/connections` — connect (an API key at once; OAuth answers the vendor's URL).
 * - `POST /connections/:id/disconnect` — delete the credential, keep the row and its data.
 * - `DELETE /connections/:id`          — remove the row and what hangs off it.
 * - `POST /connections/:id/test`       — run the health probe now.
 * - `GET|PUT /mcp/policy`              — which remote MCP servers the organisation allows.
 * - `GET|POST /mcp/servers`            — the servers the reader may use; add one (admin).
 * - `POST /mcp/servers/:id/connections` — connect to one (a key or none at once; OAuth answers its URL).
 * - `GET|PUT /mcp/servers/:id/tools`, `POST …/tools/refresh` — its tools, each allow, ask or off.
 * - `GET|PUT|DELETE /mcp/connections/:id/tools` — the reader's own connection: make tools stricter, or back.
 * - `DELETE /mcp/servers/:id`         — remove it.
 *
 * Thin: each handler validates, calls ONE service of `@rocketflare/kit-integrations` with the
 * caller's `auth`, and answers. The flag (again), the ability on the row, the tenant and every
 * redaction are the service's. Who may do what is the role matrix's (`Integration`,
 * `IntegrationConnection`), never a role name here.
 */
import {
  addIntegrationMcpServerRequestSchema,
  integrationConnectionListQuerySchema,
  startIntegrationConnectionRequestSchema,
  startIntegrationMcpConnectionRequestSchema,
  updateIntegrationInstallationRequestSchema,
  updateIntegrationMcpMyToolsRequestSchema,
  updateIntegrationMcpPolicyRequestSchema,
  updateIntegrationMcpToolsRequestSchema,
} from '@rocketflare/kit-contracts/integrations'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  disconnectConnectionAs,
  type IntegrationsScope,
  listConnectionsAs,
  removeConnectionAs,
} from '@rocketflare/kit-integrations/connections'
import {
  integrationOverviewAs,
  updateInstallationAs,
} from '@rocketflare/kit-integrations/installations'
import { startConnectionAs, testConnectionAs } from '@rocketflare/kit-integrations/management'
import {
  addMcpServerAs,
  getMcpPolicyAs,
  listMcpServersAs,
  listMcpToolsAs,
  refreshMcpToolsAs,
  removeMcpServerAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
} from '@rocketflare/kit-integrations/mcp'
import { startMcpConnectionAs } from '@rocketflare/kit-integrations/mcp-connect'
import {
  listMyMcpToolsAs,
  resetMyMcpToolsAs,
  updateMyMcpToolsAs,
} from '@rocketflare/kit-integrations/mcp-personal'
import type { IntegrationUnit } from '@rocketflare/kit-integrations/registry'

export const integrationsRouter = createRouter()

/** The services' scope: this request's database, config, units, caller and jobs producer. */
function scopeOf(c: Parameters<typeof withAuthAndDb>[0]): IntegrationsScope {
  const { db, cfg, auth, defer, logger } = withAuthAndDb(c)
  return {
    db,
    cfg,
    auth,
    defer,
    logger,
    jobs: platformOf(c).jobs,
    units: unitsOf(c) as readonly IntegrationUnit[],
  }
}

integrationsRouter.get('/', async c => c.json(await integrationOverviewAs(scopeOf(c))))

integrationsRouter.get(
  '/connections',
  validate('query', integrationConnectionListQuerySchema),
  async c => c.json(await listConnectionsAs(scopeOf(c), c.req.valid('query')))
)

integrationsRouter.post('/connections/:id/disconnect', async c =>
  c.json(await disconnectConnectionAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.post('/connections/:id/test', async c =>
  c.json(await testConnectionAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.delete('/connections/:id', async c => {
  await removeConnectionAs(scopeOf(c), c.req.param('id'))
  return c.body(null, 204)
})

// Remote MCP servers: registered before the `/:integrationId/…` routes, which `mcp` would match.
integrationsRouter.get('/mcp/policy', async c => c.json(await getMcpPolicyAs(scopeOf(c))))

integrationsRouter.put(
  '/mcp/policy',
  validate('json', updateIntegrationMcpPolicyRequestSchema),
  async c => c.json(await updateMcpPolicyAs(scopeOf(c), c.req.valid('json')))
)

integrationsRouter.get('/mcp/servers', async c => c.json(await listMcpServersAs(scopeOf(c))))

integrationsRouter.post(
  '/mcp/servers',
  validate('json', addIntegrationMcpServerRequestSchema),
  async c => c.json(await addMcpServerAs(scopeOf(c), c.req.valid('json')), 201)
)

integrationsRouter.post(
  '/mcp/servers/:id/connections',
  validate('json', startIntegrationMcpConnectionRequestSchema),
  async c => c.json(await startMcpConnectionAs(scopeOf(c), c.req.param('id'), c.req.valid('json')))
)

integrationsRouter.get('/mcp/servers/:id/tools', async c =>
  c.json(await listMcpToolsAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.post('/mcp/servers/:id/tools/refresh', async c =>
  c.json(await refreshMcpToolsAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.put(
  '/mcp/servers/:id/tools',
  validate('json', updateIntegrationMcpToolsRequestSchema),
  async c => c.json(await updateMcpToolsAs(scopeOf(c), c.req.param('id'), c.req.valid('json')))
)

integrationsRouter.get('/mcp/connections/:id/tools', async c =>
  c.json(await listMyMcpToolsAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.put(
  '/mcp/connections/:id/tools',
  validate('json', updateIntegrationMcpMyToolsRequestSchema),
  async c => c.json(await updateMyMcpToolsAs(scopeOf(c), c.req.param('id'), c.req.valid('json')))
)

integrationsRouter.delete('/mcp/connections/:id/tools', async c =>
  c.json(await resetMyMcpToolsAs(scopeOf(c), c.req.param('id')))
)

integrationsRouter.delete('/mcp/servers/:id', async c => {
  await removeMcpServerAs(scopeOf(c), c.req.param('id'))
  return c.body(null, 204)
})

integrationsRouter.put(
  '/:integrationId/installation',
  validate('json', updateIntegrationInstallationRequestSchema),
  async c =>
    c.json(
      await updateInstallationAs(scopeOf(c), c.req.param('integrationId'), c.req.valid('json'))
    )
)

integrationsRouter.post(
  '/:integrationId/connections',
  validate('json', startIntegrationConnectionRequestSchema),
  async c =>
    c.json(await startConnectionAs(scopeOf(c), c.req.param('integrationId'), c.req.valid('json')))
)
