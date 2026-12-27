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
 * one, edits it, chooses how each of its tools may be used, or removes it, or sets the organisation's policy.
 * A member lists only the servers they may use (the policy on, at least one tool not off) and
 * never a server's tool picker. No response carries a credential.
 *
 * Inbound webhooks (`/api/integrations/webhooks/…`) are managed by whoever may manage the
 * connection they are for: the deliveries, one delivery's thread, Replay, the endpoints and a
 * secret's rotation. The vendor's own calls land on `/api/hooks/integrations/…`, a public mount
 * with no contract here. No answer carries the vendor's payload or a stored secret.
 *
 * Outbound webhooks (`/api/integrations/outbound/…`) are declared by the developer; an admin only
 * turns each on or off, reads the delivery log and replays a delivery. There is no route that adds
 * one or names a URL.
 */
import {
  addIntegrationMcpServerRequestSchema,
  integrationConnectionListQuerySchema,
  integrationConnectionSchema,
  integrationInboxDetailSchema,
  integrationInboxItemSchema,
  integrationInboxListQuerySchema,
  integrationInstallationSchema,
  integrationMcpMyToolsResponseSchema,
  integrationMcpPolicySchema,
  integrationMcpServerListResponseSchema,
  integrationMcpServerSchema,
  integrationMcpServerToolsResponseSchema,
  integrationOutboundDeliveryListQuerySchema,
  integrationOutboundDeliverySchema,
  integrationOutboundListQuerySchema,
  integrationOutboundListResponseSchema,
  integrationOutboundSchema,
  integrationOverviewResponseSchema,
  integrationTestResponseSchema,
  integrationWebhookEndpointListQuerySchema,
  integrationWebhookEndpointListResponseSchema,
  rotateIntegrationWebhookSecretRequestSchema,
  rotateIntegrationWebhookSecretResponseSchema,
  startIntegrationConnectionRequestSchema,
  startIntegrationConnectionResponseSchema,
  startIntegrationMcpConnectionRequestSchema,
  updateIntegrationInstallationRequestSchema,
  updateIntegrationMcpMyToolsRequestSchema,
  updateIntegrationMcpPolicyRequestSchema,
  updateIntegrationMcpServerRequestSchema,
  updateIntegrationMcpToolsRequestSchema,
  updateIntegrationOutboundRequestSchema,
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
  when: 'the organisation turned that tool off, so nobody turns it on for themselves',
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
  when: 'the server did not answer `tools/list`, or refused the credential; at sign-in, its address did not answer at all',
}

const MCP_ADDRESS_UNANSWERED = {
  status: 422,
  code: 'mcp_server_unreachable',
  when: 'nothing answered at the address (no such name, refused, or no answer in time); any HTTP answer, a 401 included, counts',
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
  errors: [FORBIDDEN, DARK, MCP_POLICY_REFUSED, MCP_SLUG_TAKEN, MCP_ADDRESS_UNANSWERED],
})

/**
 * `PATCH /api/integrations/mcp/servers/:id`: change its name, address or sign-in. A new address or
 * kind of sign-in signs everyone out of it and clears its tools.
 */
export const updateIntegrationMcpServerRoute = defineRoute({
  id: 'integrations.mcp.update-server',
  method: 'PATCH',
  path: '/api/integrations/mcp/servers/:id',
  body: updateIntegrationMcpServerRequestSchema,
  response: integrationMcpServerSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_SERVER, MCP_POLICY_REFUSED, MCP_ADDRESS_UNANSWERED],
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

/** `PUT /api/integrations/mcp/connections/:id/tools`: choose how the caller's own connection uses each tool, or go back to the organisation's choice. */
export const updateIntegrationMcpMyToolsRoute = defineRoute({
  id: 'integrations.mcp.update-my-tools',
  method: 'PUT',
  path: '/api/integrations/mcp/connections/:id/tools',
  body: updateIntegrationMcpMyToolsRequestSchema,
  response: integrationMcpMyToolsResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_OWN_CONNECTION, LOOSER_THAN_ORGANISATION],
})

/**
 * `PUT /api/integrations/:integrationId/my-tools` → 204: how the caller's own account at an integration
 * the code declares uses each tool, or `null` back to the organisation's choice. The overview says them.
 */
export const updateMyIntegrationToolsRoute = defineRoute({
  id: 'integrations.update-my-tools',
  method: 'PUT',
  path: '/api/integrations/:integrationId/my-tools',
  body: updateIntegrationMcpMyToolsRequestSchema,
  response: null,
  status: [204],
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
    MCP_SERVER_UNREACHABLE,
  ],
})

const NO_SUCH_DELIVERY = {
  status: 404,
  code: 'not_found',
  when: 'no delivery the caller may manage has the id',
}
const NO_SUCH_ENDPOINT = {
  status: 404,
  code: 'not_found',
  when: 'no webhook endpoint the caller may manage has the id',
}
const ENDPOINT_BUSY = {
  status: 409,
  code: 'endpoint_busy',
  when: 'the vendor is being told something else about the endpoint: try again in a moment',
}
const VENDOR_UNAVAILABLE_ENDPOINT = {
  status: 409,
  code: 'vendor_unavailable',
  when: 'the vendor would not take the new secret: nothing changed',
}
const DELIVERY_IN_FLIGHT = {
  status: 409,
  code: 'delivery_in_flight',
  when: 'the delivery is still being processed: wait for it to finish or fail',
}

/**
 * `GET /api/integrations/webhooks/deliveries`: what one integration or one connection received,
 * newest first, a page at a time. Never the vendor's payload.
 */
export const listIntegrationDeliveriesRoute = defineRoute({
  id: 'integrations.webhooks.deliveries',
  method: 'GET',
  path: '/api/integrations/webhooks/deliveries',
  query: integrationInboxListQuerySchema,
  response: paginatedResponse(integrationInboxItemSchema),
  errors: [FORBIDDEN, DARK],
})

/** `GET /api/integrations/webhooks/deliveries/:id`: one delivery, its events and the runs they started. */
export const getIntegrationDeliveryRoute = defineRoute({
  id: 'integrations.webhooks.delivery',
  method: 'GET',
  path: '/api/integrations/webhooks/deliveries/:id',
  response: integrationInboxDetailSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_DELIVERY],
})

/**
 * `POST /api/integrations/webhooks/deliveries/:id/replay` → 202: run a processed or failed delivery
 * again from what was stored. Admin only. Replay emits afresh: its events are new (the key carries
 * the replay's own id), so the agents they trigger run again; a queue retry of one Replay emits
 * nothing twice. 409 `delivery_in_flight` while it runs. Audited as `integration.webhook_replayed`.
 */
export const replayIntegrationDeliveryRoute = defineRoute({
  id: 'integrations.webhooks.replay',
  method: 'POST',
  path: '/api/integrations/webhooks/deliveries/:id/replay',
  response: integrationInboxItemSchema,
  status: [202],
  errors: [FORBIDDEN, DARK, NO_SUCH_DELIVERY, DELIVERY_IN_FLIGHT],
})

/** `GET /api/integrations/webhooks/endpoints`: one integration's or one connection's, with their URLs. */
export const listIntegrationWebhookEndpointsRoute = defineRoute({
  id: 'integrations.webhooks.endpoints',
  method: 'GET',
  path: '/api/integrations/webhooks/endpoints',
  query: integrationWebhookEndpointListQuerySchema,
  response: integrationWebhookEndpointListResponseSchema,
  errors: [FORBIDDEN, DARK],
})

/**
 * `POST /api/integrations/webhooks/endpoints/:id/rotate`: a new secret; the one before verifies until
 * the overlap ends. Admin only. The new secret is shown in this answer once and never again, and only
 * for an integration whose vendor has a person paste it (`secret` is null when the app subscribes
 * through the vendor's API and hands the secret over itself). Audited as
 * `integration.webhook_secret_rotated`.
 */
export const rotateIntegrationWebhookSecretRoute = defineRoute({
  id: 'integrations.webhooks.rotate',
  method: 'POST',
  path: '/api/integrations/webhooks/endpoints/:id/rotate',
  body: rotateIntegrationWebhookSecretRequestSchema,
  response: rotateIntegrationWebhookSecretResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_ENDPOINT, ENDPOINT_BUSY, VENDOR_UNAVAILABLE_ENDPOINT],
})

const NO_SUCH_OUTBOUND = {
  status: 404,
  code: 'not_found',
  when: 'the integration declares no outbound webhook with this key',
}
const NO_SUCH_OUTBOUND_DELIVERY = {
  status: 404,
  code: 'not_found',
  when: 'no outbound delivery in this organisation has the id',
}
const OUTBOUND_IN_FLIGHT = {
  status: 409,
  code: 'delivery_in_flight',
  when: 'the delivery is still being sent: wait for it to finish or fail',
}
const OUTBOUND_NO_ADDRESS = {
  status: 409,
  code: 'address_missing',
  when: 'the webhook sends to the address an admin enters and the installation has none yet',
}

/** `GET /api/integrations/outbound`: the declared webhooks with this organisation's switches. */
export const listIntegrationOutboundRoute = defineRoute({
  id: 'integrations.outbound',
  method: 'GET',
  path: '/api/integrations/outbound',
  query: integrationOutboundListQuerySchema,
  response: integrationOutboundListResponseSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_INTEGRATION],
})

/**
 * `PUT /api/integrations/outbound/:integrationId/:key`: turn one declared webhook on or off. Admin
 * only. Turning it on clears the failure count and the reason it was turned off. Audited as
 * `integration.outbound_toggled`.
 */
export const updateIntegrationOutboundRoute = defineRoute({
  id: 'integrations.outbound.update',
  method: 'PUT',
  path: '/api/integrations/outbound/:integrationId/:key',
  body: updateIntegrationOutboundRequestSchema,
  response: integrationOutboundSchema,
  errors: [FORBIDDEN, DARK, NO_SUCH_INTEGRATION, NO_SUCH_OUTBOUND, OUTBOUND_NO_ADDRESS],
})

/** `GET /api/integrations/outbound/deliveries`: the log, newest first, a page at a time. Never what was sent. */
export const listIntegrationOutboundDeliveriesRoute = defineRoute({
  id: 'integrations.outbound.deliveries',
  method: 'GET',
  path: '/api/integrations/outbound/deliveries',
  query: integrationOutboundDeliveryListQuerySchema,
  response: paginatedResponse(integrationOutboundDeliverySchema),
  errors: [FORBIDDEN, DARK],
})

/**
 * `POST /api/integrations/outbound/deliveries/:id/replay` -> 202: send a failed (or sent) delivery
 * again; the handler runs again on its event, so what is sent is what the handler makes now. Admin
 * only. 409 `delivery_in_flight` while it is being sent.
 */
export const replayIntegrationOutboundDeliveryRoute = defineRoute({
  id: 'integrations.outbound.replay',
  method: 'POST',
  path: '/api/integrations/outbound/deliveries/:id/replay',
  response: integrationOutboundDeliverySchema,
  status: [202],
  errors: [FORBIDDEN, DARK, NO_SUCH_OUTBOUND_DELIVERY, OUTBOUND_IN_FLIGHT],
})
