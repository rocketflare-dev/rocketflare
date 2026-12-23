// The test kit's fixture app: a snapshot of the kit's `apps/web/src/config.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's configuration: the kit packages' config slices, the app's own, and the installed units'
 * vars, composed into one schema over the Worker `env` object and one `loadConfig(env)`, validated
 * lazily and memoised per isolate by env identity. `kit.config` hands it to `fetch` (via
 * `configMiddleware`), `queue` and `scheduled`, so all three entry points fail identically.
 *
 * Add a var of the app's own to `appConfig` below, typed; a plugin's or domain's `config` shape
 * joins through `units`, validated but untyped (a unit reads its own keys with its own shape).
 * Only vars and secrets live here; bindings (HYPERDRIVE, RATE_LIMIT_KV, ASSETS, ...) stay on
 * `c.env`. The type this composition parses to is registered for kit code in `src/env.ts`.
 */

import { agentsConfig } from '@rocketflare/kit-agents/config'
import { aiConfig } from '@rocketflare/kit-ai/config'
import { coreConfig } from '@rocketflare/kit-core/config'
import { buildConfig, type ConfigOf, configSlice } from '@rocketflare/kit-core/config/build'
import { integrationsConfig } from '@rocketflare/kit-integrations/config'
import { mcpConfig } from '@rocketflare/kit-mcp/config'
import { contracts, sharedUnits } from '../../shared/units'
import { BRAND } from './brand'

/** This app's own vars, typed: add a key with its schema, and a `refine` for checks across keys. */
const appConfig = configSlice({})

const slices = [
  // The app's names (`src/brand.ts`): its slug, the name it shows and sends mail as, its word.
  coreConfig({
    APP_SLUG: BRAND.slug,
    APP_NAME: BRAND.name,
    EMAIL_FROM: `${BRAND.name} <noreply@example.com>`,
    // What emails and server messages call an organisation: the brand's word, as the screens say.
    ORG_WORD: BRAND.words.organisation,
    ORG_WORDS: BRAND.words.organisations,
    // The host ceiling on a plugin public mount's or public site form's body (413 above it): the
    // app's to raise for a protocol that needs more (a SCIM bulk request, a signed SAML POST);
    // `PUBLIC_BODY_MAX_BYTES` in `[vars]` overrides it per deployment.
    PUBLIC_BODY_MAX_BYTES: 10 * 1024 * 1024,
    // The roles `OIDC_ROLE_MAP` may map to: the app's, its added ones included.
    idpRoles: contracts.roles,
  }),
  aiConfig,
  agentsConfig,
  // What an organisation that never chose starts with: `createIntegrationsConfig({
  // INTEGRATIONS_MCP_SERVERS_DEFAULT: 'trusted_only' })` for AI tool connections, and
  // `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` for the MCP server, in place of these two.
  integrationsConfig,
  mcpConfig,
  appConfig,
] as const

export const { schema: configSchema, loadConfig } = buildConfig({
  slices,
  // The plugins' and domains' `config` shapes: validated with everything else, so a missing var
  // fails at `loadConfig` rather than at the unit's first request; not part of the type.
  units: sharedUnits,
})

/** The config this composition parses to (registered as kit code's `AppConfig` in `src/env.ts`). */
export type ComposedConfig = ConfigOf<typeof slices>

export {
  type AppEnvName,
  configuredOAuthProviders,
  hasEmail,
  hasOidc,
  isDevelopment,
  isIdpManaged,
  isOidcOnly,
  isProduction,
  LOG_LEVELS,
  type OAuthProviderName,
  oauthRedirectUri,
  r2SigningCredentials,
} from '@rocketflare/kit-core/config'
export { ConfigError } from '@rocketflare/kit-core/config/build'
export type { AppConfig } from '@rocketflare/kit-core/config/registry'
