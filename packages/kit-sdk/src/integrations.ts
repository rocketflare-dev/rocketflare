/**
 * Integrations (`kit:integrations`): what a plugin or a domain declares to connect the app to an
 * outside service, in its `integrations: [defineIntegration({...})]` slot. The declaration says
 * which hosts calls may reach, how a connection proves itself (an API key, OAuth 2 with PKCE, or
 * nothing), who may own a connection, and the health probe, tools and events the integration gives
 * agents. The organisation's admins turn each one on and connect it; the kit holds the credentials
 * sealed, and never returns one.
 *
 * ```ts
 * integrations: [
 *   defineIntegration({
 *     id: 'xero',
 *     title: 'Xero',
 *     description: 'Read invoices and contacts from your Xero organisation.',
 *     hosts: ['api.xero.com', 'identity.xero.com'],
 *     auth: [oauth2Auth({ authorizeUrl, tokenUrl, scopes, pkce: true, flows: ['auth_code'] })],
 *     ownership: 'org',
 *   }),
 * ]
 * ```
 *
 * Who may manage an integration is the role matrix (`Integration`, `IntegrationConnection`), which
 * an app changes with `withCells` / `withAppRoles` (`@rocketflare/kit-core/permissions/roles`): the
 * kit's services check by instance and never a role name.
 */
export {
  type ApiKeyAuth,
  type ApiKeyPlacement,
  apiKeyAuth,
  defineIntegration,
  type IntegrationAuth,
  type IntegrationClient,
  type IntegrationDefinition,
  IntegrationDefinitionError,
  type IntegrationHealth,
  type NoAuth,
  noAuth,
  type OAuth2Auth,
  oauth2Auth,
} from '@rocketflare/kit-integrations/define'
