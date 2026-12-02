/**
 * `/api/mcp` and `/api/mcp-connections` — the organisation's MCP server: its settings, the tools it
 * exposes, and the AI clients connected to it (`route:mcp`). Dark unless the deployment ships `mcp`
 * and the organisation has it on: then every route here is the 404 `feature_disabled`.
 */
import {
  mcpSettingsResponseSchema,
  mcpSettingsSchema,
  mcpToolListResponseSchema,
  updateMcpSettingsRequestSchema,
} from '../mcp'
import {
  mcpConnectionListQuerySchema,
  mcpConnectionListResponseSchema,
  mcpRevokeAllResponseSchema,
} from '../oauth'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }
const DARK = {
  status: 404,
  code: 'feature_disabled',
  when: 'the deployment does not ship mcp (or, under /api/mcp, the organisation has it off)',
}
const NO_SUCH_CONNECTION = { status: 404, code: 'not_found', when: 'no connection has the id' }
const API_KEY = {
  status: 403,
  code: 'insufficient_scope',
  when: 'the credential is an API key, which acts only within its own organisation',
}

/** `GET /api/mcp/settings`: the settings and the URLs a client is given. Admin+. */
export const getMcpSettingsRoute = defineRoute({
  id: 'mcp.settings',
  method: 'GET',
  path: '/api/mcp/settings',
  response: mcpSettingsResponseSchema,
  errors: [ADMIN_ONLY, DARK],
})

/** `PUT /api/mcp/settings`: any subset; the answer is the saved settings. Admin+. */
export const updateMcpSettingsRoute = defineRoute({
  id: 'mcp.update-settings',
  method: 'PUT',
  path: '/api/mcp/settings',
  body: updateMcpSettingsRequestSchema,
  response: mcpSettingsSchema,
  errors: [ADMIN_ONLY, DARK],
})

/** `GET /api/mcp/tools`: every tool, and whether the current settings expose it. Admin+. */
export const listMcpToolsRoute = defineRoute({
  id: 'mcp.tools',
  method: 'GET',
  path: '/api/mcp/tools',
  response: mcpToolListResponseSchema,
  errors: [ADMIN_ONLY, DARK],
})

/** `GET /api/mcp/connections`: the organisation's connected clients. Admin+. */
export const listMcpConnectionsRoute = defineRoute({
  id: 'mcp.connections',
  method: 'GET',
  path: '/api/mcp/connections',
  query: mcpConnectionListQuerySchema,
  response: mcpConnectionListResponseSchema,
  errors: [ADMIN_ONLY, DARK],
})

/** `DELETE /api/mcp/connections/:id` → 204: revoke one, as the organisation. Admin+. */
export const revokeMcpConnectionRoute = defineRoute({
  id: 'mcp.revoke-connection',
  method: 'DELETE',
  path: '/api/mcp/connections/:id',
  response: null,
  status: [204],
  errors: [ADMIN_ONLY, DARK, NO_SUCH_CONNECTION],
})

/** `POST /api/mcp/connections/revoke-all`: revoke every one; the answer counts them. Admin+. */
export const revokeAllMcpConnectionsRoute = defineRoute({
  id: 'mcp.revoke-all',
  method: 'POST',
  path: '/api/mcp/connections/revoke-all',
  response: mcpRevokeAllResponseSchema,
  errors: [ADMIN_ONLY, DARK],
})

/** `GET /api/mcp-connections`: the reader's own connections, across organisations. A session's. */
export const listMyMcpConnectionsRoute = defineRoute({
  id: 'mcp.my-connections',
  method: 'GET',
  path: '/api/mcp-connections',
  query: mcpConnectionListQuerySchema,
  response: mcpConnectionListResponseSchema,
  errors: [API_KEY, DARK],
})

/** `DELETE /api/mcp-connections/:id` → 204: revoke one of the reader's own. */
export const revokeMyMcpConnectionRoute = defineRoute({
  id: 'mcp.revoke-my-connection',
  method: 'DELETE',
  path: '/api/mcp-connections/:id',
  response: null,
  status: [204],
  errors: [API_KEY, DARK, NO_SUCH_CONNECTION],
})
