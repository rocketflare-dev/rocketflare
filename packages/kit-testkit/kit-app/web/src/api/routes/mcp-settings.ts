// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/mcp-settings.ts`. Do not edit: it is written from the kit's own file.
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

import {
  mcpToolCallListQuerySchema,
  updateMcpSettingsRequestSchema,
} from '@rocketflare/kit-contracts/mcp'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  getMcpSettingsAs,
  listMcpToolCallsAs,
  listMcpToolsAs,
  updateMcpSettingsAs,
} from '@rocketflare/kit-mcp/admin'
import { mcpTenantConnectionsRouter } from './mcp-connections'

export const mcpSettingsRouter = createRouter()

mcpSettingsRouter.get('/settings', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(await getMcpSettingsAs({ db, tenantId, cfg, auth }))
})

mcpSettingsRouter.put('/settings', validate('json', updateMcpSettingsRequestSchema), async c => {
  const { db, tenantId, cfg, auth, defer } = withAuthAndDb(c)
  return c.json(await updateMcpSettingsAs({ db, tenantId, cfg, auth, defer }, c.req.valid('json')))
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
      ...hostOf(c),
    })
  )
})

mcpSettingsRouter.get('/calls', validate('query', mcpToolCallListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await listMcpToolCallsAs({ db, tenantId, auth }, c.req.valid('query')))
})

// Every connection in this organisation, and revoking them (`routes/mcp-connections.ts`).
mcpSettingsRouter.route('/connections', mcpTenantConnectionsRouter)
