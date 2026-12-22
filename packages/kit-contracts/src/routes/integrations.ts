/**
 * `/api/integrations` — the organisation's integrations: the overview, an installation's settings,
 * and connections, the organisation's and the reader's own (`route:integrations`). Dark unless the
 * deployment ships `integrations`: then every route here is the 404 `feature_disabled`.
 *
 * Who may do what is the role matrix (`Integration`, `IntegrationConnection`), never a role name:
 * the errors below name the default matrix's answer. The OAuth callback is a public mount, not a
 * route a client calls, so it has no contract here.
 *
 * The remote MCP servers (`/api/integrations/mcp/…`) are the organisation's: only an admin adds
 * one, chooses how each of its tools may be used, or removes it, or sets the organisation's policy.
 * A member lists only the servers they may use (the policy on, at least one tool not off) and
 * never a server's tool picker. No response carries a credential.
 */
import {
  addIntegrationMcpServerRequestSchema,
  integrationConnectionListQuerySchema,
  integrationConnectionSchema,
  integrationInstallationSchema,
  integrationMcpMyToolsResponseSchema,
  integrationMcpPolicySchema,
  integrationMcpServerListResponseSchema,
  integrationMcpServerSchema,
  integrationMcpServerToolsResponseSchema,
  integrationOverviewResponseSchema,
  integrationTestResponseSchema,
  startIntegrationConnectionRequestSchema,
  startIntegrationConnectionResponseSchema,
  startIntegrationMcpConnectionRequestSchema,
  updateIntegrationInstallationRequestSchema,
  updateIntegrationMcpMyToolsRequestSchema,
  updateIntegrationMcpPolicyRequestSchema,
  updateIntegrationMcpToolsRequestSchema,
} from '../integrations'
import { paginatedResponse } from '../pagination'
import { defineRoute } from './contract'

const FORBIDDEN = {
  status: 403,
  code: 'forbidden',
  when: 'the role matrix does not let the caller do this (by default: an organisation change by a member)',
}
const DARK = {
  status: 404,
  code: 'feature_disabled',
  when: 'the deployment does not ship integrations',
}
const NO_SUCH_INTEGRATION = {
  status: 404,
  code: 'not_found',
  when: 'no integration has the id, or its unit is off',
}
const NO_SUCH_CONNECTION = {
  status: 404,
  code: 'not_found',
  when: 'no connection the caller may see has the id',
}
const NOT_AVAILABLE = {
  status: 409,
  code: 'integration_unavailable',
  when: 'the integration is turned off for the organisation, or the operator has not configured it',
}
const USER_CONNECTIONS_OFF = {
  status: 403,
  code: 'user_connections_off',
  when: 'the installation does not allow personal connections, or the integration has none',
}
const ALREADY_CONNECTED = {
  status: 409,
  code: 'already_connected',
  when: 'the owner already has a connection and the integration allows only one',
}
const CREDENTIAL_REFUSED = {
  status: 422,
  code: 'credential_refused',
  when: 'the vendor refused the API key on the first check',
}

/** `GET /api/integrations`: one card per integration the app has, with what the reader may see. */
export const getIntegrationOverviewRoute = defineRoute({
  id: 'integrations.overview',
  method: 'GET',
  path: '/api/integrations',
  response: integrationOverviewResponseSchema,
  errors: [DARK],
})

/** `PUT /api/integrations/:integrationId/installation`: turn on or off, policy, settings, own app. */
export const updateIntegrationInstallationRoute = defineRoute({
  id: 'integrations.update-installation',
  method: 'PUT',
  path: '/api/integrations/:integrationId/installation',
  body: updateIntegrationInstallationRequestSchema,
  response: integrationInstallationSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_INTEGRATION],
})

/** `GET /api/integrations/connections`: the connections the reader may see, a page at a time. */
export const listIntegrationConnectionsRoute = defineRoute({
  id: 'integrations.connections',
  method: 'GET',
  path: '/api/integrations/connections',
  query: integrationConnectionListQuerySchema,
  response: paginatedResponse(integrationConnectionSchema),
  errors: [DARK],
})

/** `POST /api/integrations/:integrationId/connections`: connect, or reconnect `connectionId`. */
export const startIntegrationConnectionRoute = defineRoute({
  id: 'integrations.connect',
  method: 'POST',
  path: '/api/integrations/:integrationId/connections',
  body: startIntegrationConnectionRequestSchema,
  response: startIntegrationConnectionResponseSchema,
  errors: [
    FORBIDDEN,
    DARK,
    NO_SUCH_INTEGRATION,
    NOT_AVAILABLE,
    USER_CONNECTIONS_OFF,
    ALREADY_CONNECTED,
    CREDENTIAL_REFUSED,
  ],
})

/** `POST /api/integrations/connections/:id/disconnect`: delete the credential, keep the row and its data. */
export const disconnectIntegrationConnectionRoute = defineRoute({
  id: 'integrations.disconnect',
  method: 'POST',
  path: '/api/integrations/connections/:id/disconnect',
  response: integrationConnectionSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_CONNECTION],
})

/** `DELETE /api/integrations/connections/:id` → 204: remove it and what its integration keeps for it. */
export const removeIntegrationConnectionRoute = defineRoute({
  id: 'integrations.remove',
  method: 'DELETE',
  path: '/api/integrations/connections/:id',
  response: null,
  status: [204],
  errors: [FORBIDDEN, DARK, NO_SUCH_CONNECTION],
})

/** `POST /api/integrations/connections/:id/test`: run the health probe now. */
export const testIntegrationConnectionRoute = defineRoute({
  id: 'integrations.test',
  method: 'POST',
  path: '/api/integrations/connections/:id/test',
  response: integrationTestResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_CONNECTION],
})

const NO_SUCH_SERVER = {
  status: 404,
  code: 'not_found',
  when: 'no remote MCP server the caller may see has the id',
}
const NO_SUCH_OWN_CONNECTION = {
  status: 404,
  code: 'not_found',
  when: "the connection is not the caller's own AI tool connection (another person's, the organisation's, or not there)",
}
const LOOSER_THAN_ORGANISATION = {
  status: 400,
  code: 'looser_than_organisation',
  when: "a choice is looser than the organisation's own for that tool",
}
const MCP_POLICY_REFUSED = {
  status: 409,
  code: 'mcp_policy_refused',
  when: "the organisation's policy is `off`",
}
const MCP_SLUG_TAKEN = {
  status: 409,
  code: 'mcp_slug_taken',
  when: 'the organisation has a server with that slug, or an integration of that id names its tools',
}
const MCP_NOT_CONNECTED = {
  status: 409,
  code: 'not_connected',
  when: 'no connection the caller may use is made to the server yet: connect it first',
}
const MCP_SIGN_IN_UNAVAILABLE = {
  status: 502,
  code: 'mcp_sign_in_unavailable',
  when: "the server does not say how to sign in to it, points its sign-in somewhere not allowed, or takes neither the app's metadata document nor a registration",
}
const MCP_SERVER_UNREACHABLE = {
  status: 502,
  code: 'mcp_server_unreachable',
  when: 'the server did not answer `tools/list`, or refused the credential',
}

/** `GET /api/integrations/mcp/policy`: which remote MCP servers the organisation allows. */
export const getIntegrationMcpPolicyRoute = defineRoute({
  id: 'integrations.mcp.policy',
  method: 'GET',
  path: '/api/integrations/mcp/policy',
  response: integrationMcpPolicySchema,
  errors: [DARK],
})

/** `PUT /api/integrations/mcp/policy`: set it; `off` stops every server's tools at once. */
export const updateIntegrationMcpPolicyRoute = defineRoute({
  id: 'integrations.mcp.update-policy',
  method: 'PUT',
  path: '/api/integrations/mcp/policy',
  body: updateIntegrationMcpPolicyRequestSchema,
  response: integrationMcpPolicySchema,
  errors: [FORBIDDEN, DARK],
})

/** `GET /api/integrations/mcp/servers`: an admin sees every server, a member only those they may use. */
export const listIntegrationMcpServersRoute = defineRoute({
  id: 'integrations.mcp.servers',
  method: 'GET',
  path: '/api/integrations/mcp/servers',
  response: integrationMcpServerListResponseSchema,
  errors: [DARK],
})

/** `POST /api/integrations/mcp/servers` → 201: add a server; its tools start on as `mcpDefaultApproval` says. */
export const addIntegrationMcpServerRoute = defineRoute({
  id: 'integrations.mcp.add-server',
  method: 'POST',
  path: '/api/integrations/mcp/servers',
  body: addIntegrationMcpServerRequestSchema,
  response: integrationMcpServerSchema,
  status: [201],
  errors: [FORBIDDEN, DARK, MCP_POLICY_REFUSED, MCP_SLUG_TAKEN],
})

/** `GET /api/integrations/mcp/servers/:id/tools`: the cached tool list with the admin's decisions. */
export const listIntegrationMcpToolsRoute = defineRoute({
  id: 'integrations.mcp.tools',
  method: 'GET',
  path: '/api/integrations/mcp/servers/:id/tools',
  response: integrationMcpServerToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_SERVER],
})

/** `POST /api/integrations/mcp/servers/:id/tools/refresh`: fetch `tools/list` and the logo now, and cache them. */
export const refreshIntegrationMcpToolsRoute = defineRoute({
  id: 'integrations.mcp.refresh-tools',
  method: 'POST',
  path: '/api/integrations/mcp/servers/:id/tools/refresh',
  response: integrationMcpServerToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_SERVER, MCP_NOT_CONNECTED, MCP_SERVER_UNREACHABLE],
})

/** `PUT /api/integrations/mcp/servers/:id/tools`: set tools to allow, ask or off, and override what they do. */
export const updateIntegrationMcpToolsRoute = defineRoute({
  id: 'integrations.mcp.update-tools',
  method: 'PUT',
  path: '/api/integrations/mcp/servers/:id/tools',
  body: updateIntegrationMcpToolsRequestSchema,
  response: integrationMcpServerToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_SERVER],
})

/** `GET /api/integrations/mcp/connections/:id/tools`: the caller's own connection's tools, the organisation's choice, theirs and what applies. */
export const listIntegrationMcpMyToolsRoute = defineRoute({
  id: 'integrations.mcp.my-tools',
  method: 'GET',
  path: '/api/integrations/mcp/connections/:id/tools',
  response: integrationMcpMyToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_OWN_CONNECTION],
})

/** `PUT /api/integrations/mcp/connections/:id/tools`: make tools stricter for the caller's own connection, or go back to the organisation's choice. */
export const updateIntegrationMcpMyToolsRoute = defineRoute({
  id: 'integrations.mcp.update-my-tools',
  method: 'PUT',
  path: '/api/integrations/mcp/connections/:id/tools',
  body: updateIntegrationMcpMyToolsRequestSchema,
  response: integrationMcpMyToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_OWN_CONNECTION, LOOSER_THAN_ORGANISATION],
})

/** `DELETE /api/integrations/mcp/connections/:id/tools`: every tool back to the organisation's choice. */
export const resetIntegrationMcpMyToolsRoute = defineRoute({
  id: 'integrations.mcp.reset-my-tools',
  method: 'DELETE',
  path: '/api/integrations/mcp/connections/:id/tools',
  response: integrationMcpMyToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_OWN_CONNECTION],
})

/** `DELETE /api/integrations/mcp/servers/:id` → 204: remove it, its connections and its decisions. */
export const removeIntegrationMcpServerRoute = defineRoute({
  id: 'integrations.mcp.remove-server',
  method: 'DELETE',
  path: '/api/integrations/mcp/servers/:id',
  response: null,
  status: [204],
  errors: [FORBIDDEN, DARK, NO_SUCH_SERVER],
})

/**
 * `POST /api/integrations/mcp/servers/:id/connections`: connect to a server the caller may use. An
 * admin connects the organisation, a member themselves where the server allows personal
 * connections. An API key or no sign-in connects at once (a refused key is the 422); OAuth answers
 * the server's sign-in URL, and the server sends the browser back to the integrations callback.
 */
export const startIntegrationMcpConnectionRoute = defineRoute({
  id: 'integrations.mcp.connect',
  method: 'POST',
  path: '/api/integrations/mcp/servers/:id/connections',
  body: startIntegrationMcpConnectionRequestSchema,
  response: startIntegrationConnectionResponseSchema,
  errors: [
    FORBIDDEN,
    DARK,
    NO_SUCH_SERVER,
    MCP_POLICY_REFUSED,
    USER_CONNECTIONS_OFF,
    ALREADY_CONNECTED,
    CREDENTIAL_REFUSED,
    MCP_SIGN_IN_UNAVAILABLE,
  ],
})
