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

/**
 * `ctx.integrations`: the client a tool, a job, an event handler or an agent run reaches an
 * integration through, so a plugin or a domain never builds one. `client({ integration })` answers
 * the {@link IntegrationClient} (or throws `NotConnectedError` whose `hint` is worded for a person);
 * `resolveConnection({ integration })` answers `{ ok: false, error: 'not_connected', hint }` instead
 * of throwing. **Whose credential acts is never an argument**: the actor, the requester, the run and
 * an `actAs` person come from the context, by the rules in `docs/CONCEPTS.md` (a requester's own
 * connection, else the organisation's where the integration allows it; an event, a schedule or a
 * system run, the organisation's only; `actAs` only under that person's recorded consent). The tools
 * an integration declares are stricter: they use the organisation's for a person without their own
 * only while an admin shares it. Every call's span and the tool's audit row say whom it ran as. A tool, an event handler and an agent run
 * have their organisation; a job or a cron task names it per call (`tenantId`).
 *
 * `mcp(target)` is reviewed code calling an MCP server's tool itself: a declared MCP integration's
 * id or an admin-added server's slug. No approval (the code decides, not a model), but the
 * organisation's MCP policy, the installation's switch, who acts and the tool being listed are
 * checked at every call, and every call writes `tool.called` (the run's id when in one) saying whom
 * it ran as. The result is the server's word: hand it to a model only as untrusted data.
 *
 * ```ts
 * const result = await ctx.integrations.mcp('linear').callTool('create_issue', { title })
 * ```
 */
export type {
  BackgroundIntegrations,
  ContextIntegrations,
  IntegrationMcp,
  IntegrationTarget,
} from '@rocketflare/kit-integrations/client/context'
/**
 * What the client throws, with no secret in any message: `host_not_allowed` (a URL off `hosts`),
 * `needs_reconnect`, `rate_limited` (carrying `extra.retryAfterSeconds`), `timeout`,
 * `response_too_large`. A tool handler may let them propagate; the run records the failure.
 */
export {
  IntegrationError,
  type IntegrationErrorCode,
  NotConnectedError,
} from '@rocketflare/kit-integrations/client/errors'
export {
  type ApiKeyAuth,
  type ApiKeyPlacement,
  type ApiKeyTarget,
  apiKeyAuth,
  defineIntegration,
  defineWebhooks,
  type IntegrationAccount,
  type IntegrationAuth,
  type IntegrationClient,
  type IntegrationConnectedContext,
  type IntegrationConsent,
  type IntegrationConsentContinue,
  type IntegrationConsentInput,
  type IntegrationDefinition,
  IntegrationDefinitionError,
  type IntegrationEnvironment,
  type IntegrationEnvironments,
  type IntegrationEvents,
  type IntegrationHealth,
  type IntegrationIdentity,
  type IntegrationOutboundContext,
  type IntegrationOutboundEvent,
  type IntegrationOutboundWebhook,
  type IntegrationProduct,
  type IntegrationRequestInit,
  type IntegrationSdkHooks,
  type IntegrationToolBuilder,
  type IntegrationWebhookContext,
  type IntegrationWebhookEvent,
  type IntegrationWebhookHandshake,
  type IntegrationWebhookHandshakeAnswer,
  type IntegrationWebhookRequest,
  type IntegrationWebhookSubscribeContext,
  type IntegrationWebhookSubscription,
  type IntegrationWebhooks,
  type IntegrationWebhookVerdict,
  type IntegrationWebhookVerifier,
  type McpIntegrationDeclaration,
  type McpIntegrationServer,
  type McpIntegrationTool,
  type McpToolApproval,
  type NoAuth,
  noAuth,
  type OAuth2Auth,
  oauth2Auth,
  on,
} from '@rocketflare/kit-integrations/define'
/**
 * For an app whose own approval card offers "always": keeps Always allow as the person's choice for
 * a tool of the account they connected (`Tool.ownChoice` on the tool that asked), where My
 * connections shows it and they change it. An admin's Off, and a workspace where every tool asks
 * first, still stand over it. Show `ownChoice.warning`, where there is one, before that answer. Pass the answering request's context: 403 where that person's role may
 * not change the connection.
 */
export {
  alwaysAllowOwnTool,
  type OwnChoice,
  type OwnToolChooser,
} from '@rocketflare/kit-integrations/mcp-personal'
/**
 * Receiving webhooks at a path a vendor fixes in its console: `integrationWebhookRouter({ mode,
 * id })` is a router for a public `outsideMounts` entry (`access: 'public'`, with its reason), the
 * same gate, checks and answers as `/api/hooks/integrations/e/:endpointId` and `/a/:integrationId`.
 * `signStandardWebhook` writes the `webhook-*` headers a Standard Webhooks receiver verifies;
 * `standardWebhooks.sign(secret, id, timestamp, body)` is the same for an outbound handler.
 */
export {
  signStandardWebhook,
  standardWebhooks,
} from '@rocketflare/kit-integrations/standard-webhooks'
export type { WebhookTarget } from '@rocketflare/kit-integrations/webhooks-receive'
export { integrationWebhookRouter } from '@rocketflare/kit-integrations/webhooks-router'
