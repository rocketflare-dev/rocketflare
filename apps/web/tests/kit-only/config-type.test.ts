/**
 * `AppConfig`, member for member, as the single-schema `config.ts` typed it BEFORE the move to
 * package slices: the list below was printed by the compiler from that type. A composition that
 * widened a member (to `string`, `unknown` or `any`), dropped one, or let an index signature in
 * fails `pnpm typecheck` here. Kit-only: it pins the kit's own keys, and a copy's `appConfig` adds
 * its own. Two members were added since, on purpose: `APP_SLUG` (the app's machine name, which the
 * jobs queue and the API-key prefix derive from) `EMAIL_SENDER` (0.52.0: the deployment's
 * email sender), `NO_INDEX` (1.0: ask search engines not to index the app) and
 * `ALLOWED_EMAIL_DOMAINS` (1.0: the email domains that may sign in), `PUBLIC_BODY_MAX_BYTES`
 * (the host ceiling on a public body, the app's to raise), `VALIDATION_MESSAGES` (the 400
 * message's wording, the app's to choose), `ORG_WORD` / `ORG_WORDS` (the app's word for an
 * organisation, from its brand) and `CHAT_APPROVAL_TTL_SECONDS` (how long a chat approval waits).
 *
 * `OIDC_ROLE_MAP`'s value is the app's roles an issuer may map to (`IdpAppRole`), so an app role
 * added the documented way (`APP_ROLES`, .claude/skills/rf-how-do-i/roles.md §5) widens it. The member is pinned to that
 * type, and the kit's OWN default set — the built-in roles less `owner` and `support` — is pinned
 * separately to `'admin' | 'member'`: adding a role compiles, and changing the kit's defaults or
 * the map's value type fails here.
 */
import type { AgentsSliceConfig } from '@rocketflare/kit-agents/config'
import type { AiSliceConfig } from '@rocketflare/kit-ai/config'
import type { IdpAppRole } from '@rocketflare/kit-contracts/identity/internal/idp'
import type { BuiltInRole } from '@rocketflare/kit-contracts/registry/roles'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { IntegrationsSliceConfig } from '@rocketflare/kit-integrations/config'
import type { McpSliceConfig } from '@rocketflare/kit-mcp/config'
import { describe, expectTypeOf, it } from 'vitest'
import type { AppConfig } from '@/config'

interface AppConfigBefore {
  AGENT_AUDIT_FULL_ARGS: boolean
  AGENT_AUDIT_RETENTION_DAYS: number
  AGENT_INTERRUPT_TIMEOUT: string
  AGENT_MAX_ACTIVE_RUNS_PER_TENANT: number
  AGENT_MAX_OUTPUT_TOKENS: number
  AGENT_MAX_TURNS: number
  AGENT_RUN_MAX_COST_USD?: number | undefined
  AGENT_RUN_MAX_TOKENS?: number | undefined
  AGENT_TENANT_DAILY_COST_USD?: number | undefined
  AGENT_TRANSCRIPT_RETENTION_DAYS: number
  AI_IMAGE_MAX_BYTES: number
  AI_IMAGE_MAX_TOTAL_BYTES: number
  AI_PLATFORM_CHAT_MODEL?: string | undefined
  ANTHROPIC_API_KEY?: string | undefined
  APP_ENV: 'development' | 'staging' | 'production'
  APP_FAVICON_URL?: string | undefined
  APP_LOGO_URL?: string | undefined
  APP_NAME: string
  APP_SLUG: string
  APP_TAGLINE?: string | undefined
  APP_URL: string
  AUTH_OIDC_ONLY: boolean
  BOOTSTRAP_ADMIN_EMAILS: string[]
  CHAT_APPROVAL_TTL_SECONDS: number
  CHAT_HISTORY_MAX_CHARS: number
  CHAT_KNOWLEDGE_TOOLS: boolean
  CHAT_MAX_OUTPUT_TOKENS?: number | undefined
  CHAT_TENANT_DAILY_COST_USD?: number | undefined
  CHAT_USER_DAILY_COST_USD?: number | undefined
  DATA_JURISDICTION?: 'eu' | 'us' | 'fedramp' | undefined
  DATABASE_DRIVER: 'neon' | 'postgres'
  DATABASE_URL?: string | undefined
  DEPLOYMENT_ID?: string | undefined
  DEV_COOKIE_SCOPE: 'port' | 'host'
  EMAIL_FROM: string
  EMAIL_REPLY_TO?: string | undefined
  EMAIL_SENDER: 'resend' | 'cloudflare'
  EMBEDDINGS_API_KEY?: string | undefined
  EVENTS_RETENTION_DAYS: number
  FEATURES_ENABLED: string[]
  FEATURES_DISABLED: string[]
  FILES_BUCKET_NAME?: string | undefined
  GOOGLE_CLIENT_ID?: string | undefined
  GOOGLE_CLIENT_SECRET?: string | undefined
  IDENTITY_WEBHOOK_SECRET?: string | undefined
  INVITATION_EMAILS_PER_TENANT_PER_DAY: number
  EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY: number
  EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY: number
  REGISTRATION_EMAILS_PER_TENANT_PER_DAY: number
  INVITATION_EMAILS_PER_USER_PER_DAY: number
  KNOWLEDGE_TENANT_DAILY_COST_USD?: number | undefined
  LANGFUSE_BASE_URL: string
  LANGFUSE_PUBLIC_KEY?: string | undefined
  LANGFUSE_SECRET_KEY?: string | undefined
  LANGFUSE_TRACING_ENVIRONMENT?: string | undefined
  LOGIN_PANEL_ART?: 'type' | 'rocket' | 'none' | undefined
  LOG_LEVEL: 'error' | 'trace' | 'debug' | 'info' | 'warn' | 'fatal' | 'silent'
  MAX_OWNED_TENANTS_PER_USER: number
  MCP_CALLS_PER_GRANT_PER_MINUTE: number
  MCP_CALLS_PER_TENANT_PER_MINUTE: number
  MCP_CALLS_PER_USER_PER_MINUTE: number
  MCP_CALL_RETENTION_DAYS: number
  MCP_ENABLED_DEFAULT: boolean
  MCP_GRANT_IDLE_DAYS: number
  MCP_GRANT_MAX_DAYS: number
  MICROSOFT_CLIENT_ID?: string | undefined
  MICROSOFT_CLIENT_SECRET?: string | undefined
  NEON_LOCAL_PROXY?: string | undefined
  NO_INDEX: boolean
  OAUTH_ENCRYPTION_KEY?: string | undefined
  OAUTH_ENCRYPTION_KEY_PREVIOUS?: string | undefined
  INTEGRATIONS_MCP_SERVERS_DEFAULT: 'off' | 'trusted_only' | 'any'
  INTEGRATIONS_REFRESH_CLAIM_SECONDS: number
  INTEGRATIONS_RETENTION_DAYS: number
  INTEGRATIONS_OUTBOUND_MAX_FAILURES: number
  INTERNAL_DISPATCH_SECRET?: string | undefined
  OBSERVABILITY_CAPTURE_CONTENT: boolean
  OBSERVABILITY_PRESET?: 'langfuse' | 'phoenix' | 'generic' | undefined
  PUBLIC_BODY_MAX_BYTES: number
  VALIDATION_MESSAGES: 'paths' | 'fields'
  OBSERVABILITY_SPAN_RETENTION_DAYS: number
  OBSERVABILITY_TRACE_URL?: string | undefined
  OIDC_ADMIT_CLAIM?: string | undefined
  OIDC_CLIENT_ID?: string | undefined
  OIDC_CLIENT_SECRET?: string | undefined
  OIDC_GLOBAL_ADMIN_CLAIM?: string | undefined
  OIDC_ISSUER?: string | undefined
  OIDC_LABEL: string
  OIDC_MANAGED_TENANCY: boolean
  OIDC_ORGS_CLAIM: string
  OIDC_ROLE_MAP: { [x: string]: IdpAppRole }
  OIDC_SCOPES: string
  OIDC_SESSION_MAX_AGE_DAYS: number
  OIDC_TRUST_EMAIL: boolean
  OTEL_EXPORTER_OTLP_ENDPOINT?: string | undefined
  OTEL_EXPORTER_OTLP_HEADERS?: string | undefined
  OTEL_EXPORTER_OTLP_PROTOCOL?: 'http/json' | 'http/protobuf' | undefined
  PREVIEW_DATABASE_URL?: string | undefined
  R2_ACCESS_KEY_ID?: string | undefined
  R2_ACCOUNT_ID?: string | undefined
  R2_SECRET_ACCESS_KEY?: string | undefined
  RELEASE_VERSION: string
  RERANK_CANDIDATES?: number | undefined
  RERANK_MIN_SCORE?: number | undefined
  RESEND_API_KEY?: string | undefined
  SIGNUP_MODE: 'open' | 'invite_only' | 'approval'
  ALLOWED_EMAIL_DOMAINS: string[]
  PUBLIC_SITE_ANY_EMAIL_HOSTS: string[]
  TENANT_ADMIN_EMAILS: string[]
  TENANT_CREATION: 'self_service' | 'admin_only'
  TENANCY_MODE: 'multi' | 'single'
  /** Unset follows `TENANCY_MODE` (`tenantScopeMode`). */
  TENANT_SCOPE_MODE?: 'off' | 'enforce' | undefined
  TYPESAFE_API_KEY?: string | undefined
  PLATFORM_DECISIONS_ENGINE: 'clef' | 'chat'
  ORG_WORD: string
  ORG_WORDS: string
}

describe('AppConfig', () => {
  it('is the type it was before the slices, member for member', () => {
    expectTypeOf<AppConfig>().toEqualTypeOf<AppConfigBefore>()
    expectTypeOf<keyof AppConfig>().toEqualTypeOf<keyof AppConfigBefore>()
    // No index signature: an arbitrary string is not a key.
    expectTypeOf<string>().not.toExtend<keyof AppConfig>()
  })

  it('is exactly the five package slices intersected: the kit’s appConfig is empty', () => {
    type Intersected = CoreConfig &
      AiSliceConfig &
      AgentsSliceConfig &
      IntegrationsSliceConfig &
      McpSliceConfig
    expectTypeOf<AppConfig>().toEqualTypeOf<{ [K in keyof Intersected]: Intersected[K] }>()
  })

  it('maps an issuer role to the kit’s default roles, and to any the app adds', () => {
    // The kit's own default set: what `OIDC_ROLE_MAP` maps to in an app that adds no role.
    expectTypeOf<Exclude<BuiltInRole, 'owner' | 'support'>>().toEqualTypeOf<'admin' | 'member'>()
    // Every default stays mappable whatever the app adds (one way: an added role widens it).
    expectTypeOf<'admin' | 'member'>().toExtend<AppConfig['OIDC_ROLE_MAP'][string]>()
    expectTypeOf<AppConfig['OIDC_ROLE_MAP'][string]>().not.toExtend<'owner' | 'support'>()
  })
})
