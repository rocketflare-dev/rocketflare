// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/mcp-connections.ts`. Do not edit: it is written from the kit's own file.
/**
 * AI-client connections, as the people involved see them.
 *
 * - `mcpConnectionsRouter` at `/api/mcp-connections` — a person's OWN connections across every
 *   organisation (Profile → Connected apps): `GET /` and `DELETE /:id`. Only the deployment gate:
 *   a person can always see and end their own, even in an organisation that has since turned MCP
 *   off. Account-wide, so a session only: an API key acts within its one organisation (403).
 * - `mcpTenantConnectionsRouter` under `/api/mcp/connections` — every connection in the current
 *   organisation, for whoever may `manage McpSettings`: `GET /`, `DELETE /:id` and
 *   `POST /revoke-all`.
 *
 * Thin: every gate — the deployment or the tenant's `mcp` flag, the session, the action, the raw
 * id — is `services/mcp/admin.ts`'s.
 */
import {
  type McpConnectionListResponse,
  type McpRevokeAllResponse,
  mcpConnectionListQuerySchema,
} from '@rocketflare/kit-contracts/oauth'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuth, withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  listMyMcpConnectionsAs,
  listTenantMcpConnectionsAs,
  revokeAllTenantMcpConnectionsAs,
  revokeMyMcpConnectionAs,
  revokeTenantMcpConnectionAs,
} from '@rocketflare/kit-mcp/admin'

export const mcpConnectionsRouter = createRouter()

mcpConnectionsRouter.get('/', validate('query', mcpConnectionListQuerySchema), async c => {
  const { db, cfg, auth } = withAuth(c)
  const body: McpConnectionListResponse = {
    items: await listMyMcpConnectionsAs(
      { db, cfg, auth, units: unitsOf(c) },
      c.req.valid('query').status
    ),
  }
  return c.json(body)
})

mcpConnectionsRouter.delete('/:id', async c => {
  const { db, cfg, auth } = withAuth(c)
  await revokeMyMcpConnectionAs({ db, cfg, auth, units: unitsOf(c) }, c.req.param('id'))
  return c.body(null, 204)
})

export const mcpTenantConnectionsRouter = createRouter()

mcpTenantConnectionsRouter.get('/', validate('query', mcpConnectionListQuerySchema), async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  const body: McpConnectionListResponse = {
    items: await listTenantMcpConnectionsAs(
      { db, cfg, tenantId, auth },
      c.req.valid('query').status
    ),
  }
  return c.json(body)
})

mcpTenantConnectionsRouter.delete('/:id', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  await revokeTenantMcpConnectionAs({ db, tenantId, auth }, c.req.param('id'))
  return c.body(null, 204)
})

mcpTenantConnectionsRouter.post('/revoke-all', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const body: McpRevokeAllResponse = {
    revoked: await revokeAllTenantMcpConnectionsAs({ db, tenantId, auth }),
  }
  return c.json(body)
})
