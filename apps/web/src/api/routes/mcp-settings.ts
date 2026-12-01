/**
 * `/api/mcp`: the organisation's MCP settings, for its owners and admins (`manage McpSettings`).
 * Mounted with `requireFeature('mcp')`, so a deployment that does not ship the server has no such
 * routes at all (404 `feature_disabled`).
 *
 * - `GET  /settings` — the settings and the URLs to paste into a client.
 * - `PUT  /settings` — any subset; each change of the switch, the exposure or the policy is an
 *   activity row (`mcp.enabled|disabled|exposure_changed|connect_policy_changed`).
 * - `GET  /tools`    — every tool, whether it can reach a client and whether it is exposed now.
 * - `GET  /calls`    — the newest calls from the log (never their arguments).
 *
 * Thin: the flag (again), the action, the tenant's groups, the query and the activity rows are
 * `services/mcp/admin.ts`'s.
 */

import { mcpToolCallListQuerySchema, updateMcpSettingsRequestSchema } from '@rocketflare/shared/mcp'
import { contractsOf } from '../middleware/contracts'
import { platformOf } from '../middleware/platform'
import { unitsOf } from '../middleware/units'
import {
  getMcpSettingsAs,
  listMcpToolCallsAs,
  listMcpToolsAs,
  updateMcpSettingsAs,
} from '../services/mcp/admin'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'
import { mcpTenantConnectionsRouter } from './mcp-connections'

export const mcpSettingsRouter = createRouter()

mcpSettingsRouter.get('/settings', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(await getMcpSettingsAs({ db, tenantId, cfg, auth }))
})

mcpSettingsRouter.put('/settings', validate('json', updateMcpSettingsRequestSchema), async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(await updateMcpSettingsAs({ db, tenantId, auth, defer }, c.req.valid('json')))
})

mcpSettingsRouter.get('/tools', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(
    await listMcpToolsAs({
      db,
      tenantId,
      cfg,
      auth,
      env: c.env,
      platform: platformOf(c),
      units: unitsOf(c),
      contracts: contractsOf(c),
    })
  )
})

mcpSettingsRouter.get('/calls', validate('query', mcpToolCallListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await listMcpToolCallsAs({ db, tenantId, auth }, c.req.valid('query')))
})

// Every connection in this organisation, and revoking them (`routes/mcp-connections.ts`).
mcpSettingsRouter.route('/connections', mcpTenantConnectionsRouter)
