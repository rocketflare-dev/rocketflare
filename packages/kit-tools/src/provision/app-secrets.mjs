/**
 * The Worker secrets the APP declares: its own and its domains', in `.rocketflare.json` `secrets`.
 *
 * A plugin declares its secrets in its `plugin.json` (`vars` with `secret: true`,
 * `./plugin-resources.ts`). An app and its domains have no plugin manifest, so theirs are one list
 * in the file every tool already reads, as JSON because the readers are plain Node (`provision
 * secrets`, `pnpm preflight`, `pnpm bootstrap`) and import no app TypeScript:
 *
 *   "secrets": [
 *     { "name": "PAYMENTS_API_KEY", "description": "the payment provider's key", "required": true,
 *       "unit": "billing" }
 *   ]
 *
 * `name` is the Worker secret's name (`env.PAYMENTS_API_KEY`); `description` says what it is for
 * and what breaks without it (it is printed beside the name, never the value); `required` (default
 * false) makes `provision secrets <env>` refuse to finish while the Worker lacks it and preflight
 * warn while `.dev.vars` does; `unit` names the domain that reads it, when one does (the app's
 * `config.test` checks it names a domain). The key is the app's: `kit:upgrade` never replaces it.
 *
 * A secret is never a `[vars]` key in a toml, never written by a tool to any file but the
 * git-ignored `.dev.vars` and `.provision.env` (as a blank line to fill in), and never printed.
 * Pure except `readAppSecrets`.
 */
import fs from 'node:fs'
import path from 'node:path'

/** The `.rocketflare.json` key. */
export const APP_SECRETS_KEY = 'secrets'

/** A Worker secret's name: upper-case letters, digits and `_`, starting with a letter. */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/

const UNIT_RE = /^[a-z][a-z0-9-]*$/

/**
 * `{ secrets, problems }` from the raw `secrets` value. `secrets` holds every valid entry,
 * `{ name, description, required, unit }` (`unit` null when absent); `problems` one sentence per
 * entry that is not, so a reader can refuse with all of them at once. Absent is `[]`.
 */
export function validateAppSecrets(raw) {
  const secrets = []
  const problems = []
  if (raw === undefined || raw === null) return { secrets, problems }
  if (!Array.isArray(raw)) {
    problems.push('`secrets` must be an array of { name, description, required?, unit? }')
    return { secrets, problems }
  }
  const seen = new Set()
  raw.forEach((entry, i) => {
    const at = `secrets[${i}]`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`${at} must be an object { name, description, required?, unit? }`)
      return
    }
    const { name, description, required, unit } = entry
    const known = new Set(['name', 'description', 'required', 'unit'])
    const extra = Object.keys(entry).filter(k => !known.has(k) && !k.startsWith('$'))
    if (typeof name !== 'string' || !SECRET_NAME_RE.test(name)) {
      problems.push(`${at}: name must match ${SECRET_NAME_RE.source} (got ${JSON.stringify(name)})`)
      return
    }
    const bad = []
    if (typeof description !== 'string' || description.trim() === '')
      bad.push('description must be a non-empty string')
    if (required !== undefined && typeof required !== 'boolean')
      bad.push('required must be a boolean')
    if (unit !== undefined && (typeof unit !== 'string' || !UNIT_RE.test(unit)))
      bad.push('unit must be a unit id (lower-case letters, digits and -)')
    if (extra.length) bad.push(`unknown key(s) ${extra.join(', ')}`)
    if (seen.has(name)) bad.push('declared twice')
    if (bad.length) {
      problems.push(`${at} ${name}: ${bad.join('; ')}`)
      return
    }
    seen.add(name)
    secrets.push({
      name,
      description: description.trim(),
      required: required === true,
      unit: unit ?? null,
    })
  })
  return { secrets, problems }
}

/**
 * The names no app, domain or plugin may declare as a secret of its own. `provision secrets` reads
 * a declared secret's value by its NAME and puts it on the Worker, so a declaration that named the
 * operator's provisioning token (`CLOUDFLARE_API_TOKEN`) would copy that credential onto the
 * Worker; one naming a kit key would shadow or replace the kit's value (`RESEND_API_KEY` on the
 * Worker is the per-environment sending key, not the account key provisioning holds).
 *
 * `PROVISIONING_TOKENS` mirrors the tokens `provision` reads (`TOKEN_HELP` in `../config.ts`, and
 * `NEON_ORG_ID`); `KIT_WORKER_SECRETS` the secrets it sets itself
 * (`OPTIONAL_WORKER_SECRETS`, the generated and derived ones, the identity webhook's);
 * `KIT_CONFIG_KEYS` every key a kit package's config slice reads. `app-secrets.test.ts` holds each
 * list to its source.
 */
export const PROVISIONING_TOKENS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'NEON_API_KEY',
  'NEON_ORG_ID',
  'PROVISION_DATABASE_URL_STAGING',
  'PROVISION_DATABASE_URL_PRODUCTION',
  'RESEND_API_KEY',
  'PROVISION_ENV_FILE',
]

export const KIT_WORKER_SECRETS = [
  'BOOTSTRAP_ADMIN_EMAILS',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'MICROSOFT_CLIENT_ID',
  'MICROSOFT_CLIENT_SECRET',
  'OIDC_CLIENT_SECRET',
  'ANTHROPIC_API_KEY',
  'EMBEDDINGS_API_KEY',
  'TYPESAFE_API_KEY',
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'OTEL_EXPORTER_OTLP_HEADERS',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'OAUTH_ENCRYPTION_KEY',
  'OAUTH_ENCRYPTION_KEY_PREVIOUS',
  'INTERNAL_DISPATCH_SECRET',
  'DATABASE_URL',
  'IDENTITY_WEBHOOK_SECRET',
]

export const KIT_CONFIG_KEYS = [
  'AGENT_AUDIT_FULL_ARGS',
  'AGENT_AUDIT_RETENTION_DAYS',
  'AGENT_INTERRUPT_TIMEOUT',
  'AGENT_MAX_ACTIVE_RUNS_PER_TENANT',
  'AGENT_MAX_OUTPUT_TOKENS',
  'AGENT_MAX_TURNS',
  'AGENT_RUN_MAX_COST_USD',
  'AGENT_RUN_MAX_TOKENS',
  'AGENT_TENANT_DAILY_COST_USD',
  'AGENT_TRANSCRIPT_RETENTION_DAYS',
  'AI_IMAGE_MAX_BYTES',
  'AI_IMAGE_MAX_TOTAL_BYTES',
  'AI_PLATFORM_CHAT_MODEL',
  'ALLOWED_EMAIL_DOMAINS',
  'ANTHROPIC_API_KEY',
  'APP_ENV',
  'APP_FAVICON_URL',
  'APP_LOGO_URL',
  'APP_NAME',
  'APP_SLUG',
  'APP_TAGLINE',
  'APP_URL',
  'AUTH_OIDC_ONLY',
  'BOOTSTRAP_ADMIN_EMAILS',
  'CHAT_APPROVAL_TTL_SECONDS',
  'CHAT_HISTORY_MAX_CHARS',
  'CHAT_KNOWLEDGE_TOOLS',
  'CHAT_MAX_OUTPUT_TOKENS',
  'CHAT_TENANT_DAILY_COST_USD',
  'CHAT_USER_DAILY_COST_USD',
  'DATABASE_DRIVER',
  'DATABASE_URL',
  'DATA_JURISDICTION',
  'DEPLOYMENT_ID',
  'DEV_COOKIE_SCOPE',
  'EMAIL_FROM',
  'EMAIL_REPLY_TO',
  'EMAIL_SENDER',
  'EMBEDDINGS_API_KEY',
  'EVENTS_RETENTION_DAYS',
  'EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY',
  'EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY',
  'FEATURES_DISABLED',
  'FEATURES_ENABLED',
  'FILES_BUCKET_NAME',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'IDENTITY_WEBHOOK_SECRET',
  'INTERNAL_DISPATCH_SECRET',
  'INVITATION_EMAILS_PER_TENANT_PER_DAY',
  'INVITATION_EMAILS_PER_USER_PER_DAY',
  'KNOWLEDGE_TENANT_DAILY_COST_USD',
  'LANGFUSE_BASE_URL',
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'LANGFUSE_TRACING_ENVIRONMENT',
  'LOGIN_PANEL_ART',
  'LOG_LEVEL',
  'MAX_OWNED_TENANTS_PER_USER',
  'MCP_CALLS_PER_GRANT_PER_MINUTE',
  'MCP_CALLS_PER_TENANT_PER_MINUTE',
  'MCP_CALLS_PER_USER_PER_MINUTE',
  'MCP_CALL_RETENTION_DAYS',
  'MCP_ENABLED_DEFAULT',
  'MCP_GRANT_IDLE_DAYS',
  'MCP_GRANT_MAX_DAYS',
  'MICROSOFT_CLIENT_ID',
  'MICROSOFT_CLIENT_SECRET',
  'NEON_LOCAL_PROXY',
  'NO_INDEX',
  'OAUTH_ENCRYPTION_KEY',
  'OAUTH_ENCRYPTION_KEY_PREVIOUS',
  'OBSERVABILITY_CAPTURE_CONTENT',
  'OBSERVABILITY_PRESET',
  'OBSERVABILITY_SPAN_RETENTION_DAYS',
  'OBSERVABILITY_TRACE_URL',
  'OIDC_ADMIT_CLAIM',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_GLOBAL_ADMIN_CLAIM',
  'OIDC_ISSUER',
  'OIDC_LABEL',
  'OIDC_MANAGED_TENANCY',
  'OIDC_ORGS_CLAIM',
  'OIDC_ROLE_MAP',
  'OIDC_SCOPES',
  'OIDC_SESSION_MAX_AGE_DAYS',
  'OIDC_TRUST_EMAIL',
  'ORG_WORD',
  'ORG_WORDS',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_HEADERS',
  'OTEL_EXPORTER_OTLP_PROTOCOL',
  'PREVIEW_DATABASE_URL',
  'PLATFORM_DECISIONS_ENGINE',
  'PUBLIC_BODY_MAX_BYTES',
  'PUBLIC_SITE_ANY_EMAIL_HOSTS',
  'R2_ACCESS_KEY_ID',
  'R2_ACCOUNT_ID',
  'R2_SECRET_ACCESS_KEY',
  'REGISTRATION_EMAILS_PER_TENANT_PER_DAY',
  'RELEASE_VERSION',
  'RERANK_CANDIDATES',
  'RERANK_MIN_SCORE',
  'RESEND_API_KEY',
  'SIGNUP_MODE',
  'TENANCY_MODE',
  'TENANT_ADMIN_EMAILS',
  'TENANT_CREATION',
  'TENANT_SCOPE_MODE',
  'TYPESAFE_API_KEY',
  'VALIDATION_MESSAGES',
]

/**
 * Credentials a developer's shell or a CI runner commonly holds. Refused as a declared secret's
 * name unless the app names it in `.rocketflare.json` `allowedSecretNames`: a plugin asking for
 * `GITHUB_TOKEN` is far more often a mistake (or worse) than a need.
 */
export const WELL_KNOWN_CREDENTIAL_NAMES = [
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITLAB_TOKEN',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'AZURE_CLIENT_SECRET',
  'ARM_CLIENT_SECRET',
  'DIGITALOCEAN_TOKEN',
  'HEROKU_API_KEY',
  'VERCEL_TOKEN',
  'NETLIFY_AUTH_TOKEN',
  'DOCKER_PASSWORD',
  'SSH_AUTH_SOCK',
]

/** Prefixes of the same: a cloud provider's or a provisioner's whole family of names. */
export const WELL_KNOWN_CREDENTIAL_PREFIXES = ['AWS_', 'CLOUDFLARE_', 'CF_API_', 'NEON_', 'GCP_']

/** The `.rocketflare.json` key naming the well-known credential names the app allows, one by one. */
export const ALLOWED_SECRET_NAMES_KEY = 'allowedSecretNames'

const KIT_RESERVED = new Map([
  ...KIT_CONFIG_KEYS.map(k => [k, 'a kit config key']),
  ...KIT_WORKER_SECRETS.map(k => [k, 'a secret the kit sets']),
  ...PROVISIONING_TOKENS.map(k => [k, "a provisioning token (the operator's credential)"]),
])

/**
 * Why `name` cannot be a secret an app, a domain or a plugin declares, or null. A kit name is
 * refused always; a well-known credential name unless `allowed` (the app's `allowedSecretNames`)
 * lists it. `by` names the declarer in the sentence.
 */
export function reservedSecretNameProblem(name, { allowed = [], by = 'a declared secret' } = {}) {
  const kit = KIT_RESERVED.get(name)
  if (kit)
    return `${by} names ${name}, ${kit}: provisioning would put the kit's value (or the operator's) on the Worker under it — choose a name of your own (prefix it with your id)`
  const wellKnown =
    WELL_KNOWN_CREDENTIAL_NAMES.includes(name) ||
    WELL_KNOWN_CREDENTIAL_PREFIXES.some(prefix => name.startsWith(prefix))
  if (wellKnown && !allowed.includes(name))
    return `${by} names ${name}, a well-known credential name a shell or CI runner holds: rename it, or, if the Worker really needs that credential, add "${name}" to .rocketflare.json ${ALLOWED_SECRET_NAMES_KEY}`
  return null
}

/**
 * The app's `allowedSecretNames` from `<repoRoot>/.rocketflare.json`: `[]` when absent; an entry
 * that is not a secret name is dropped (it could never match one).
 */
export function readAllowedSecretNames(repoRoot) {
  const file = path.join(repoRoot, '.rocketflare.json')
  if (!fs.existsSync(file)) return []
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))?.[ALLOWED_SECRET_NAMES_KEY]
  return Array.isArray(raw) ? raw.filter(n => typeof n === 'string' && SECRET_NAME_RE.test(n)) : []
}

/**
 * Every reason the declared secrets cannot stand together, as sentences: a plugin's or the app's
 * name that is reserved (`reservedSecretNameProblem`), a plugin's name another plugin declared
 * first, the app's issues (`appSecretIssues`: one already declared, one a `[vars]` key), and,
 * when `domainIds` is given (the ids `apps/web/src/app.ts` lists), a `unit` that names none.
 * `pluginSecrets` is `{ plugin, key }[]`. What `provision secrets` refuses before it puts any.
 */
export function declaredSecretProblems({
  pluginSecrets = [],
  appSecrets = [],
  tomlVarKeys = [],
  allowed = [],
  domainIds = null,
} = {}) {
  const problems = []
  const taken = {}
  for (const { plugin, key } of pluginSecrets) {
    const reserved = reservedSecretNameProblem(key, { allowed, by: `the ${plugin} plugin` })
    if (reserved) problems.push(reserved)
    else if (taken[key])
      problems.push(`the ${plugin} plugin declares ${key}, which ${taken[key]} already declares`)
    else taken[key] = `the ${plugin} plugin`
  }
  for (const s of appSecrets) {
    const reserved = reservedSecretNameProblem(s.name, { allowed, by: appSecretOwner(s) })
    if (reserved) problems.push(reserved)
  }
  problems.push(...appSecretIssues(appSecrets, { taken, tomlVarKeys }))
  if (domainIds)
    for (const s of appSecrets)
      if (s.unit && !domainIds.includes(s.unit))
        problems.push(
          `${s.name} names the unit '${s.unit}', which is not one of the app's domains (apps/web/src/app.ts)`
        )
  return problems
}

/** Thrown by `readAppSecrets` when the declaration does not parse; `problems` lists each. */
export class AppSecretsError extends Error {
  constructor(problems) {
    super(`.rocketflare.json secrets: ${problems.join('; ')}`)
    this.name = 'AppSecretsError'
    this.problems = problems
  }
}

/**
 * The app's declared secrets, read from `<repoRoot>/.rocketflare.json`. `[]` when the file or the
 * key is absent; throws `AppSecretsError` when an entry is malformed (a tool must not guess).
 */
export function readAppSecrets(repoRoot) {
  const file = path.join(repoRoot, '.rocketflare.json')
  if (!fs.existsSync(file)) return []
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  const { secrets, problems } = validateAppSecrets(manifest?.[APP_SECRETS_KEY])
  if (problems.length) throw new AppSecretsError(problems)
  return secrets
}

/**
 * Why each declared secret cannot stand, as sentences: a name the kit or an installed plugin
 * already declares (`taken`: name → who), or a `[vars]` key of either toml (a secret is never one).
 */
export function appSecretIssues(secrets, { taken = {}, tomlVarKeys = [] } = {}) {
  const issues = []
  const vars = new Set(tomlVarKeys)
  for (const s of secrets) {
    if (taken[s.name])
      issues.push(
        `${s.name} is already declared by ${taken[s.name]}: drop it from .rocketflare.json secrets`
      )
    if (vars.has(s.name))
      issues.push(
        `${s.name} is a [vars] key in apps/web/wrangler*.toml: a secret is never a toml var — remove it from [vars] in both tomls and set it with \`pnpm provision secrets <env>\``
      )
  }
  return issues
}

/** Who declared a secret, for a line beside its name: `the app` or `the domain 'billing'`. */
export const appSecretOwner = s => (s.unit ? `the domain '${s.unit}'` : 'the app')

/**
 * `.dev.vars` against the declaration: `{ unset, notes }`. `unset` lists the declared names with
 * no value in `values` (the parsed `.dev.vars`); `notes` one `warning:` line per unset one,
 * naming it, its owner and what it is for, and never a value.
 */
export function devVarsSecretNotes(secrets, values) {
  const unset = secrets.filter(s => !(values[s.name] ?? '').trim())
  const notes = unset.map(
    s =>
      `warning: ${s.name} (${appSecretOwner(s)}${s.required ? ', required' : ''}) is unset in apps/web/.dev.vars — ${s.description}`
  )
  return { unset: unset.map(s => s.name), notes }
}

/**
 * `text` (a dotenv file) with a blank `NAME=` line, under a comment saying who declares it, for
 * every declared secret it does not assign at all: `{ text, added }`. Nothing already in the file
 * changes, so a re-run is a no-op. No value is ever written.
 */
export function withDeclaredSecretLines(text, secrets, { assigned }) {
  const absent = secrets.filter(s => !assigned.includes(s.name))
  if (absent.length === 0) return { text, added: [] }
  const lines = absent.map(
    s => `# ${appSecretOwner(s)}: ${s.description} (.rocketflare.json secrets)\n${s.name}=`
  )
  const head = (text ?? '').replace(/\n*$/, '\n')
  return {
    text: `${head === '\n' ? '' : head}${lines.join('\n')}\n`,
    added: absent.map(s => s.name),
  }
}
