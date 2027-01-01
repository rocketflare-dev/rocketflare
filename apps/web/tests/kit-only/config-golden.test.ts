/**
 * `loadConfig` pinned over a matrix of environments, so the move from one schema to a composition
 * of package slices is a refactor and nothing else. The fixture (`fixtures/config-golden-before.json`)
 * was recorded from the single-schema `config.ts` BEFORE the move; a difference here is a change in
 * what every request, job and cron validates its environment with.
 *
 * The matrix: no env at all, the minimum, both tomls' `[vars]`, every key at a non-default value,
 * every key blank, every key invalid (the exact issue path, code and message), the four
 * refinements and their combinations, the derived helpers over the credentials' combinations,
 * unknown vars, and the vars a plugin and a domain declare (two fixture units added to the app's
 * shipped units: the kit's examples declare none, which the key list pins). Kit-only: it pins the
 * kit's own makeup, read without the plugins kit.yml's CI job adds (`./added-plugins.ts`).
 *
 * The output is compared with its keys sorted and an absent key told apart from one present as
 * `undefined`. Key ORDER is not pinned: nothing reads the config by position. Issue order is
 * pinned within one case only where every issue comes from one package's keys; see
 * `crossSliceOrder` below.
 *
 * Record (on the base only): `RECORD_CONFIG_GOLDEN=1 pnpm test kit-only config-golden`. Re-recorded
 * once since, on purpose, for a key `main` added: `EMAIL_SENDER` (0.52.0), the recording's diff
 * exactly that key's entries; and for `NO_INDEX` (the response-headers seam), the same; and for
 * `ALLOWED_EMAIL_DOMAINS` (the email-domain fence), the same; and for `AI_IMAGE_MAX_BYTES` (image
 * content blocks), the same; and for `AI_IMAGE_MAX_TOTAL_BYTES` (the per-call image cap), the
 * same; and for `DATA_JURISDICTION` (the storage jurisdiction, blank in both tomls), the same; and for
 * `PUBLIC_BODY_MAX_BYTES` (the host ceiling on a public body), the same; and for
 * `AI_PLATFORM_CHAT_MODEL` (the platform tier's Anthropic model), the same; and for
 * `VALIDATION_MESSAGES` (the 400 message's wording), the same; and for
 * `CHAT_MAX_OUTPUT_TOKENS` (a chat reply's output cap), the same; and for `TENANT_ADMIN_EMAILS`
 * (who joins the single tenant as admin), the same; and for `TENANT_CREATION` (who creates an
 * organisation by hand), the same; and for `ORG_WORD` / `ORG_WORDS` (the app's word for an
 * organisation), the same; and for `CHAT_APPROVAL_TTL_SECONDS` (how long a chat approval waits),
 * the same; and for `PUBLIC_SITE_ANY_EMAIL_HOSTS`, `REGISTRATION_EMAILS_PER_TENANT_PER_DAY` and
 * `EXTERNAL_INVITATION_EMAILS_PER_*_PER_DAY` (external people on a public site), the same; and for
 * `PLATFORM_DECISIONS_ENGINE` (what answers a decision without a TypeSafe key), the same; and for
 * `EMAIL_REPLY_TO` (where a reply to the app's email goes), the same.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import TOML from '@iarna/toml'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const FIXTURE = path.join(import.meta.dirname, 'fixtures/config-golden-before.json')
const WEB = path.resolve(import.meta.dirname, '../..')
const REPO = path.resolve(WEB, '../..')

/** A plugin and a domain that declare vars, added after the shipped units. */
const fixtureUnits: SharedPlugin[] = [
  {
    id: 'golden-plugin',
    label: 'Golden plugin',
    config: {
      GOLDEN_PLUGIN_REGION: z.enum(['eu', 'us']),
      GOLDEN_PLUGIN_LIMIT: z.coerce.number().int().positive().default(5),
      GOLDEN_PLUGIN_TOKEN: z.string().min(8).optional(),
    },
  } as SharedPlugin,
  {
    id: 'golden-domain',
    label: 'Golden domain',
    config: { GOLDEN_DOMAIN_MODE: z.enum(['a', 'b']).default('a') },
  } as SharedPlugin,
]

type ConfigModule = typeof import('@/config')
let C: ConfigModule

// The app's shipped units (no added plugin) and the two fixtures, as `config.ts` reads them.
beforeAll(async () => {
  const { shippedUnits } = await import('./added-plugins')
  vi.resetModules()
  vi.doMock('@rocketflare/shared/units', async importOriginal => {
    const actual = await importOriginal<typeof import('@rocketflare/shared/units')>()
    return { ...actual, sharedUnits: [...shippedUnits(actual.sharedUnits), ...fixtureUnits] }
  })
  C = await import('@/config')
})

const MIN = { APP_URL: 'http://localhost:3001' }
const PLUGIN = { GOLDEN_PLUGIN_REGION: 'eu' }
const BASE = { ...MIN, ...PLUGIN }

/** A non-default, valid value for every key (strings, as `[vars]` and secrets arrive). */
const VALID: Record<string, string> = {
  APP_ENV: 'staging',
  APP_URL: 'https://app.example.org',
  APP_NAME: 'Acme',
  ORG_WORD: 'project',
  ORG_WORDS: 'projects',
  APP_SLUG: 'acme-ops',
  APP_TAGLINE: 'Work, together.',
  LOGIN_PANEL_ART: 'type',
  APP_LOGO_URL: '/brand/logo.svg',
  APP_FAVICON_URL: 'https://cdn.example.org/favicon.ico',
  RELEASE_VERSION: 'v1.2.3',
  DEPLOYMENT_ID: '20261201120000',
  LOG_LEVEL: 'debug',
  EMAIL_FROM: 'Acme <hello@example.org>',
  EMAIL_REPLY_TO: 'help@example.org',
  EMAIL_SENDER: 'cloudflare',
  TENANCY_MODE: 'single',
  SIGNUP_MODE: 'open',
  ALLOWED_EMAIL_DOMAINS: '@Acme.com, acme.co.uk',
  PUBLIC_SITE_ANY_EMAIL_HOSTS: 'Partners.acme.com, docs.acme.com',
  TENANT_ADMIN_EMAILS: 'Ada@Acme.com, bob@acme.co.uk',
  TENANT_CREATION: 'admin_only',
  TENANT_SCOPE_MODE: 'enforce',
  DEV_COOKIE_SCOPE: 'host',
  DATABASE_DRIVER: 'postgres',
  LANGFUSE_BASE_URL: 'https://eu.langfuse.example.org',
  LANGFUSE_TRACING_ENVIRONMENT: 'qa',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.org',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
  OBSERVABILITY_PRESET: 'phoenix',
  OBSERVABILITY_CAPTURE_CONTENT: 'true',
  OBSERVABILITY_TRACE_URL: 'https://traces.example.org/{traceId}',
  OBSERVABILITY_SPAN_RETENTION_DAYS: '21',
  EVENTS_RETENTION_DAYS: '3',
  AGENT_TRANSCRIPT_RETENTION_DAYS: '9',
  AGENT_AUDIT_RETENTION_DAYS: '400',
  AGENT_AUDIT_FULL_ARGS: 'yes',
  AGENT_MAX_OUTPUT_TOKENS: '4096',
  AGENT_MAX_TURNS: '12',
  AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '7',
  MAX_OWNED_TENANTS_PER_USER: '3',
  INVITATION_EMAILS_PER_USER_PER_DAY: '20',
  INVITATION_EMAILS_PER_TENANT_PER_DAY: '40',
  EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY: '10',
  EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY: '15',
  REGISTRATION_EMAILS_PER_TENANT_PER_DAY: '30',
  PUBLIC_BODY_MAX_BYTES: '20971520',
  VALIDATION_MESSAGES: 'fields',
  MCP_GRANT_IDLE_DAYS: '5',
  MCP_ENABLED_DEFAULT: 'true',
  MCP_GRANT_MAX_DAYS: '15',
  MCP_CALL_RETENTION_DAYS: '25',
  MCP_CALLS_PER_GRANT_PER_MINUTE: '6',
  MCP_CALLS_PER_USER_PER_MINUTE: '12',
  MCP_CALLS_PER_TENANT_PER_MINUTE: '60',
  INTEGRATIONS_REFRESH_CLAIM_SECONDS: '45',
  INTEGRATIONS_RETENTION_DAYS: '14',
  INTEGRATIONS_MCP_SERVERS_DEFAULT: 'trusted_only',
  INTEGRATIONS_OUTBOUND_MAX_FAILURES: '4',
  AGENT_RUN_MAX_TOKENS: '100000',
  AGENT_RUN_MAX_COST_USD: '1.25',
  AGENT_TENANT_DAILY_COST_USD: '20',
  CHAT_TENANT_DAILY_COST_USD: '10.5',
  CHAT_USER_DAILY_COST_USD: '0.75',
  KNOWLEDGE_TENANT_DAILY_COST_USD: '2',
  RERANK_CANDIDATES: '50',
  RERANK_MIN_SCORE: '0.3',
  CHAT_KNOWLEDGE_TOOLS: 'off',
  AGENT_INTERRUPT_TIMEOUT: '30 minutes',
  CHAT_HISTORY_MAX_CHARS: '48000',
  CHAT_MAX_OUTPUT_TOKENS: '4096',
  CHAT_APPROVAL_TTL_SECONDS: '300',
  AI_IMAGE_MAX_BYTES: '1000000',
  AI_IMAGE_MAX_TOTAL_BYTES: '4000000',
  FEATURES_ENABLED: ' MCP, Example-Sales ,,',
  FEATURES_DISABLED: ' Example-HR ,',
  OIDC_ISSUER: 'https://login.example.org/',
  OIDC_CLIENT_ID: 'client-1',
  OIDC_LABEL: 'Acme SSO',
  OIDC_SCOPES: 'openid email',
  AUTH_OIDC_ONLY: 'false',
  OIDC_TRUST_EMAIL: '1',
  OIDC_MANAGED_TENANCY: 'no',
  OIDC_ORGS_CLAIM: 'organisations',
  OIDC_ROLE_MAP: ' owner:admin , staff:member ',
  OIDC_ADMIT_CLAIM: 'staff',
  OIDC_GLOBAL_ADMIN_CLAIM: 'root',
  OIDC_SESSION_MAX_AGE_DAYS: '30',
  DATABASE_URL: 'postgres://u:p@db.example.org/app',
  PREVIEW_DATABASE_URL: 'postgres://u:p@preview.example.org/app',
  NEON_LOCAL_PROXY: 'http://localhost:4444',
  NO_INDEX: 'true',
  OAUTH_ENCRYPTION_KEY: 'k'.repeat(32),
  IDENTITY_WEBHOOK_SECRET: `whsec_${'A'.repeat(32)}==`,
  RESEND_API_KEY: 're_123',
  R2_ACCOUNT_ID: 'acct',
  FILES_BUCKET_NAME: 'files-bucket',
  R2_ACCESS_KEY_ID: 'akid',
  R2_SECRET_ACCESS_KEY: 'secret',
  BOOTSTRAP_ADMIN_EMAILS: 'Ada@Example.org, bob@example.org',
  GOOGLE_CLIENT_ID: 'g-id',
  GOOGLE_CLIENT_SECRET: 'g-secret',
  MICROSOFT_CLIENT_ID: 'm-id',
  MICROSOFT_CLIENT_SECRET: 'm-secret',
  OIDC_CLIENT_SECRET: 'o-secret',
  ANTHROPIC_API_KEY: 'sk-ant',
  AI_PLATFORM_CHAT_MODEL: ' claude-sonnet-5-5 ',
  EMBEDDINGS_API_KEY: 'emb',
  TYPESAFE_API_KEY: 'ts',
  PLATFORM_DECISIONS_ENGINE: 'chat',
  LANGFUSE_PUBLIC_KEY: 'pk-lf',
  LANGFUSE_SECRET_KEY: 'sk-lf',
  OTEL_EXPORTER_OTLP_HEADERS: 'x-a=1,x-b=2',
  // The fixture units' own.
  GOLDEN_PLUGIN_REGION: 'us',
  GOLDEN_PLUGIN_LIMIT: '9',
  GOLDEN_PLUGIN_TOKEN: 'tok-12345',
  GOLDEN_DOMAIN_MODE: 'b',
}

/**
 * Invalid values: every key gets a non-string (`[vars]` are strings; a number reaches a test env
 * or a script), and a wrong string where the key's schema can refuse one.
 */
const INVALID_STRINGS: Record<string, string[]> = {
  APP_ENV: ['prod'],
  APP_URL: ['not a url'],
  APP_SLUG: ['My App', 'my_app', 'my-app-'],
  APP_TAGLINE: ['x'.repeat(500)],
  LOGIN_PANEL_ART: ['drawing'],
  APP_LOGO_URL: ['logo.svg', 'http://insecure.example.org/a.svg'],
  APP_FAVICON_URL: ['ftp://x/y.ico'],
  LOG_LEVEL: ['verbose'],
  EMAIL_REPLY_TO: ['Help <help@example.org>'],
  EMAIL_SENDER: ['sendgrid'],
  TENANCY_MODE: ['many'],
  SIGNUP_MODE: ['anyone'],
  ALLOWED_EMAIL_DOMAINS: ['acme', 'a@acme.com'],
  PUBLIC_SITE_ANY_EMAIL_HOSTS: ['https://partners.acme.com'],
  TENANT_ADMIN_EMAILS: ['not-an-email', 'a@b.org,nope'],
  TENANT_CREATION: ['nobody'],
  TENANT_SCOPE_MODE: ['pin'],
  DEV_COOKIE_SCOPE: ['domain'],
  DATABASE_DRIVER: ['mysql'],
  LANGFUSE_BASE_URL: ['nope'],
  OTEL_EXPORTER_OTLP_ENDPOINT: ['otel'],
  OTEL_EXPORTER_OTLP_PROTOCOL: ['grpc'],
  OBSERVABILITY_PRESET: ['datadog'],
  OBSERVABILITY_SPAN_RETENTION_DAYS: ['0', '-1', '1.5', 'ten'],
  EVENTS_RETENTION_DAYS: ['0'],
  AGENT_TRANSCRIPT_RETENTION_DAYS: ['0'],
  AGENT_AUDIT_RETENTION_DAYS: ['x'],
  AGENT_MAX_OUTPUT_TOKENS: ['0'],
  AGENT_MAX_TURNS: ['2.5'],
  AGENT_MAX_ACTIVE_RUNS_PER_TENANT: ['-5'],
  MAX_OWNED_TENANTS_PER_USER: ['0'],
  INVITATION_EMAILS_PER_USER_PER_DAY: ['0'],
  INVITATION_EMAILS_PER_TENANT_PER_DAY: ['0'],
  EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY: ['0'],
  EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY: ['0'],
  REGISTRATION_EMAILS_PER_TENANT_PER_DAY: ['0'],
  PUBLIC_BODY_MAX_BYTES: ['0'],
  VALIDATION_MESSAGES: ['words'],
  MCP_GRANT_IDLE_DAYS: ['0'],
  MCP_GRANT_MAX_DAYS: ['0'],
  MCP_CALL_RETENTION_DAYS: ['0'],
  MCP_CALLS_PER_GRANT_PER_MINUTE: ['0'],
  MCP_CALLS_PER_USER_PER_MINUTE: ['0'],
  MCP_CALLS_PER_TENANT_PER_MINUTE: ['0'],
  INTEGRATIONS_REFRESH_CLAIM_SECONDS: ['0'],
  INTEGRATIONS_RETENTION_DAYS: ['0'],
  INTEGRATIONS_MCP_SERVERS_DEFAULT: ['open'],
  INTEGRATIONS_OUTBOUND_MAX_FAILURES: ['0'],
  AGENT_RUN_MAX_TOKENS: ['0', '1.5'],
  AGENT_RUN_MAX_COST_USD: ['0', 'free'],
  AGENT_TENANT_DAILY_COST_USD: ['-1'],
  CHAT_TENANT_DAILY_COST_USD: ['0'],
  CHAT_USER_DAILY_COST_USD: ['0'],
  CHAT_MAX_OUTPUT_TOKENS: ['0', '1.5'],
  CHAT_APPROVAL_TTL_SECONDS: ['0', '1.5'],
  KNOWLEDGE_TENANT_DAILY_COST_USD: ['0'],
  RERANK_CANDIDATES: ['4', '101', '7.5'],
  RERANK_MIN_SCORE: ['1.5', '-0.1'],
  PLATFORM_DECISIONS_ENGINE: ['jev'],
  AI_PLATFORM_CHAT_MODEL: ['claude-sonet-5-5', 'gpt-5'],
  OIDC_ISSUER: ['issuer'],
  OIDC_ROLE_MAP: ['owner:root', 'owner', 'a:admin:x', 'a:admin,b:boss'],
  OIDC_SESSION_MAX_AGE_DAYS: ['31', '0'],
  NEON_LOCAL_PROXY: ['proxy'],
  OAUTH_ENCRYPTION_KEY: ['short'],
  IDENTITY_WEBHOOK_SECRET: ['secret', `whsec_${'A'.repeat(10)}`],
  BOOTSTRAP_ADMIN_EMAILS: ['not-an-email', 'a@b.org,nope'],
  GOLDEN_PLUGIN_REGION: ['asia'],
  GOLDEN_PLUGIN_LIMIT: ['0', 'many'],
  GOLDEN_PLUGIN_TOKEN: ['short'],
  GOLDEN_DOMAIN_MODE: ['c'],
}

const UNDEFINED = { $undefined: true }

/** The output with its keys sorted, an `undefined` value kept apart from an absent key. */
function normal(value: unknown): unknown {
  if (value === undefined) return UNDEFINED
  if (Array.isArray(value)) return value.map(normal)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(k => [k, normal((value as Record<string, unknown>)[k])])
    )
  }
  return value
}

interface Issue {
  path: (string | number)[]
  code: string
  message: string
}

type Outcome =
  | { ok: unknown }
  | { error: { name: string; message: string; issues: Issue[] } }
  | { thrown: string }

function outcome(env: unknown): Outcome {
  try {
    return { ok: normal(C.loadConfig(env)) }
  } catch (e) {
    if (e instanceof C.ConfigError) {
      return {
        error: {
          name: e.name,
          message: e.message,
          issues: e.issues.map(i => ({
            path: i.path.map(p => (typeof p === 'symbol' ? String(p) : p)),
            code: i.code,
            message: i.message,
          })),
        },
      }
    }
    return { thrown: String(e) }
  }
}

/** Only what differs from `ref`: a key added, changed or removed. */
function diff(out: Outcome, ref: Record<string, unknown>): Outcome {
  if (!('ok' in out)) return out
  const got = out.ok as Record<string, unknown>
  const d: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(got), ...Object.keys(ref)])) {
    if (!(k in got)) d[k] = { $absent: true }
    else if (JSON.stringify(got[k]) !== JSON.stringify(ref[k])) d[k] = got[k]
  }
  return { ok: d }
}

function tomlVars(file: string): Record<string, string> {
  const parsed = TOML.parse(readFileSync(path.join(WEB, file), 'utf8')) as {
    vars?: Record<string, string>
  }
  return { ...(parsed.vars ?? {}) }
}

/** Every helper `config.ts` exports, over one config. */
function derived(env: Record<string, unknown>) {
  const cfg = C.loadConfig(env)
  return {
    isProduction: C.isProduction(cfg),
    isDevelopment: C.isDevelopment(cfg),
    hasEmail: C.hasEmail(cfg),
    hasOidc: C.hasOidc(cfg),
    isIdpManaged: C.isIdpManaged(cfg),
    isOidcOnly: C.isOidcOnly(cfg),
    configuredOAuthProviders: C.configuredOAuthProviders(cfg),
    r2SigningCredentials: C.r2SigningCredentials(cfg),
    oauthRedirectUri: (['google', 'microsoft', 'oidc'] as const).map(p =>
      C.oauthRedirectUri(cfg, p)
    ),
  }
}

/** Every subset of `keys`, as an env fragment with each key at its VALID value. */
function subsets(keys: string[]): Record<string, string>[] {
  return Array.from({ length: 2 ** keys.length }, (_, mask) =>
    Object.fromEntries(keys.filter((_, i) => mask & (2 ** i)).map(k => [k, VALID[k] as string]))
  )
}

function record(): Record<string, unknown> {
  const minimal = (outcome(BASE) as { ok: Record<string, unknown> }).ok
  const allKeys = Object.keys(
    (outcome({ ...VALID, DATABASE_DRIVER: 'neon' }) as { ok: Record<string, unknown> }).ok
  ).sort()
  const g: Record<string, unknown> = {}
  g.keys = allKeys
  g.minimal = minimal
  g.none = { undefined: outcome(undefined), null: outcome(null), empty: outcome({}) }
  g.notAnObject = { string: outcome('APP_URL=x'), number: outcome(42) }
  g.minimumWithoutPluginVar = outcome(MIN)
  g.everyKeyValid = outcome({ ...VALID })
  g.tomls = Object.fromEntries(
    ['wrangler.toml', 'wrangler.staging.toml'].flatMap(f => {
      const vars = tomlVars(f)
      return [
        [f, outcome({ ...vars, ...PLUGIN })],
        [`${f} + DATABASE_URL`, outcome({ ...vars, ...PLUGIN, DATABASE_URL: VALID.DATABASE_URL })],
        [
          `${f} + PREVIEW_DATABASE_URL`,
          outcome({ ...vars, ...PLUGIN, PREVIEW_DATABASE_URL: VALID.PREVIEW_DATABASE_URL }),
        ],
      ]
    })
  )
  g.envTest = outcome({
    ...Object.fromEntries(
      readFileSync(path.join(WEB, '.env.test'), 'utf8')
        .split('\n')
        .filter(l => /^[A-Z][A-Z0-9_]*=/.test(l))
        .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
    ),
    ...PLUGIN,
  })
  g.oneKey = Object.fromEntries(
    allKeys.map(k => [k, diff(outcome({ ...BASE, [k]: VALID[k] }), minimal)])
  )
  g.blank = Object.fromEntries(
    allKeys.flatMap(k => [
      [`${k}=''`, diff(outcome({ ...BASE, [k]: '' }), minimal)],
      [`${k}='  '`, diff(outcome({ ...BASE, [k]: '  ' }), minimal)],
    ])
  )
  g.invalid = Object.fromEntries(
    allKeys.flatMap(k => [
      [`${k}=<number 0>`, outcome({ ...BASE, [k]: 0 })],
      [`${k}=<object>`, outcome({ ...BASE, [k]: { a: 1 } })],
      ...(INVALID_STRINGS[k] ?? []).map(v => [
        `${k}=${JSON.stringify(v)}`,
        outcome({ ...BASE, [k]: v }),
      ]),
    ])
  )
  g.appEnv = Object.fromEntries(
    ['development', 'staging', 'production', 'test', 'Production', ''].map(v => [
      v,
      diff(outcome({ ...BASE, APP_ENV: v }), minimal),
    ])
  )
  // The four refinements, alone and together, and with an invalid key beside them.
  const refine: Record<string, unknown> = {}
  const oidcKeys = ['OIDC_ISSUER', 'OIDC_CLIENT_ID']
  for (const flags of subsets(['AUTH_OIDC_ONLY', 'OIDC_MANAGED_TENANCY'])) {
    const on = Object.fromEntries(Object.keys(flags).map(k => [k, 'true']))
    for (const oidc of subsets(oidcKeys)) {
      for (const tenancy of ['multi', 'single']) {
        const env = { ...BASE, ...on, ...oidc, TENANCY_MODE: tenancy }
        refine[JSON.stringify({ on: Object.keys(on), oidc: Object.keys(oidc), tenancy })] = diff(
          outcome(env),
          minimal
        )
      }
    }
  }
  for (const db of subsets(['DATABASE_URL', 'PREVIEW_DATABASE_URL'])) {
    for (const driver of ['neon', 'postgres', '', undefined]) {
      const env = { ...BASE, ...db, ...(driver !== undefined && { DATABASE_DRIVER: driver }) }
      refine[JSON.stringify({ db: Object.keys(db), driver: driver ?? null })] = diff(
        outcome(env),
        minimal
      )
    }
  }
  refine['all four at once'] = outcome({
    ...BASE,
    AUTH_OIDC_ONLY: 'true',
    OIDC_MANAGED_TENANCY: 'true',
    TENANCY_MODE: 'single',
    DATABASE_DRIVER: 'neon',
  })
  refine['a refinement and an invalid core key'] = outcome({
    ...BASE,
    AUTH_OIDC_ONLY: 'true',
    LOG_LEVEL: 'loud',
  })
  refine['a refinement and an invalid plugin key'] = outcome({
    ...MIN,
    AUTH_OIDC_ONLY: 'true',
    GOLDEN_PLUGIN_REGION: 'asia',
  })
  refine['a refinement and a missing APP_URL'] = outcome({ ...PLUGIN, DATABASE_DRIVER: 'neon' })
  g.refinements = refine
  // Credentials present and absent, and what the helpers derive from them.
  const cred: Record<string, unknown> = {}
  const credKeys = [
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],
    ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'],
    ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'],
    ['RESEND_API_KEY'],
    ['AUTH_OIDC_ONLY', 'OIDC_MANAGED_TENANCY', 'OIDC_ISSUER', 'OIDC_CLIENT_ID'],
  ]
  for (const group of credKeys) {
    for (const s of subsets(group)) {
      const env = {
        ...BASE,
        ...Object.fromEntries(
          Object.entries(s).map(([k, v]) => [
            k,
            k === 'AUTH_OIDC_ONLY' || k === 'OIDC_MANAGED_TENANCY' ? 'true' : v,
          ])
        ),
      }
      const key = `${group.join('+')} :: ${Object.keys(s).join('+') || 'none'}`
      const out = outcome(env)
      cred[key] = 'ok' in out ? derived(env) : out
    }
  }
  for (const appEnv of ['development', 'staging', 'production']) {
    cred[`APP_ENV=${appEnv}`] = derived({ ...BASE, APP_ENV: appEnv })
  }
  cred['APP_URL with a path'] = derived({ ...BASE, APP_URL: 'https://example.org/base/' })
  g.derived = cred
  g.unknown = {
    'an unknown var': diff(outcome({ ...BASE, SOMETHING_ELSE: 'x', lower_case: 1 }), minimal),
    'an unknown var beside an invalid one': outcome({ ...BASE, SOMETHING_ELSE: 'x', APP_ENV: 'x' }),
    'a binding-shaped value': diff(outcome({ ...BASE, FILES: { get() {} }, AI: {} }), minimal),
  }
  g.units = {
    'plugin var missing': outcome(MIN),
    'plugin vars set': diff(
      outcome({
        ...BASE,
        ...pick('GOLDEN_PLUGIN_LIMIT', 'GOLDEN_PLUGIN_TOKEN', 'GOLDEN_DOMAIN_MODE'),
      }),
      minimal
    ),
    'plugin and core invalid together': outcome({
      ...MIN,
      GOLDEN_PLUGIN_REGION: 'x',
      APP_ENV: 'x',
    }),
  }
  // Several invalid keys in one package's slice: the issues in schema order.
  g.severalInvalid = {
    core: outcome({ ...BASE, APP_ENV: 'x', LOG_LEVEL: 'x', SIGNUP_MODE: 'x', OIDC_ISSUER: 'x' }),
    ai: outcome({
      ...BASE,
      AGENT_MAX_TURNS: '0',
      RERANK_CANDIDATES: '1',
      CHAT_USER_DAILY_COST_USD: '0',
    }),
    mcp: outcome({ ...BASE, MCP_GRANT_IDLE_DAYS: '0', MCP_CALLS_PER_TENANT_PER_MINUTE: '0' }),
  }
  g.crossSliceOrder = crossSlice()
  return g
}

function pick(...keys: string[]) {
  return Object.fromEntries(keys.map(k => [k, VALID[k]]))
}

/** Invalid keys from several packages at once: the same issues; their order is compared sorted. */
function crossSlice() {
  const out = outcome({
    ...MIN,
    AGENT_MAX_TURNS: '0',
    MCP_GRANT_IDLE_DAYS: '0',
    AGENT_AUDIT_RETENTION_DAYS: '0',
    OIDC_ISSUER: 'x',
    APP_ENV: 'x',
    GOLDEN_PLUGIN_REGION: 'x',
  })
  if (!('error' in out)) return out
  const issues = [...out.error.issues].sort((a, b) =>
    JSON.stringify(a.path).localeCompare(JSON.stringify(b.path))
  )
  const lines = out.error.message.split('\n')
  return { issues, header: lines[0], lines: lines.slice(1).sort() }
}

describe('loadConfig golden', () => {
  it('matches the single-schema config.ts over the whole matrix', () => {
    const got = JSON.parse(JSON.stringify(record()))
    if (process.env.RECORD_CONFIG_GOLDEN === '1') {
      writeFileSync(FIXTURE, `${JSON.stringify(got, null, 2)}\n`)
      return
    }
    const before = JSON.parse(readFileSync(FIXTURE, 'utf8'))
    for (const section of Object.keys(before)) {
      expect.soft(got[section], section).toEqual(before[section])
    }
    expect(Object.keys(got).sort()).toEqual(Object.keys(before).sort())
  })

  it('has a valid value for every key, and every key the root KIT.md and DEPLOY.md name', () => {
    const before = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { keys: string[] }
    expect(Object.keys(VALID).sort()).toEqual(before.keys)
    const keysIn = (text: string) =>
      [...text.matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)].map(m => m[1] as string)
    // The root KIT.md's `## Config` section: the vars an agent must know.
    const model = readFileSync(path.join(REPO, 'KIT.md'), 'utf8').split('\n## Config\n')[1]
    const inKit = keysIn(model?.split('\n## ')[0] ?? '')
    expect(inKit.length).toBeGreaterThan(2)
    // DEPLOY.md's `[vars]` row: the full list a deployer reads.
    const row = readFileSync(path.join(REPO, 'docs/DEPLOY.md'), 'utf8')
      .split('\n')
      .find(l => l.startsWith('| Non-secret config |'))
    const inDeploy = keysIn(row ?? '')
    expect(inDeploy.length).toBeGreaterThan(30)
    for (const key of [...inKit, ...inDeploy]) expect(before.keys, key).toContain(key)
  })

  it('memoises per env object and never caches a failure', () => {
    const env = { ...BASE }
    expect(C.loadConfig(env)).toBe(C.loadConfig(env))
    expect(C.loadConfig({ ...BASE })).not.toBe(C.loadConfig(env))
    const bad: Record<string, string> = { ...BASE, APP_ENV: 'x' }
    expect(() => C.loadConfig(bad)).toThrow(C.ConfigError)
    expect(() => C.loadConfig(bad)).toThrow(C.ConfigError)
    bad.APP_ENV = 'production'
    expect(C.loadConfig(bad).APP_ENV).toBe('production')
  })
})
