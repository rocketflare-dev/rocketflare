/**
 * Each kit package's config slice holds exactly its own keys, as placed by the package that reads
 * each var lowest: kit-core's, kit-ai's, kit-agents' and
 * kit-mcp's, by type and at run time, disjoint, and together every key of `AppConfig`. Kit-only: it
 * pins the kit's own placement; a copy adds its keys to its `appConfig`.
 */

import { type AgentsSliceConfig, agentsConfig } from '@rocketflare/kit-agents/config'
import { type AiSliceConfig, aiConfig } from '@rocketflare/kit-ai/config'
import { type CoreConfig, coreConfig } from '@rocketflare/kit-core/config'
import {
  type IntegrationsSliceConfig,
  integrationsConfig,
} from '@rocketflare/kit-integrations/config'
import { type McpSliceConfig, mcpConfig } from '@rocketflare/kit-mcp/config'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AppConfig } from '@/config'

type CoreKeys =
  | 'APP_ENV'
  | 'APP_URL'
  | 'APP_NAME'
  | 'ORG_WORD'
  | 'ORG_WORDS'
  | 'APP_SLUG'
  | 'APP_TAGLINE'
  | 'LOGIN_PANEL_ART'
  | 'APP_LOGO_URL'
  | 'APP_FAVICON_URL'
  | 'NO_INDEX'
  | 'RELEASE_VERSION'
  | 'DEPLOYMENT_ID'
  | 'LOG_LEVEL'
  | 'EMAIL_FROM'
  | 'EMAIL_REPLY_TO'
  | 'EMAIL_SENDER'
  | 'TENANCY_MODE'
  | 'SIGNUP_MODE'
  | 'ALLOWED_EMAIL_DOMAINS'
  | 'TENANT_ADMIN_EMAILS'
  | 'TENANT_CREATION'
  | 'TENANT_SCOPE_MODE'
  | 'DEV_COOKIE_SCOPE'
  | 'DATABASE_DRIVER'
  | 'LANGFUSE_BASE_URL'
  | 'LANGFUSE_TRACING_ENVIRONMENT'
  | 'OTEL_EXPORTER_OTLP_ENDPOINT'
  | 'OTEL_EXPORTER_OTLP_PROTOCOL'
  | 'OBSERVABILITY_PRESET'
  | 'OBSERVABILITY_CAPTURE_CONTENT'
  | 'OBSERVABILITY_TRACE_URL'
  | 'OBSERVABILITY_SPAN_RETENTION_DAYS'
  | 'EVENTS_RETENTION_DAYS'
  | 'MAX_OWNED_TENANTS_PER_USER'
  | 'INVITATION_EMAILS_PER_USER_PER_DAY'
  | 'INVITATION_EMAILS_PER_TENANT_PER_DAY'
  | 'EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY'
  | 'EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY'
  | 'REGISTRATION_EMAILS_PER_TENANT_PER_DAY'
  | 'PUBLIC_SITE_ANY_EMAIL_HOSTS'
  | 'PUBLIC_BODY_MAX_BYTES'
  | 'VALIDATION_MESSAGES'
  | 'FEATURES_ENABLED'
  | 'FEATURES_DISABLED'
  | 'OIDC_ISSUER'
  | 'OIDC_CLIENT_ID'
  | 'OIDC_LABEL'
  | 'OIDC_SCOPES'
  | 'AUTH_OIDC_ONLY'
  | 'OIDC_TRUST_EMAIL'
  | 'OIDC_MANAGED_TENANCY'
  | 'OIDC_ORGS_CLAIM'
  | 'OIDC_ROLE_MAP'
  | 'OIDC_ADMIT_CLAIM'
  | 'OIDC_GLOBAL_ADMIN_CLAIM'
  | 'OIDC_SESSION_MAX_AGE_DAYS'
  | 'DATABASE_URL'
  | 'PREVIEW_DATABASE_URL'
  | 'NEON_LOCAL_PROXY'
  | 'OAUTH_ENCRYPTION_KEY'
  | 'OAUTH_ENCRYPTION_KEY_PREVIOUS'
  | 'INTERNAL_DISPATCH_SECRET'
  | 'IDENTITY_WEBHOOK_SECRET'
  | 'RESEND_API_KEY'
  | 'R2_ACCOUNT_ID'
  | 'FILES_BUCKET_NAME'
  | 'DATA_JURISDICTION'
  | 'R2_ACCESS_KEY_ID'
  | 'R2_SECRET_ACCESS_KEY'
  | 'BOOTSTRAP_ADMIN_EMAILS'
  | 'GOOGLE_CLIENT_ID'
  | 'GOOGLE_CLIENT_SECRET'
  | 'MICROSOFT_CLIENT_ID'
  | 'MICROSOFT_CLIENT_SECRET'
  | 'OIDC_CLIENT_SECRET'
  | 'LANGFUSE_PUBLIC_KEY'
  | 'LANGFUSE_SECRET_KEY'
  | 'OTEL_EXPORTER_OTLP_HEADERS'
type AiKeys =
  | 'AGENT_MAX_OUTPUT_TOKENS'
  | 'AGENT_MAX_TURNS'
  | 'AGENT_TENANT_DAILY_COST_USD'
  | 'CHAT_TENANT_DAILY_COST_USD'
  | 'CHAT_USER_DAILY_COST_USD'
  | 'KNOWLEDGE_TENANT_DAILY_COST_USD'
  | 'RERANK_CANDIDATES'
  | 'RERANK_MIN_SCORE'
  | 'CHAT_KNOWLEDGE_TOOLS'
  | 'CHAT_HISTORY_MAX_CHARS'
  | 'CHAT_MAX_OUTPUT_TOKENS'
  | 'CHAT_APPROVAL_TTL_SECONDS'
  | 'AI_IMAGE_MAX_BYTES'
  | 'AI_IMAGE_MAX_TOTAL_BYTES'
  | 'ANTHROPIC_API_KEY'
  | 'AI_PLATFORM_CHAT_MODEL'
  | 'EMBEDDINGS_API_KEY'
  | 'TYPESAFE_API_KEY'
  | 'PLATFORM_DECISIONS_ENGINE'
type AgentsKeys =
  | 'AGENT_TRANSCRIPT_RETENTION_DAYS'
  | 'AGENT_AUDIT_RETENTION_DAYS'
  | 'AGENT_AUDIT_FULL_ARGS'
  | 'AGENT_MAX_ACTIVE_RUNS_PER_TENANT'
  | 'AGENT_RUN_MAX_TOKENS'
  | 'AGENT_RUN_MAX_COST_USD'
  | 'AGENT_INTERRUPT_TIMEOUT'
type IntegrationsKeys =
  | 'INTEGRATIONS_MCP_SERVERS_DEFAULT'
  | 'INTEGRATIONS_REFRESH_CLAIM_SECONDS'
  | 'INTEGRATIONS_RETENTION_DAYS'
  | 'INTEGRATIONS_OUTBOUND_MAX_FAILURES'
type McpKeys =
  | 'MCP_ENABLED_DEFAULT'
  | 'MCP_GRANT_IDLE_DAYS'
  | 'MCP_GRANT_MAX_DAYS'
  | 'MCP_CALL_RETENTION_DAYS'
  | 'MCP_CALLS_PER_GRANT_PER_MINUTE'
  | 'MCP_CALLS_PER_USER_PER_MINUTE'
  | 'MCP_CALLS_PER_TENANT_PER_MINUTE'

const KEYS = {
  core: [
    'APP_ENV',
    'APP_URL',
    'APP_SLUG',
    'APP_NAME',
    'ORG_WORD',
    'ORG_WORDS',
    'APP_TAGLINE',
    'LOGIN_PANEL_ART',
    'APP_LOGO_URL',
    'APP_FAVICON_URL',
    'NO_INDEX',
    'RELEASE_VERSION',
    'DEPLOYMENT_ID',
    'LOG_LEVEL',
    'EMAIL_FROM',
    'EMAIL_REPLY_TO',
    'EMAIL_SENDER',
    'TENANCY_MODE',
    'SIGNUP_MODE',
    'ALLOWED_EMAIL_DOMAINS',
    'TENANT_ADMIN_EMAILS',
    'TENANT_CREATION',
    'TENANT_SCOPE_MODE',
    'DEV_COOKIE_SCOPE',
    'DATABASE_DRIVER',
    'LANGFUSE_BASE_URL',
    'LANGFUSE_TRACING_ENVIRONMENT',
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_EXPORTER_OTLP_PROTOCOL',
    'OBSERVABILITY_PRESET',
    'OBSERVABILITY_CAPTURE_CONTENT',
    'OBSERVABILITY_TRACE_URL',
    'OBSERVABILITY_SPAN_RETENTION_DAYS',
    'EVENTS_RETENTION_DAYS',
    'MAX_OWNED_TENANTS_PER_USER',
    'INVITATION_EMAILS_PER_USER_PER_DAY',
    'INVITATION_EMAILS_PER_TENANT_PER_DAY',
    'EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY',
    'EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY',
    'REGISTRATION_EMAILS_PER_TENANT_PER_DAY',
    'PUBLIC_SITE_ANY_EMAIL_HOSTS',
    'PUBLIC_BODY_MAX_BYTES',
    'VALIDATION_MESSAGES',
    'FEATURES_ENABLED',
    'FEATURES_DISABLED',
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_LABEL',
    'OIDC_SCOPES',
    'AUTH_OIDC_ONLY',
    'OIDC_TRUST_EMAIL',
    'OIDC_MANAGED_TENANCY',
    'OIDC_ORGS_CLAIM',
    'OIDC_ROLE_MAP',
    'OIDC_ADMIT_CLAIM',
    'OIDC_GLOBAL_ADMIN_CLAIM',
    'OIDC_SESSION_MAX_AGE_DAYS',
    'DATABASE_URL',
    'PREVIEW_DATABASE_URL',
    'NEON_LOCAL_PROXY',
    'OAUTH_ENCRYPTION_KEY',
    'OAUTH_ENCRYPTION_KEY_PREVIOUS',
    'INTERNAL_DISPATCH_SECRET',
    'IDENTITY_WEBHOOK_SECRET',
    'RESEND_API_KEY',
    'R2_ACCOUNT_ID',
    'FILES_BUCKET_NAME',
    'DATA_JURISDICTION',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'BOOTSTRAP_ADMIN_EMAILS',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'MICROSOFT_CLIENT_ID',
    'MICROSOFT_CLIENT_SECRET',
    'OIDC_CLIENT_SECRET',
    'LANGFUSE_PUBLIC_KEY',
    'LANGFUSE_SECRET_KEY',
    'OTEL_EXPORTER_OTLP_HEADERS',
  ],
  ai: [
    'AGENT_MAX_OUTPUT_TOKENS',
    'AGENT_MAX_TURNS',
    'AGENT_TENANT_DAILY_COST_USD',
    'CHAT_TENANT_DAILY_COST_USD',
    'CHAT_USER_DAILY_COST_USD',
    'KNOWLEDGE_TENANT_DAILY_COST_USD',
    'RERANK_CANDIDATES',
    'RERANK_MIN_SCORE',
    'CHAT_KNOWLEDGE_TOOLS',
    'CHAT_HISTORY_MAX_CHARS',
    'CHAT_MAX_OUTPUT_TOKENS',
    'CHAT_APPROVAL_TTL_SECONDS',
    'AI_IMAGE_MAX_BYTES',
    'AI_IMAGE_MAX_TOTAL_BYTES',
    'ANTHROPIC_API_KEY',
    'AI_PLATFORM_CHAT_MODEL',
    'EMBEDDINGS_API_KEY',
    'TYPESAFE_API_KEY',
    'PLATFORM_DECISIONS_ENGINE',
  ],
  agents: [
    'AGENT_TRANSCRIPT_RETENTION_DAYS',
    'AGENT_AUDIT_RETENTION_DAYS',
    'AGENT_AUDIT_FULL_ARGS',
    'AGENT_MAX_ACTIVE_RUNS_PER_TENANT',
    'AGENT_RUN_MAX_TOKENS',
    'AGENT_RUN_MAX_COST_USD',
    'AGENT_INTERRUPT_TIMEOUT',
  ],
  integrations: [
    'INTEGRATIONS_MCP_SERVERS_DEFAULT',
    'INTEGRATIONS_REFRESH_CLAIM_SECONDS',
    'INTEGRATIONS_RETENTION_DAYS',
    'INTEGRATIONS_OUTBOUND_MAX_FAILURES',
  ],
  mcp: [
    'MCP_ENABLED_DEFAULT',
    'MCP_GRANT_IDLE_DAYS',
    'MCP_GRANT_MAX_DAYS',
    'MCP_CALL_RETENTION_DAYS',
    'MCP_CALLS_PER_GRANT_PER_MINUTE',
    'MCP_CALLS_PER_USER_PER_MINUTE',
    'MCP_CALLS_PER_TENANT_PER_MINUTE',
  ],
}

describe('the kit packages’ config slices', () => {
  it('each type holds exactly its package’s keys', () => {
    expectTypeOf<keyof CoreConfig>().toEqualTypeOf<CoreKeys>()
    expectTypeOf<keyof AiSliceConfig>().toEqualTypeOf<AiKeys>()
    expectTypeOf<keyof AgentsSliceConfig>().toEqualTypeOf<AgentsKeys>()
    expectTypeOf<keyof IntegrationsSliceConfig>().toEqualTypeOf<IntegrationsKeys>()
    expectTypeOf<keyof McpSliceConfig>().toEqualTypeOf<McpKeys>()
    expectTypeOf<keyof AppConfig>().toEqualTypeOf<
      CoreKeys | AiKeys | AgentsKeys | IntegrationsKeys | McpKeys
    >()
  })

  it('each shape declares exactly those keys, and no key twice', () => {
    const shapes = {
      core: coreConfig({ APP_SLUG: 'x', APP_NAME: 'x', EMAIL_FROM: 'x' }).shape,
      ai: aiConfig.shape,
      agents: agentsConfig.shape,
      integrations: integrationsConfig.shape,
      mcp: mcpConfig.shape,
    }
    for (const [pkg, shape] of Object.entries(shapes)) {
      expect(Object.keys(shape).sort(), pkg).toEqual([...KEYS[pkg as keyof typeof KEYS]].sort())
    }
    const all = Object.values(KEYS).flat()
    expect(new Set(all).size).toBe(all.length)
  })
})
