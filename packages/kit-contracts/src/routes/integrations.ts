/**
 * `/api/integrations` — the organisation's integrations: the overview, an installation's settings,
 * and connections, the organisation's and the reader's own (`route:integrations`). Dark unless the
 * deployment ships `integrations`: then every route here is the 404 `feature_disabled`.
 *
 * Who may do what is the role matrix (`Integration`, `IntegrationConnection`), never a role name:
 * the errors below name the default matrix's answer. The OAuth callback is a public mount, not a
 * route a client calls, so it has no contract here.
 */
import {
  integrationConnectionListQuerySchema,
  integrationConnectionSchema,
  integrationInstallationSchema,
  integrationOverviewResponseSchema,
  integrationTestResponseSchema,
  startIntegrationConnectionRequestSchema,
  startIntegrationConnectionResponseSchema,
  updateIntegrationInstallationRequestSchema,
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
