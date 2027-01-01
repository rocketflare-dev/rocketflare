/**
 * kit-core's config slice: the keys no app runs without (branding, the environment, tenancy and
 * sign-up, auth and SSO, the database driver, email, uploads, observability, retention and the
 * per-person limits), the checks across them, and the helpers that read them. The app composes it
 * first in its `src/config.ts`, with its own defaults for the names it shows (`coreConfig(...)`).
 *
 * The AI, agents and MCP keys are those packages' own slices (`services/{ai,agents,mcp}/config.ts`).
 */
import {
  brandAssetUrlSchema,
  loginPanelArtSchema,
  type OrgWords,
  orgWords,
  taglineSchema,
} from '@rocketflare/kit-contracts/branding'
import { type IdpAppRole, idpAppRoleSchema } from '@rocketflare/kit-contracts/identity/internal/idp'
import type { RoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { z } from 'zod'
import { configSlice, type SliceConfig } from './config/build'
import {
  blankAsUnset,
  csvDomains,
  csvKeys,
  csvList,
  optionalBoolean,
  optionalEnum,
  optionalPositiveInt,
  optionalSecret,
  optionalString,
} from './config/internal/vars'
import { isBareAddress } from './email/internal/email-address'
import { MAX_PUBLIC_MOUNT_BODY_BYTES } from './http/middleware/body-limit'
import type { ValidationMessages } from './http/validate'
import { emailDomainAllowed } from './identity/email-domains'
import type { Mailer } from './platform/types'

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'] as const

/**
 * An app's machine name: lowercase letters, digits and hyphens, starting with a letter and not
 * ending with a hyphen (the rename's own rule for the slug it is given).
 */
const APP_SLUG_RE = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/

/** The app's own defaults for the core keys that name it. */
export interface CoreConfigDefaults {
  /**
   * `APP_SLUG` when the env sets none: the app's machine name. The kit has no default for it, so an
   * app cannot compose the core slice without naming itself. The jobs queue the Worker consumes
   * (`<slug>-jobs…`, `jobs/internal/producer.ts`) and the prefix of the API keys it issues
   * (`<slug as snake>_`, `crypto/internal/hash.ts`) are derived from it.
   */
  readonly APP_SLUG: string
  /** `APP_NAME` when the env sets none. */
  readonly APP_NAME: string
  /** `EMAIL_FROM` when the env sets none. */
  readonly EMAIL_FROM: string
  /**
   * `ORG_WORD` / `ORG_WORDS` when the env sets none: the app's word for an organisation, singular
   * and plural, lower case (`words` in the app's brand). Absent, "organisation".
   */
  readonly ORG_WORD?: string
  readonly ORG_WORDS?: string
  /**
   * `PUBLIC_BODY_MAX_BYTES` when the env sets none: the host ceiling on a public mount's or a public
   * site form's body. Absent, 10 MiB (`MAX_PUBLIC_MOUNT_BODY_BYTES`).
   */
  readonly PUBLIC_BODY_MAX_BYTES?: number
  /**
   * `VALIDATION_MESSAGES` when the env sets none: how a 400 `validation_failed` message is worded
   * (`http/validate.ts`). Absent, `paths`, the wording API clients may already match.
   */
  readonly VALIDATION_MESSAGES?: ValidationMessages
  /**
   * The roles an issuer's role may map to (`OIDC_ROLE_MAP`): the app's (`contracts.roles`,
   * `idpRoleSchema`), so an added role is mappable and an unregistered one is refused when the
   * config loads, not at a sign-in. Absent, the kit's `admin` and `member`.
   */
  readonly idpRoles?: Pick<RoleContracts, 'idpRoleSchema'>
}

/** A word var: blank is `fallback`, as absent is. */
const wordOr = (fallback: string) =>
  z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(1).default(fallback)
  )

const coreShape = (defaults: CoreConfigDefaults) => ({
  // ---- [vars] (non-secret, wrangler.toml) -------------------------------------------------
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  /** Public origin; derives OAuth redirect URIs, magic-link URLs, CSRF/CORS allow-lists. */
  APP_URL: z.string().url(),
  /** The app's machine name; derives the jobs queue name it consumes and its API-key prefix. */
  APP_SLUG: z
    .string()
    .regex(APP_SLUG_RE, 'APP_SLUG must be lowercase letters, digits and hyphens (my-app)')
    .default(defaults.APP_SLUG),
  APP_NAME: z.string().min(1).default(defaults.APP_NAME),
  /**
   * The app's word for an organisation, lower case, singular and plural: what the server's emails
   * and person-facing error messages call the tenant (`orgWordsOf`). The app's choice
   * (`coreConfig({ ORG_WORD, ORG_WORDS })`, from `words` in its brand; a plural it leaves out is the
   * singular with an `s`), else "organisation". The screens read the bundled brand, so set it
   * there, not in `[vars]`, or the server and the screens disagree.
   */
  ORG_WORD: wordOr(defaults.ORG_WORD?.trim() || 'organisation'),
  ORG_WORDS: wordOr(
    defaults.ORG_WORDS?.trim() || `${defaults.ORG_WORD?.trim() || 'organisation'}s`
  ),
  /** The one line under the name on the type-only sign-in panel; unset → the bundled line. */
  APP_TAGLINE: blankAsUnset(taglineSchema),
  /** What the sign-in panel shows (`rocket` drawing or `type`); unset → the bundled choice. */
  LOGIN_PANEL_ART: blankAsUnset(loginPanelArtSchema),
  /** The mark and the tab icon: `https://…` or a root-relative path; unset → the bundled one. */
  APP_LOGO_URL: blankAsUnset(brandAssetUrlSchema),
  APP_FAVICON_URL: blankAsUnset(brandAssetUrlSchema),
  /**
   * `true` asks search engines not to index the app: `X-Robots-Tag: noindex, nofollow` on every
   * response the Worker answers (never a public site's). Unset or `false`: no header.
   */
  NO_INDEX: optionalBoolean(false),
  /** Overridden at deploy time by CI (`wrangler deploy --var RELEASE_VERSION:<tag>`). */
  RELEASE_VERSION: z.string().min(1).default('dev'),
  /**
   * Unique per deploy, passed by the deploy scripts and CI (`wrangler deploy --var
   * DEPLOYMENT_ID:<id>`); undeclared in the tomls. A public site's page cache is keyed on it, so
   * new code is never hidden behind a page an older deploy stored. Missing → `RELEASE_VERSION`.
   */
  DEPLOYMENT_ID: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  EMAIL_FROM: z.string().min(1).default(defaults.EMAIL_FROM),
  /**
   * Where a reply to the app's email goes, under either sender: one bare address of a mailbox
   * somebody reads, as `EMAIL_FROM` is usually a no-reply. Missing or blank: no Reply-To.
   */
  EMAIL_REPLY_TO: z.preprocess(
    value => (typeof value === 'string' ? value.trim() || undefined : value),
    z
      .string()
      .refine(isBareAddress, 'EMAIL_REPLY_TO must be one bare address (help@example.com)')
      .optional()
  ),
  /**
   * Who sends email: `resend` (the `RESEND_API_KEY` secret) or `cloudflare` (the platform's own
   * sender, `platform.mailer`: the `EMAIL` `send_email` binding). Missing or blank = `resend`.
   */
  EMAIL_SENDER: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['resend', 'cloudflare']).default('resend')
  ),
  /** Schema is identical in both modes; `single` disables the multi-org surface. */
  TENANCY_MODE: z.enum(['multi', 'single']).default('multi'),
  /** Who may create an account. */
  SIGNUP_MODE: z.enum(['open', 'invite_only', 'approval']).default('invite_only'),
  /**
   * The email domains that may sign in or be invited (`acme.com,acme.co.uk`), matched exactly on
   * the part after `@`, case-insensitively: `acme.com` admits `a@acme.com`, never
   * `a@eu.acme.com` (list each subdomain). Every login path refuses another domain before it
   * admits, links or mints a session, and a magic link is never sent to one;
   * `BOOTSTRAP_ADMIN_EMAILS` are admitted whatever their domain. Unset or blank: no restriction.
   */
  ALLOWED_EMAIL_DOMAINS: csvDomains,
  /**
   * The public site hosts (`portal.acme.com,…`) on which `ALLOWED_EMAIL_DOMAINS` does not apply:
   * an external person may register, be invited and sign in there with any address, while staff
   * keep the fence on the app's own host. Read with `ALLOWED_EMAIL_DOMAINS` only. Unset or blank:
   * the fence holds on every host.
   */
  PUBLIC_SITE_ANY_EMAIL_HOSTS: csvDomains,
  /**
   * `TENANCY_MODE=single` only: the addresses (`ada@acme.com,bob@acme.com`) that auto-join the one
   * tenant as `admin` instead of the app's join role. Matched on the whole address,
   * case-insensitively, and earned only by the kit's own verified sign-in (a magic link, Google,
   * Microsoft, the OIDC issuer, dev login), never by a plugin's identity provider. It decides the
   * role at the first join only: a member already in the tenant is not promoted when added, and
   * nobody is demoted when removed (the members page changes a role). It admits nobody:
   * `SIGNUP_MODE` and `ALLOWED_EMAIL_DOMAINS` still decide who gets in. Refused under `multi` and
   * for an address outside `ALLOWED_EMAIL_DOMAINS`. A var in both tomls, or a secret to keep the
   * addresses out of git. Unset or blank: everyone joins with the join role.
   */
  TENANT_ADMIN_EMAILS: csvList,
  /**
   * Row-level security (docs/RLS.md): `enforce` has Postgres itself answer an organisation's work
   * with that organisation's rows only; `off` leaves it to the predicate in each query. Unset:
   * `enforce` under `TENANCY_MODE=multi`, `off` under `single` (`tenantScopeMode`, `db/client.ts`).
   */
  TENANT_SCOPE_MODE: z.enum(['off', 'enforce']).optional(),
  /**
   * Consulted only with `APP_ENV=development` and an `http:` `APP_URL`; undeclared in the tomls.
   * `port` (missing): the auth cookies are named for the port (`dev-session-3000`) and not
   * `Secure`, so two local apps keep separate sessions and Safari keeps one at all. `host`: the
   * deployed `__Host-` names and `Secure`, as everywhere else (`identity/sessions/cookies.ts`).
   */
  DEV_COOKIE_SCOPE: z.enum(['port', 'host']).default('port'),
  /**
   * `neon` (Neon serverless: HTTP queries, a WebSocket pool for transactions, needs the
   * `DATABASE_URL` secret) or `postgres` (postgres.js via the `HYPERDRIVE` binding, any Postgres).
   * Missing means `postgres`, so a copy that never set it is unchanged. `.dev.vars` overrides the
   * toml locally — the bootstrap writes `postgres` there.
   */
  DATABASE_DRIVER: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['neon', 'postgres']).default('postgres')
  ),
  /**
   * Where the langfuse preset sends spans when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset —
   * `<base>/api/public/otel`.
   */
  LANGFUSE_BASE_URL: z.string().url().default('https://cloud.langfuse.com'),
  /** `deployment.environment.name` on every exported span; defaults to `APP_ENV`. */
  LANGFUSE_TRACING_ENVIRONMENT: optionalString,
  /**
   * The OTLP/HTTP base URL spans are POSTed to (`/v1/traces` is appended). Unset + Langfuse
   * keys → Langfuse Cloud; unset otherwise → no export (the local `ai_spans` store still records).
   */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional()
  ),
  /** `http/json` (default) or `http/protobuf` (the phoenix preset's default — Phoenix takes nothing else). */
  OTEL_EXPORTER_OTLP_PROTOCOL: optionalEnum(['http/json', 'http/protobuf']),
  /**
   * Which backend's auth and headers to fill in. Unset → `langfuse` when both Langfuse keys
   * are set (existing deployments migrate with no new secret), else `generic`.
   */
  OBSERVABILITY_PRESET: optionalEnum(['langfuse', 'phoenix', 'generic']),
  /** Off by default. `true` records prompts, completions and tool I/O in the export AND `ai_spans`. */
  OBSERVABILITY_CAPTURE_CONTENT: optionalBoolean(false),
  /** Link-out template, `{traceId}` substituted — e.g. `https://cloud.langfuse.com/project/<id>/traces/{traceId}`. */
  OBSERVABILITY_TRACE_URL: optionalString,
  /** Days of `ai_spans` the nightly prune keeps. */
  OBSERVABILITY_SPAN_RETENTION_DAYS: optionalPositiveInt(14),
  /**
   * Days of `plugin_events` the nightly prune keeps. Short on purpose: a payload may hold
   * personal data (a form's fields), and a delivery's retries end within the hour.
   */
  EVENTS_RETENTION_DAYS: optionalPositiveInt(7),
  /**
   * Who may create an organisation through `POST /api/tenants`: `self_service` (anyone signed in,
   * up to `MAX_OWNED_TENANTS_PER_USER`) or `admin_only` (a global admin only; everyone else 403
   * `tenant_creation_admin_only`, and the session's `canCreateTenant` is false). The app's own code
   * (`createTenantForUser`), access-request approval and IdP-managed tenancy still create one.
   * Refused with `SIGNUP_MODE=open` under `TENANCY_MODE=multi`. Missing or blank = `self_service`;
   * add it to both tomls to set it.
   */
  TENANT_CREATION: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['self_service', 'admin_only']).default('self_service')
  ),
  /** Organisations one person may own (403 `tenant_limit_reached` above it); global admins exempt. */
  MAX_OWNED_TENANTS_PER_USER: optionalPositiveInt(10),
  /** Invitation emails one person may queue per UTC day, across every tenant (429 above it). */
  INVITATION_EMAILS_PER_USER_PER_DAY: optionalPositiveInt(500),
  /** Invitation emails one tenant may queue per UTC day, whoever sends them (429 above it). */
  INVITATION_EMAILS_PER_TENANT_PER_DAY: optionalPositiveInt(1000),
  /**
   * The same two for invitations sent by an external user (an outside organisation's own admin),
   * counted apart, so they never use up what the organisation's staff may send.
   */
  EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY: optionalPositiveInt(20),
  EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY: optionalPositiveInt(200),
  /**
   * Registrations one organisation's public sites may take per UTC day, whoever has the address. Past
   * it nothing is sent for one that day and the visitor sees the usual answer; signing in is not
   * counted.
   */
  REGISTRATION_EMAILS_PER_TENANT_PER_DAY: optionalPositiveInt(200),
  /**
   * The host ceiling on an unauthenticated public body, in bytes: a plugin public mount's
   * `bodyLimitBytes` and a public site form's are clamped to it (413 above), and the app's plugin
   * test refuses a declaration above it. The app's default (`coreConfig({ PUBLIC_BODY_MAX_BYTES })`),
   * else 10 MiB (`MAX_PUBLIC_MOUNT_BODY_BYTES`, `http/middleware/body-limit.ts`).
   */
  PUBLIC_BODY_MAX_BYTES: optionalPositiveInt(
    defaults.PUBLIC_BODY_MAX_BYTES ?? MAX_PUBLIC_MOUNT_BODY_BYTES
  ),
  /**
   * How a 400 `validation_failed` message is worded (`http/validate.ts`): `paths` names the first
   * three issues by their code path (`Invalid json: name: Too small…`), `fields` counts them and
   * names the first by its field in words (`1 field is not valid — Email: Invalid email`). The
   * app's choice (`coreConfig({ VALIDATION_MESSAGES })`), else `paths`; blank is the default.
   */
  VALIDATION_MESSAGES: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['paths', 'fields']).default(defaults.VALIDATION_MESSAGES ?? 'paths')
  ),
  /**
   * Layer 1: the feature keys this deployment ships AT ALL. Only consulted for a flag whose
   * registry entry sets `environmentGated` — everything else is decided by the rollout state in the
   * database, so an ordinary flag needs no toml edit.
   *
   * Blank means none, which is the FAIL-CLOSED direction and the point: this gate's failure mode is
   * an unreleased surface appearing in production, so an environment that forgets the var stays
   * dark. Note `wrangler dev` reads `[vars]` from `wrangler.toml`, so a key listed only in staging
   * is absent on every developer's laptop unless `.dev.vars` overrides it — which is why
   * `.dev.vars.example` lists the built-in gated keys.
   */
  FEATURES_ENABLED: csvKeys,
  /**
   * Layer 1's kill switch: the feature keys this deployment turns OFF for every organisation and
   * person, environment-gated or not, whatever Admin → Feature flags or an organisation's override
   * says. Blank means none. It wins over `FEATURES_ENABLED` and a unit's `deploymentFeatures`.
   */
  FEATURES_DISABLED: csvKeys,
  /**
   * Generic OpenID Connect sign-in (`providers/oidc.ts`). Unset → no `oidc` provider, the login
   * page is exactly what it was. Set it to the issuer's `issuer` value VERBATIM (trailing slash
   * included when the issuer has one) — discovery must echo it back or sign-in is refused.
   */
  OIDC_ISSUER: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional()
  ),
  OIDC_CLIENT_ID: optionalString,
  /** Button text on the login page ("Sign in with …" is the UI's, not this). */
  OIDC_LABEL: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).default('Single sign-on')
  ),
  /** Space-separated; `openid` is always sent whether listed or not. */
  OIDC_SCOPES: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).default('openid email profile')
  ),
  /**
   * `true` → the login page offers the OIDC issuer (and a plugin's single sign-on) only, magic links
   * are off on the server, and `/auth/google|microsoft` refuse to start. Requires `OIDC_ISSUER` + `OIDC_CLIENT_ID` (a config error otherwise).
   */
  AUTH_OIDC_ONLY: optionalBoolean(false),
  /**
   * Secure default `false`: an OIDC issuer that omits `email_verified` is not trusted for its
   * email (the sign-in is refused as `email_unverified`). `true` treats a MISSING flag as verified
   * — only for an issuer that controls the `email` claim (single-tenant Entra). An explicit
   * `email_verified: false` is refused either way.
   */
  OIDC_TRUST_EMAIL: optionalBoolean(false),
  /**
   * `true` → the OIDC issuer manages tenancy (IdP-managed tenancy,
   * `identity/idp/internal/idp-tenancy.ts`, docs/CONCEPTS.md §2): every OIDC sign-in reconciles
   * tenants, memberships and the global-admin flag from the verified id_token, admission comes from
   * those claims rather than `SIGNUP_MODE`, a person holding an `idp` membership or the issuer's
   * global admin signs in through OIDC only (other methods answer `oidc_only`), every session ends
   * `OIDC_SESSION_MAX_AGE_DAYS` after sign-in however active it is, and the issuer's identity events
   * are applied between sign-ins (`IDENTITY_WEBHOOK_SECRET`). Requires `OIDC_ISSUER` + `OIDC_CLIENT_ID` and
   * `TENANCY_MODE=multi`.
   */
  OIDC_MANAGED_TENANCY: optionalBoolean(false),
  /** The id_token claim holding the person's orgs: `[{ id, name, slug?, role }]`. */
  OIDC_ORGS_CLAIM: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).default('orgs')
  ),
  /**
   * Issuer role → app role, as `issuerRole:appRole` pairs separated by commas; the app role is one
   * an issuer may map to (`admin`, `member`, or a role the app added with `idp` — never `owner`
   * or `support`). An org whose role is not listed is skipped (and logged). Default: the issuer's
   * `admin` and `member` mean the same here.
   */
  OIDC_ROLE_MAP: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .default('admin:admin,member:member')
      .transform((text, ctx) => {
        const map: Record<string, IdpAppRole> = {}
        const idpRoles = (defaults.idpRoles?.idpRoleSchema ??
          idpAppRoleSchema) as z.ZodType<IdpAppRole>
        // "issuerRole:admin or issuerRole:member": each role an issuer may map to, by name.
        const allowed = idpRoleNames(idpRoles).map(r => `issuerRole:${r}`)
        const expected = [allowed.slice(0, -1).join(', '), allowed.at(-1)]
          .filter(Boolean)
          .join(' or ')
        for (const pair of text
          .split(',')
          .map(p => p.trim())
          .filter(Boolean)) {
          const [from, to, ...rest] = pair.split(':').map(p => p.trim())
          const mapped = idpRoles.safeParse(to)
          if (!from || !mapped.success || rest.length > 0) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `"${pair}" is not ${expected}`,
            })
            return z.NEVER
          }
          map[from] = mapped.data
        }
        return map
      })
  ),
  /**
   * A boolean id_token claim that admits the person even with no orgs (staff who may use every
   * app, say). Unset → only a person with an org, or a global admin, is admitted by the claims.
   */
  OIDC_ADMIT_CLAIM: optionalString,
  /**
   * A boolean id_token claim that makes the person a global admin while it is true. Unset → the
   * claims never grant global admin.
   */
  OIDC_GLOBAL_ADMIN_CLAIM: optionalString,
  /**
   * Under `OIDC_MANAGED_TENANCY`, an OIDC session ends this many days after sign-in, however active
   * the person is, so everyone is reconciled from fresh claims at least this often. Keep it no
   * longer than the issuer keeps undelivered identity events. At most 30, the cookie's own life: the
   * cookie is set once, at sign-in.
   */
  OIDC_SESSION_MAX_AGE_DAYS: z.preprocess(
    value => (value === undefined || value === null || String(value).trim() === '' ? 7 : value),
    z.coerce.number().int().positive().max(30)
  ),

  // ---- Secrets (.dev.vars locally, `wrangler secret put` deployed) — all optional here;
  //      features gate on presence (zero-creds first run) or demand them at use time. -------
  /**
   * The owner connection string. Under `neon` it is THE connection (the pooled Neon URI, a Worker
   * secret); under `postgres` the fallback when there is no HYPERDRIVE binding (local, tests).
   */
  DATABASE_URL: optionalString,
  /** Per-PR Neon branch; when set it wins over HYPERDRIVE and DATABASE_URL (see db/client.ts). */
  PREVIEW_DATABASE_URL: optionalString,
  /**
   * Local only: the Neon proxy in front of the compose Postgres (`http://localhost:4444`),
   * written by `pnpm dev:db:up --neon`. Never set in a deployed environment.
   */
  NEON_LOCAL_PROXY: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional()
  ),
  /** AES-GCM key for OAuth tokens at rest. */
  OAUTH_ENCRYPTION_KEY: optionalSecret(32),
  /**
   * The key `OAUTH_ENCRYPTION_KEY` replaced, kept only while sealed values are re-sealed under the
   * new one. `openSecret` opens a value under either; the kit's rotation job (`kit:integrations`)
   * re-seals what it holds, then the previous key may be removed. Unset: a single key.
   */
  OAUTH_ENCRYPTION_KEY_PREVIOUS: optionalSecret(32),
  /**
   * What the queue consumer and the cron entry send their relay with, and the only thing that
   * admits a request to `/__internal/dispatch` (on the relay's own host, `dispatch.internal`).
   * Generated by `pnpm provision secrets` and by the bootstrap. Unset, the relay is off and the
   * work runs in the invocation that received it (`docs/DEPLOY.md` § Topology).
   */
  INTERNAL_DISPATCH_SECRET: optionalSecret(32),
  /**
   * The issuer's identity-event signing secret (Standard Webhooks, `whsec_…`). Set under
   * `OIDC_MANAGED_TENANCY` → `POST /api/identity/events` accepts events signed with it; unset → that
   * route answers 404.
   */
  IDENTITY_WEBHOOK_SECRET: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .regex(/^whsec_[A-Za-z0-9+/]{32,}={0,2}$/, 'a Standard Webhooks secret: whsec_ and base64')
      .optional()
  ),
  RESEND_API_KEY: optionalString,
  /**
   * Direct-to-storage uploads (`files/uploads.ts`): the account whose R2 S3 API signs the `PUT`
   * URLs, and the S3 name of the `FILES` bucket (the binding cannot tell the Worker its own name).
   * Both are `[vars]`; the key pair is a secret, from an R2 API token scoped to the app's buckets.
   * Without all four, uploads go through a `PUT` on the Worker itself (`/api/upload-content/:id`)
   * — in `development` and deployed alike; a deployed Worker takes at most 10 MB a file that way.
   */
  R2_ACCOUNT_ID: optionalString,
  FILES_BUCKET_NAME: optionalString,
  /**
   * Where the deployment's Cloudflare storage rests: a jurisdiction both R2 and Durable Objects
   * name (`eu`, `us`, `fedramp`), or blank for none. Set, presigned uploads sign for the
   * jurisdiction's S3 endpoint (`<account>.<jurisdiction>.r2.cloudflarestorage.com`) and the
   * `NotificationsHub` objects are addressed inside it; the buckets and the KV namespace must have
   * been created in it, which `pnpm provision` does for a new deployment. Written by provisioning
   * from the Neon region (an EU or UK one → `eu`), identical in both tomls (`docs/DEPLOY.md`
   * § Data residency).
   */
  DATA_JURISDICTION: optionalEnum(['eu', 'us', 'fedramp']),
  R2_ACCESS_KEY_ID: optionalString,
  R2_SECRET_ACCESS_KEY: optionalString,
  /** Comma-separated emails promoted to global admin on first VERIFIED login. */
  BOOTSTRAP_ADMIN_EMAILS: csvList,
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  MICROSOFT_CLIENT_ID: optionalString,
  MICROSOFT_CLIENT_SECRET: optionalString,
  /** Optional: a PUBLIC client (PKCE only) has none. Sent as HTTP Basic (`client_secret_basic`). */
  OIDC_CLIENT_SECRET: optionalString,
  LANGFUSE_PUBLIC_KEY: optionalString,
  LANGFUSE_SECRET_KEY: optionalString,
  /** Extra OTLP request headers, `k=v,k=v` (values URL-encoded, per the OTel spec). A secret. */
  OTEL_EXPORTER_OTLP_HEADERS: optionalString,
})

/** kit-core's slice, with the app's defaults for the keys that name it. */
export function coreConfig(defaults: CoreConfigDefaults) {
  return configSlice(coreShape(defaults), (cfg, ctx) => {
    // An OIDC-only login page with no issuer would offer no way in at all.
    if (cfg.AUTH_OIDC_ONLY && !(cfg.OIDC_ISSUER && cfg.OIDC_CLIENT_ID)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_OIDC_ONLY'],
        message: 'AUTH_OIDC_ONLY=true needs OIDC_ISSUER and OIDC_CLIENT_ID',
      })
    }
    // A Neon deployment has no HYPERDRIVE fallback: fail here, not on the first query.
    if (cfg.DATABASE_DRIVER === 'neon' && !(cfg.DATABASE_URL || cfg.PREVIEW_DATABASE_URL)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'DATABASE_DRIVER=neon needs the DATABASE_URL secret (the pooled Neon URI)',
      })
    }
    // Managed tenancy reads the issuer's id_token — without an issuer it reads nothing.
    if (cfg.OIDC_MANAGED_TENANCY && !(cfg.OIDC_ISSUER && cfg.OIDC_CLIENT_ID)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OIDC_MANAGED_TENANCY'],
        message: 'OIDC_MANAGED_TENANCY=true needs OIDC_ISSUER and OIDC_CLIENT_ID',
      })
    }
    // A tenant admin list names people joining THE tenant: multi has none, and an address the
    // domain fence refuses would never sign in to join it.
    if (cfg.TENANT_ADMIN_EMAILS.length > 0 && cfg.TENANCY_MODE !== 'single') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TENANT_ADMIN_EMAILS'],
        message:
          'TENANT_ADMIN_EMAILS needs TENANCY_MODE=single (it names who joins the one tenant as admin)',
      })
    }
    const fenced = cfg.TENANT_ADMIN_EMAILS.filter(email => !emailDomainAllowed(cfg, email))
    if (fenced.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TENANT_ADMIN_EMAILS'],
        message: `TENANT_ADMIN_EMAILS lists ${fenced.join(', ')}, outside ALLOWED_EMAIL_DOMAINS: they could never sign in`,
      })
    }
    // Open sign-up founds a personal organisation for each new person, which `admin_only` closes.
    if (
      cfg.TENANT_CREATION === 'admin_only' &&
      cfg.SIGNUP_MODE === 'open' &&
      cfg.TENANCY_MODE === 'multi'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TENANT_CREATION'],
        message:
          'TENANT_CREATION=admin_only cannot be combined with SIGNUP_MODE=open under ' +
          'TENANCY_MODE=multi (open sign-up creates an organisation for each new person); ' +
          'use SIGNUP_MODE=invite_only or approval',
      })
    }
    // One tenant per issuer org: single-tenant mode has exactly one, so the two cannot both hold.
    if (cfg.OIDC_MANAGED_TENANCY && cfg.TENANCY_MODE === 'single') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OIDC_MANAGED_TENANCY'],
        message:
          'OIDC_MANAGED_TENANCY=true needs TENANCY_MODE=multi (it creates one tenant per issuer org); ' +
          'single-tenant mode signs OIDC users into its one tenant without it — unset it',
      })
    }
  })
}

/** The keys kit-core reads, as they parse. */
export type CoreConfig = SliceConfig<ReturnType<typeof coreConfig>>
export type AppEnvName = CoreConfig['APP_ENV']
export type OAuthProviderName = 'google' | 'microsoft' | 'oidc'

// ---- Derived helpers ---------------------------------------------------------------------

/**
 * The app's word for an organisation, every form (`ORG_WORD`, `ORG_WORDS`): what an email or a
 * person-facing message calls the tenant. Write a fixed sentence's word through it, or pass the
 * sentence through `inOrgWords` (`@rocketflare/kit-contracts/branding`).
 */
export const orgWordsOf = (cfg: Pick<CoreConfig, 'ORG_WORD' | 'ORG_WORDS'>): OrgWords =>
  orgWords({ organisation: cfg.ORG_WORD, organisations: cfg.ORG_WORDS })

export const isProduction = (cfg: CoreConfig): boolean => cfg.APP_ENV === 'production'
export const isDevelopment = (cfg: CoreConfig): boolean => cfg.APP_ENV === 'development'

/** `{APP_URL}/auth/{provider}/callback` — never configured per provider. */
export function oauthRedirectUri(cfg: CoreConfig, provider: OAuthProviderName): string {
  return new URL(`/auth/${provider}/callback`, cfg.APP_URL).toString()
}

/**
 * Is the sender `EMAIL_SENDER` names usable: the Resend key under `resend`, the platform's mailer
 * (`platform.mailer`) under `cloudflare`? If not, mail is logged instead of sent (zero-creds first
 * run).
 */
export const hasEmail = (cfg: CoreConfig, mailer?: Mailer | null): boolean =>
  cfg.EMAIL_SENDER === 'cloudflare' ? Boolean(mailer) : Boolean(cfg.RESEND_API_KEY)

/** The R2 S3 API key pair and account, when all are set — what presigning an upload needs. */
export function r2SigningCredentials(
  cfg: CoreConfig
): { accountId: string; accessKeyId: string; secretAccessKey: string } | null {
  const { R2_ACCOUNT_ID: accountId, R2_ACCESS_KEY_ID: accessKeyId } = cfg
  const secretAccessKey = cfg.R2_SECRET_ACCESS_KEY
  if (!accountId || !accessKeyId || !secretAccessKey) return null
  return { accountId, accessKeyId, secretAccessKey }
}

/** Providers whose client id AND secret are both present — the login page shows only these. */
export function configuredOAuthProviders(cfg: CoreConfig): OAuthProviderName[] {
  const providers: OAuthProviderName[] = []
  if (cfg.GOOGLE_CLIENT_ID && cfg.GOOGLE_CLIENT_SECRET) providers.push('google')
  if (cfg.MICROSOFT_CLIENT_ID && cfg.MICROSOFT_CLIENT_SECRET) providers.push('microsoft')
  if (hasOidc(cfg)) providers.push('oidc')
  return providers
}

/** An OIDC issuer is configured — issuer + client id (the secret is optional: public clients). */
export const hasOidc = (cfg: CoreConfig): boolean => Boolean(cfg.OIDC_ISSUER && cfg.OIDC_CLIENT_ID)

/** IdP-managed tenancy in force (loadConfig has already refused it without an issuer). */
export const isIdpManaged = (cfg: CoreConfig): boolean => cfg.OIDC_MANAGED_TENANCY && hasOidc(cfg)

/** `AUTH_OIDC_ONLY` in force (loadConfig has already refused it without an issuer). */
export const isOidcOnly = (cfg: CoreConfig): boolean => cfg.AUTH_OIDC_ONLY && hasOidc(cfg)

/** The names an enum of IdP roles holds (`contracts.roles.idpRoleSchema` is a `z.enum`). */
function idpRoleNames(schema: z.ZodType<IdpAppRole>): readonly string[] {
  const options = (schema as unknown as { options?: readonly string[] }).options
  return options ?? idpAppRoleSchema.options
}
