/**
 * `pnpm provision <phase> [env] [flags]` — take a copy that runs locally to "deployed on
 * Cloudflare with Neon Postgres and Resend email". Driven by the `/rf-provision` skill
 * (.claude/skills/rf-provision/SKILL.md); the manual equivalent is SETUP.md Part 3.
 *
 * Phases (each idempotent find-or-create, each ending in ONE `Verify:` line):
 *   tokens [--skip-email]           TTY only: prompt (hidden) for the vendor tokens, verify each
 *                                   against its vendor, write apps/web/.provision.env (0600)
 *   preflight                       tokens, tools, accounts, the four answers (cached), and the Cloudflare
 *                                   zone behind every custom host / the sending domain (DNS readable)
 *   email create|status|verify [env] Resend domain → DNS records in the Cloudflare zone → EMAIL_FROM;
 *                                   verify + mint the per-env sending key into RESEND_API_KEY
 *   database                        `--database neon`: project + `staging` branch. `url`: the person's own two
 *                                   databases. Each is connected to and checked. `neon` is the phase's old name
 *   cloudflare <env> [--driver d]   packages/kit-tools/bin/cf-provision.sh <env> --apply (KV/Queue/R2 → toml ids; Hyperdrive
 *                                   only under DATABASE_DRIVER=postgres). `--driver` switches BOTH tomls
 *   migrate <env>                   DATABASE_URL=<branch> pnpm db:migrate:ci, count == journal entries
 *   github <env>                    GitHub Environment + DATABASE_URL / CLOUDFLARE_* secrets (stdin)
 *   urls                            APP_URL + routes (custom host) or workers.dev per toml
 *   deploy <env>                    pnpm run deploy[:staging] locally, then /api/health and /api/ready
 *   secrets <env>                   OAUTH_ENCRYPTION_KEY, INTERNAL_DISPATCH_SECRET (generated) + every optional secret in env;
 *                                   under DATABASE_DRIVER=neon also DATABASE_URL (the POOLED Neon URI)
 *   all [--deploy staging|both] [--skip-email] [--rotate]   0 → 9 in order, stops at the first failure
 *
 * Tokens (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, NEON_API_KEY, RESEND_API_KEY; optional
 * BOOTSTRAP_ADMIN_EMAILS, GOOGLE_*, MICROSOFT_*, ANTHROPIC_API_KEY, EMBEDDINGS_API_KEY, TYPESAFE_API_KEY, LANGFUSE_*, OTEL_EXPORTER_OTLP_HEADERS)
 * come from `process.env` first (CI), then the git-ignored `apps/web/.provision.env` (mode 0600,
 * written by `pnpm provision tokens` or copied from `.provision.env.example`) — never `.dev.vars`,
 * which `wrangler dev` loads into the Worker. Nothing else secret is written to disk:
 * `.provision.json` caches ids and answers, every printed line passes `redact()` (which also
 * masks the exact token values), connection strings reach child processes through their
 * environment or stdin only. The one exception is
 * inherited from cf-provision.sh: under `postgres` the database URL is briefly an argument to
 * `wrangler hyperdrive create --connection-string=…` (a process-local argv, redacted in output).
 * Under `neon` it goes to the Worker as the `DATABASE_URL` secret, over stdin like every secret.
 *
 * The database driver: `--driver neon|postgres`, else what the toml's `[vars]
 * DATABASE_DRIVER` says (missing = postgres). `neon` → no Hyperdrive, the Worker holds the pooled
 * URI; `postgres` → Hyperdrive, any Postgres. `cloudflare <env> --driver x` writes the choice into
 * BOTH tomls (the parity test wants a [[hyperdrive]] block in both or neither).
 *
 * Vendor REST calls (no vendor CLIs): scripts/provision/{neon,resend,cloudflare-dns}.ts carry the
 * verified API facts. wrangler runs as `pnpm exec wrangler` INSIDE apps/web.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { openScriptSql } from '../src/database/internal/sql'
import { appDomainIds } from '../src/plugins/internal/units.mjs'
import {
  appSecretOwner,
  declaredSecretProblems,
  readAllowedSecretNames,
  readAppSecrets,
} from '../src/provision/app-secrets.mjs'
import {
  CloudflareClient,
  hostsNeedingZone,
  missingZoneHint,
  WORKERS_DEV,
} from '../src/provision/cloudflare-dns'
import {
  apexOf,
  capture,
  declaredSecretValue,
  ENV_NAMES,
  type EnvName,
  heading,
  log,
  OPTIONAL_WORKER_SECRETS,
  ProvisionError,
  ROOT_DIR,
  readAppName,
  readCache,
  requiredTokens,
  requireToken,
  run,
  sleep,
  TOKEN_FILE,
  TOKEN_FILE_LABEL,
  TOKEN_HELP,
  token,
  tokenSource,
  tomlBasename,
  tomlFor,
  toUpperName,
  verifyLine,
  WEB_DIR,
  warn,
  wrangler,
  wranglerConfigArgs,
  writeCache,
} from '../src/provision/config'
import {
  chooseDatabaseHost,
  DATABASE_FACTS_SQL,
  type DatabaseFacts,
  type DatabaseHost,
  databaseProblems,
  driverForHost,
  parseDatabaseHost,
  readDirectUrl,
  sameDatabase,
  URL_TOKENS,
} from '../src/provision/database-host'
import { parseEnvFile } from '../src/provision/env-file'
import {
  domainSiteResources,
  type PluginResources,
  parseHostsVar,
  pluginBindingBlocks,
  pluginDeclarations,
  pluginMigrationBlocks,
  pluginResourceList,
  pluginTomlVars,
  readPluginResources,
  siteHostsFromToml,
} from '../src/provision/internal/plugin-resources'
import {
  branchPassword,
  buildConnectionUrl,
  dataJurisdictionOf,
  NeonClient,
  pickDatabase,
  pickEndpoint,
  pickRole,
  placementRegionOf,
  toPooledNeonUrl,
} from '../src/provision/neon'
import {
  type DatabaseDriver,
  DEFAULT_LOCAL_CONNECTION_STRING,
  type EmailSender,
  hasSendEmailBlock,
  hyperdrivePlaceholder,
  patchTomlFile,
  planDataJurisdiction,
  readDatabaseDriver,
  readEmailSender,
  readTomlString,
  tomlPlaceholders,
} from '../src/provision/patch-toml'
import { r2BucketBlocks, uploadCorsPolicy, uploadVars } from '../src/provision/r2-uploads'
import { redact } from '../src/provision/redact'
import {
  emailFromFor,
  lacksSignIn,
  ResendClient,
  resendRecordsToDns,
  type SignInSetup,
  signInDelivery,
  zoneCandidates,
} from '../src/provision/resend'
import { generateHexKey, listWorkerSecrets, putWorkerSecret } from '../src/provision/secrets'
import { promptHidden, tokensPhase } from '../src/provision/tokens'
import { readManifest } from '../src/repository/internal/manifest.mjs'
import { parseToml } from '../src/repository/internal/toml-lite.mjs'

// ---- arguments ----------------------------------------------------------------------------

interface Flags {
  deploy: 'staging' | 'both'
  /** Which environments `all`, `urls` and the answers cover (`--envs`); both tomls keep one shape. */
  envs: EnvName[]
  skipEmail: boolean
  rotate: boolean
  force: boolean
  debug: boolean
  help: boolean
  region?: string
  domain?: string
  emailRegion?: string
  stagingHost?: string
  productionHost?: string
  adminEmail?: string
  /** A public-site plugin's hosts var per environment, verbatim (`www.example.com=www`). */
  siteHosts: Partial<Record<EnvName, string>>
  /** `neon | postgres`; unset → what the toml says. */
  driver?: DatabaseDriver
  /** `neon | url`; unset → the last run's, else what the checkout shows (`chooseDatabaseHost`). */
  database?: DatabaseHost
}

const USAGE = `usage: pnpm provision <phase> [env] [flags]

phases
  tokens                             prompt for the vendor tokens (hidden input, verified) → apps/web/.provision.env
  preflight                          check tools, tokens, accounts and the Cloudflare zone; record the answers
  email create | status | verify [env]   Resend domain + DNS records; verify and mint the sending key
  database                           neon: project + staging branch. url: your own databases. Either way each
                                     must answer, offer vector and pg_trgm, and allow roles (\`neon\` is its old name)
  declarations                       offline: installed plugins' bindings (placeholder ids), crons and
                                     vars into both tomls — \`plugin add\` runs it; no token needed
  cloudflare <staging|production>    KV, Queue, R2 (+ Hyperdrive under postgres) → ids patched into the toml
  migrate <staging|production>       run the migrations against that branch
  github <staging|production>        GitHub Environment + DATABASE_URL / CLOUDFLARE_* secrets
  urls                               APP_URL + routes (custom host) or workers.dev in both tomls
  deploy <staging|production>        pnpm run deploy[:staging], then /api/health and /api/ready
  secrets <staging|production>       OAUTH_ENCRYPTION_KEY, INTERNAL_DISPATCH_SECRET + every optional secret in env or .provision.env
                                     (+ DATABASE_URL, the pooled Neon URI, under DATABASE_DRIVER=neon)
  all                                every phase in order; stops at the first failed Verify

flags
  --deploy staging|both              which environments \`all\` deploys (default staging)
  --envs staging|production|both     which environments \`all\` and \`urls\` provision (default both);
                                     \`--envs production\` is a production-only app: no staging Worker,
                                     resources, GitHub Environment or deploy (both tomls keep one shape)
  --skip-email                       no Resend: skip email create/verify (staging logs its magic links, production
                                     never does: it then needs Google, Microsoft or OIDC); tokens skips the Resend prompt.
                                     Implied when the tomls set EMAIL_SENDER = "cloudflare" (email verify then checks the binding)
  --database neon|url                where the databases are: neon creates them (default); url is any other
                                     Postgres, one direct connection string per environment in
                                     PROVISION_DATABASE_URL_STAGING / _PRODUCTION, over Hyperdrive. Remembered
  --driver neon|postgres             database driver (D35): neon = Neon over HTTPS, no Hyperdrive (the
                                     DATABASE_URL Worker secret); postgres = Hyperdrive, any Postgres.
                                     Default: the toml's DATABASE_DRIVER (missing = postgres). On
                                     \`cloudflare <env>\` it rewrites BOTH tomls to the chosen driver
  --rotate                           regenerate OAUTH_ENCRYPTION_KEY / INTERNAL_DISPATCH_SECRET / Neon passwords / RESEND key
  --region <region>                  where the database lives — near your users: every uncached
                                     request waits on it (aws-us-east-1, aws-us-west-2, aws-eu-west-2
                                     London, aws-eu-central-1 Frankfurt, aws-ap-southeast-1, …)
  --domain <sending domain>          e.g. mail.example.com
  --email-region <resend region>     us-east-1 (default) | eu-west-1 | sa-east-1 | ap-northeast-1
  --staging-host <host|workers.dev>  custom host for staging, or the literal workers.dev
  --production-host <host|workers.dev>
  --admin-email <email>              BOOTSTRAP_ADMIN_EMAILS (default: git config user.email)
  --staging-site-hosts <value>       a public-site plugin's hosts var for that environment, in the
  --production-site-hosts <value>    var's own form (sites: www.example.com=www); \`urls\` writes it and
                                     routes every host in it. Asked for on a TTY when the var is empty
  --force                            overwrite a different existing id in a toml
  --debug                            print sanitised vendor payloads to stderr
  --help

tokens: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, NEON_API_KEY (or the two
PROVISION_DATABASE_URL_* under --database url), RESEND_API_KEY — an exported variable
wins (CI), else apps/web/.provision.env (git-ignored, 0600; \`pnpm provision tokens\` writes it, or copy
.provision.env.example). Never pasted into a chat, never printed. Optional Worker secrets copied by
\`secrets\` from the same two places: ${OPTIONAL_WORKER_SECRETS.join(', ')}. A plugin's or the app's
declared secret is read from apps/web/.provision.env (or a hidden prompt) only, never an exported variable.
Answers and ids are cached in apps/web/.provision.json (git-ignored, non-secret).`

function parseArgs(argv: string[]): { positional: string[]; flags: Flags } {
  const flags: Flags = {
    deploy: 'staging',
    envs: [...ENV_NAMES],
    siteHosts: {},
    skipEmail: false,
    rotate: false,
    force: false,
    debug: false,
    help: false,
  }
  const positional: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new ProvisionError(`${a} needs a value`, 2)
      return v
    }
    switch (a) {
      case '--help':
      case '-h':
        flags.help = true
        break
      case '--deploy': {
        const v = value()
        if (v !== 'staging' && v !== 'both')
          throw new ProvisionError('--deploy must be staging or both', 2)
        flags.deploy = v
        break
      }
      case '--envs': {
        const v = value()
        if (v !== 'staging' && v !== 'production' && v !== 'both')
          throw new ProvisionError('--envs must be staging, production or both', 2)
        flags.envs = v === 'both' ? [...ENV_NAMES] : [v]
        break
      }
      case '--staging-site-hosts':
        flags.siteHosts.staging = value()
        break
      case '--production-site-hosts':
        flags.siteHosts.production = value()
        break
      case '--skip-email':
        flags.skipEmail = true
        break
      case '--rotate':
        flags.rotate = true
        break
      case '--force':
        flags.force = true
        break
      case '--debug':
        flags.debug = true
        break
      case '--region':
        flags.region = value()
        break
      case '--domain':
        flags.domain = value()
        break
      case '--email-region':
        flags.emailRegion = value()
        break
      case '--staging-host':
        flags.stagingHost = value()
        break
      case '--production-host':
        flags.productionHost = value()
        break
      case '--admin-email':
        flags.adminEmail = value()
        break
      case '--database':
        flags.database = parseDatabaseHost(value())
        break
      case '--driver': {
        const v = value()
        if (v !== 'neon' && v !== 'postgres')
          throw new ProvisionError('--driver must be neon or postgres', 2)
        flags.driver = v
        break
      }
      default:
        if (a.startsWith('--')) throw new ProvisionError(`unknown flag ${a}\n${USAGE}`, 2)
        positional.push(a)
    }
  }
  return { positional, flags }
}

function parseEnv(s: string | undefined, phase: string): EnvName {
  if (s === 'staging' || s === 'production') return s
  throw new ProvisionError(
    `${phase} needs an environment: pnpm provision ${phase} <staging|production>`,
    2
  )
}

// ---- answers ------------------------------------------------------------------------------

interface Answers {
  region: string
  domain: string | undefined
  hosts: Record<EnvName, string>
  adminEmails: string
  emailRegion: string
}

const REGION_HINT =
  'aws-us-east-1 Virginia, aws-us-west-2 Oregon, aws-eu-west-2 London, aws-eu-central-1 Frankfurt, aws-ap-southeast-1 Singapore'

async function ask(question: string, fallback: string): Promise<string> {
  if (!process.stdin.isTTY) return fallback
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    const a = (await rl.question(`${question} [${fallback}]: `)).trim()
    return a || fallback
  } finally {
    rl.close()
  }
}

/** flags → cache → (TTY) prompt → default. In a non-TTY the domain and hosts must come from a flag or the cache. */
async function collectAnswers(flags: Flags): Promise<Answers> {
  const cache = readCache()
  const tty = process.stdin.isTTY
  const missing: string[] = []
  let regionAnswer: string | undefined

  const region = flags.region ?? cache.region
  if (!region) {
    // No silent default: a database an ocean from its users costs every uncached request ~100 ms
    // per query.
    if (tty)
      regionAnswer = await ask(`Database region, near your users (${REGION_HINT})`, 'aws-us-east-1')
    else missing.push(`--region <region>   (the database's, near your users: ${REGION_HINT})`)
  }
  const emailRegion = flags.emailRegion ?? cache.resend?.region ?? 'us-east-1'

  const prodUrl = readTomlString(fs.readFileSync(tomlFor('production'), 'utf8'), 'APP_URL') ?? ''
  const defaultDomain = `mail.${apexOf(prodUrl || 'example.com')}`
  let domain: string | undefined = flags.domain ?? cache.sendingDomain
  if (!domain && !skipResend(flags)) {
    if (tty) domain = await ask('Sending domain for Resend', defaultDomain)
    else missing.push(`--domain <sending domain>   (e.g. ${defaultDomain})`)
  }

  const hosts = {} as Record<EnvName, string>
  for (const env of ENV_NAMES) {
    if (!flags.envs.includes(env)) {
      hosts[env] = cache.hosts?.[env] ?? ''
      continue
    }
    const flag = env === 'staging' ? flags.stagingHost : flags.productionHost
    let h = flag ?? cache.hosts?.[env]
    if (!h) {
      if (tty)
        h = await ask(
          `${env} host (a hostname in your Cloudflare zone, or workers.dev)`,
          'workers.dev'
        )
      else missing.push(`--${env}-host <host|workers.dev>`)
    }
    hosts[env] = (h ?? '')
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '')
  }

  const gitEmail = capture('git', ['config', 'user.email'], ROOT_DIR) ?? ''
  const adminEmails =
    flags.adminEmail ??
    cache.adminEmails ??
    token('BOOTSTRAP_ADMIN_EMAILS') ??
    (await ask('Admin email (BOOTSTRAP_ADMIN_EMAILS)', gitEmail))

  if (missing.length) {
    throw new ProvisionError(
      `no TTY to ask questions — pass the answers as flags:\n  ${missing.join('\n  ')}\n(they are cached in apps/web/.provision.json after the first run)`,
      2
    )
  }
  for (const env of flags.envs) {
    if (hosts[env] !== 'workers.dev' && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hosts[env]))
      throw new ProvisionError(
        `--${env}-host must be a hostname or the literal workers.dev (got "${hosts[env]}")`,
        2
      )
  }
  if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))
    throw new ProvisionError(`--domain "${domain}" is not a domain`, 2)

  const databaseRegion = region ?? regionAnswer ?? ''
  writeCache({
    region: databaseRegion,
    sendingDomain: domain,
    hosts,
    adminEmails,
    resend: { region: emailRegion },
  })
  return { region: databaseRegion, domain, hosts, adminEmails, emailRegion }
}

// ---- tokens -------------------------------------------------------------------------------

function tokensFor(flags: Flags): string[] {
  return requiredTokens({
    database: databaseHost(flags),
    envs: flags.envs,
    skipEmail: skipResend(flags),
  })
}

/**
 * The vendor tokens, from the environment or `apps/web/.provision.env`. A missing one is an
 * exit 2 that says how to get it — `pnpm provision tokens` first (it needs the user's own
 * terminal), the example file, or an export — so `all` never tells the user to "re-run preflight".
 */
function requireTokens(flags: Flags, phase: string): void {
  const required = tokensFor(flags)
  const missing = required.filter(t => !token(t))
  if (!missing.length) return
  console.error(
    `\n${phase}: ${missing.length} token(s) missing. Run \`pnpm provision tokens\` in your own terminal (it prompts with hidden input and writes ${TOKEN_FILE_LABEL}), or copy apps/web/.provision.env.example to ${TOKEN_FILE_LABEL} and fill it in, or export the variables (CI):`
  )
  for (const m of missing)
    console.error(`  ${m}\n    mint: ${TOKEN_HELP[m].url}\n    scope: ${TOKEN_HELP[m].scopes}`)
  throw new ProvisionError(
    `${phase}: ${missing.join(', ')} missing — run \`pnpm provision tokens\` first`,
    2
  )
}

// ---- 0. preflight -------------------------------------------------------------------------

async function preflight(flags: Flags): Promise<void> {
  heading('preflight')
  const app = readAppName()
  const appUpper = toUpperName(app)
  writeCache({ appName: app })
  log(
    `app: ${app} (${appUpper}_RATE_LIMIT, ${app}-jobs, ${app}-jobs-dlq, ${app}-files, ${app}-agent-run)`
  )

  const major = Number(process.versions.node.split('.')[0])
  if (major < 26)
    throw new ProvisionError(
      `node ${process.versions.node} — the kit needs Node 26 (nvm install reads .nvmrc)`
    )
  log(`node: v${process.versions.node}`)

  const remote = capture('git', ['remote', 'get-url', 'origin'], ROOT_DIR)
  if (!remote || !/github\.com[:/]/.test(remote))
    throw new ProvisionError(
      remote
        ? `git remote \`origin\` (${remote}) is not on GitHub — the github phase stores the deploy secrets in a GitHub Environment`
        : 'git remote `origin` is not set — create the GitHub repo first, e.g. `gh repo create <owner>/<name> --private --source . --push`'
    )
  log(`git remote: ${remote}`)
  if (capture('gh', ['auth', 'status']) === undefined)
    throw new ProvisionError(
      'gh is not authenticated — run `gh auth login` yourself, then re-run preflight'
    )
  log('gh: authenticated')

  requireTokens(flags, 'preflight')
  log(
    `tokens: ${tokensFor(flags)
      .filter(t => tokenSource(t))
      .map(t => `${t} (${tokenSource(t)?.source})`)
      .join(', ')}`
  )
  offerPluginSecrets()

  const who = await wrangler(['whoami'], { echo: false })
  const accountId = token('CLOUDFLARE_ACCOUNT_ID') as string
  const accountLine = who.stdout.split('\n').find(l => l.includes(accountId))
  const accountName =
    accountLine
      ?.split('│')
      .map(s => s.trim())
      .filter(Boolean)[0] ?? accountId
  if (!accountLine)
    warn(
      `wrangler whoami does not list account ${accountId} — the token may belong to another account`
    )
  log(`cloudflare: ${accountName} (${accountId})`)

  const host = databaseHost(flags)
  let databaseSummary: string
  if (host === 'neon') {
    const neon = new NeonClient(
      token('NEON_API_KEY') as string,
      fetch,
      flags.debug,
      token('NEON_ORG_ID')
    )
    databaseSummary = `neon ${await neon.identify()}`
  } else {
    for (const env of flags.envs) await checkDatabase(env, urlDatabase(env))
    databaseSummary = flags.envs.map(env => `${env} ${urlDatabase(env).host}`).join(', ')
  }
  log(`database: ${databaseSummary}`)

  let resendSummary = 'skipped'
  if (!skipResend(flags)) {
    const resend = new ResendClient(token('RESEND_API_KEY') as string)
    const domains = await resend.listDomains()
    resendSummary = `${domains.length} domain(s)`
    log(`resend: ${resendSummary}`)
  }

  const answers = await collectAnswers(flags)
  log(
    `answers: region=${answers.region} domain=${answers.domain ?? '-'} staging=${answers.hosts.staging} production=${answers.hosts.production} admin=${answers.adminEmails}`
  )

  // Every custom host and the sending domain must be a zone in THIS account, and the token must be
  // able to read its DNS — otherwise `email create` / `urls` / the first deploy fail much later.
  const needed = hostsNeedingZone(answers, skipResend(flags))
  let zoneSummary = `none (${WORKERS_DEV} hosts, email skipped)`
  if (needed.length) {
    const cf = cfClient()
    const zones = new Map<string, { zone: Zone; names: string[] }>()
    for (const name of needed) {
      const zone = await requireZone(cf, name)
      const entry = zones.get(zone.id) ?? { zone, names: [] }
      if (!entry.names.length) await cf.assertDnsRead(zone)
      entry.names.push(name)
      zones.set(zone.id, entry)
    }
    for (const { zone, names } of zones.values())
      log(`zone: ${zone.name} (${zone.id}) — DNS readable; for ${names.join(', ')}`)
    zoneSummary = [...zones.values()].map(({ zone }) => `${zone.name} (${zone.id})`).join(', ')
  }
  verifyLine(
    `preflight ok — app=${app} account=${accountName} database=${databaseSummary} resend=${resendSummary} zone=${zoneSummary}`
  )
}

// ---- 1 / 9. email -------------------------------------------------------------------------

function resendClient(): ResendClient {
  return new ResendClient(requireToken('RESEND_API_KEY'))
}
function cfClient(): CloudflareClient {
  return new CloudflareClient(requireToken('CLOUDFLARE_API_TOKEN'))
}

interface Zone {
  id: string
  name: string
}

/**
 * The zone a host or sending domain lives in: the cache first (an EXACT match on the
 * `zoneCandidates` walk — `notexample.com` never matches `example.com`), then `GET /zones?name=`
 * per candidate; a hit is cached under its real name so `email create` / `urls` never look again.
 */
async function lookupZone(cf: CloudflareClient, name: string): Promise<Zone | undefined> {
  const cached = readCache().cloudflare
  const known: Record<string, string> = { ...(cached?.zones ?? {}) }
  if (cached?.zoneId && cached.zoneName) known[cached.zoneName] ??= cached.zoneId
  const candidates = zoneCandidates(name)
  for (const c of candidates) if (known[c]) return { id: known[c], name: c }
  const zone = await cf.findZoneFor(candidates)
  if (!zone) return undefined
  writeCache({
    cloudflare: {
      zoneId: cached?.zoneId ?? zone.id,
      zoneName: cached?.zoneName ?? zone.name,
      zones: { [zone.name]: zone.id },
    },
  })
  return { id: zone.id, name: zone.name }
}

/** `lookupZone`, failing with the one hint for a domain that is not on the account. */
async function requireZone(cf: CloudflareClient, name: string): Promise<Zone> {
  const zone = await lookupZone(cf, name)
  if (zone) return zone
  if (!(await cf.hasAnyZone()))
    warn(
      'the token sees no zones at all — if the domain IS on this account, CLOUDFLARE_API_TOKEN is missing its Zone scope (Zone: DNS — Edit)'
    )
  throw new ProvisionError(missingZoneHint(apexOf(name)))
}

/** The environment's toml (`[vars] EMAIL_SENDER`, missing = resend). */
function senderFor(env: EnvName): EmailSender {
  return readEmailSender(fs.readFileSync(tomlFor(env), 'utf8'))
}

/** No Resend setup: `--skip-email`, or every environment in scope sends through Cloudflare. */
function skipResend(flags: Flags): boolean {
  return flags.skipEmail || flags.envs.every(env => senderFor(env) === 'cloudflare')
}

/** Under `cloudflare` the check is the binding, so it runs even with `--skip-email`. */
function runsEmailVerify(env: EnvName, flags: Flags): boolean {
  return senderFor(env) === 'cloudflare' || !flags.skipEmail
}

/** `email create|status` set up a Resend domain: refused when no environment in scope uses it. */
function requireResendSender(phase: string, flags: Flags): void {
  if (flags.envs.some(env => senderFor(env) === 'resend')) return
  throw new ProvisionError(
    `${phase}: EMAIL_SENDER = "cloudflare" in ${flags.envs.map(tomlBasename).join(' and ')}, and this phase sets up Resend. Onboard the sending domain in the Cloudflare dashboard instead (docs/DEPLOY.md § Email sender), then \`pnpm provision email verify <env>\``,
    2
  )
}

async function findOrCreateDomain(flags: Flags) {
  const answers = await collectAnswers(flags)
  const domainName = answers.domain
  if (!domainName) throw new ProvisionError('no sending domain — pass --domain', 2)
  const resend = resendClient()
  let domain = (await resend.listDomains()).find(d => d.name === domainName)
  let created = false
  if (!domain) {
    domain = await resend.createDomain(domainName, answers.emailRegion)
    created = true
  }
  const full = await resend.getDomain(domain.id)
  writeCache({ resend: { domainId: full.id, domainName: full.name, region: full.region } })
  return { domain: full, created }
}

async function emailCreate(flags: Flags): Promise<void> {
  heading('email create')
  const { domain, created } = await findOrCreateDomain(flags)
  log(
    `resend domain: ${domain.name} ${created ? 'created' : 'exists'} (status ${domain.status}, region ${domain.region ?? '?'})`
  )
  const records = resendRecordsToDns(domain.records ?? [], domain.name)
  if (!records.length) throw new ProvisionError('Resend returned no DNS records for the domain')

  const cf = cfClient()
  const zone = await requireZone(cf, domain.name)
  log(`cloudflare zone: ${zone.name} (${zone.id})`)

  const counts = { exists: 0, created: 0, updated: 0 }
  for (const rec of records) {
    const outcome = await cf.upsertRecord(zone.id, rec)
    counts[outcome]++
    log(
      `  ${outcome.padEnd(7)} ${rec.type.padEnd(5)} ${rec.name}${rec.priority !== undefined ? ` (priority ${rec.priority})` : ''}`
    )
  }

  const app = readAppName()
  const appName = readTomlString(fs.readFileSync(tomlFor('production'), 'utf8'), 'APP_NAME') ?? app
  const emailFrom = emailFromFor(appName, domain.name)
  for (const env of ENV_NAMES) {
    const changed = patchTomlFile(tomlFor(env), { emailFrom })
    log(`${tomlBasename(env)}: EMAIL_FROM ${changed ? 'set' : 'unchanged'}`)
  }
  verifyLine(
    `email create ok — domain=${domain.name} zone=${zone.name} records=${records.length} (created ${counts.created}, updated ${counts.updated}, existing ${counts.exists}) EMAIL_FROM="${emailFrom}"`
  )
}

async function emailStatus(flags: Flags): Promise<void> {
  heading('email status')
  const { domain } = await findOrCreateDomain(flags)
  const cf = cfClient()
  const zone = await lookupZone(cf, domain.name)
  if (!zone) warn(missingZoneHint(apexOf(domain.name)))
  const records = resendRecordsToDns(domain.records ?? [], domain.name)
  let present = 0
  for (const [i, rec] of records.entries()) {
    const found = zone ? (await cf.listRecords(zone.id, rec.name, rec.type)).length > 0 : false
    if (found) present++
    log(
      `  ${found ? 'present' : 'MISSING'}  ${rec.type.padEnd(5)} ${rec.name}   resend: ${domain.records?.[i]?.status ?? '?'}`
    )
  }
  verifyLine(
    `email status — domain=${domain.name} status=${domain.status} dns=${present}/${records.length} present`
  )
}

/** The deployed Worker offers the magic link; returns its `APP_URL`. */
async function requireMagicLinkMethod(env: EnvName): Promise<string> {
  const appUrl = readTomlString(fs.readFileSync(tomlFor(env), 'utf8'), 'APP_URL') ?? ''
  const methods = await fetchJson(`${appUrl}/auth/methods`)
  if (methods?.magicLink !== true)
    throw new ProvisionError(
      `${appUrl}/auth/methods does not report magicLink — is the Worker deployed?`
    )
  return appUrl
}

/** Under `cloudflare` there is no key to mint: the check is the binding the Worker sends through. */
async function emailVerifyCloudflare(env: EnvName): Promise<void> {
  if (!hasSendEmailBlock(fs.readFileSync(tomlFor(env), 'utf8')))
    throw new ProvisionError(
      `${tomlBasename(env)} sets EMAIL_SENDER = "cloudflare" but declares no [[send_email]] block named EMAIL — add it to BOTH tomls (docs/DEPLOY.md § Email sender) and redeploy`
    )
  const appUrl = await requireMagicLinkMethod(env)
  verifyLine(
    `email verify ${env} ok — EMAIL_SENDER=cloudflare, ${tomlBasename(env)} declares the EMAIL send_email binding, ${appUrl}/auth/methods reports magic link. NOT checked: that this toml is deployed and the sending domain is onboarded — request a magic link to prove delivery (docs/DEPLOY.md § Email sender)`
  )
}

async function emailVerify(env: EnvName, flags: Flags): Promise<void> {
  heading(`email verify ${env}`)
  if (senderFor(env) === 'cloudflare') return emailVerifyCloudflare(env)
  const { domain } = await findOrCreateDomain(flags)
  const resend = resendClient()
  let status = domain.status
  if (status !== 'verified') {
    await resend.verifyDomain(domain.id)
    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      await sleep(15_000)
      status = (await resend.getDomain(domain.id)).status
      log(`  ${domain.name}: ${status}`)
      if (status === 'verified') break
      if (status === 'failed')
        throw new ProvisionError(
          `Resend reports ${domain.name} as failed — run \`pnpm provision email status\``
        )
    }
    if (status !== 'verified')
      throw new ProvisionError(
        `DNS still propagating — Resend reports "${status}" after 10 min; re-run \`pnpm provision email verify ${env}\` later`
      )
  }
  log(`resend domain: ${domain.name} verified`)

  const existing = await listWorkerSecrets(env)
  if (existing.includes('RESEND_API_KEY') && !flags.rotate) {
    log('RESEND_API_KEY already set on the Worker (pass --rotate to mint a new key)')
  } else {
    const key = await resend.createSendingKey(`${readAppName()}-${env}`, domain.id)
    await putWorkerSecret(env, 'RESEND_API_KEY', key.token)
    log(
      `RESEND_API_KEY: minted sending key "${readAppName()}-${env}" (id ${key.id}) and set on the ${env} Worker`
    )
  }

  const appUrl = await requireMagicLinkMethod(env)
  verifyLine(
    `email verify ${env} ok — domain=${domain.name} verified, RESEND_API_KEY set, ${appUrl}/auth/methods reports magic link`
  )
}

// ---- database driver ----------------------------------------------------------------------

/** `--driver`, else the environment's toml (`[vars] DATABASE_DRIVER`, missing = postgres). */
function driverFor(env: EnvName, flags: Flags): DatabaseDriver {
  const toml = readDatabaseDriver(fs.readFileSync(tomlFor(env), 'utf8'))
  return driverForHost(databaseHost(flags), toml, flags.driver)
}

/** Where the databases are (`chooseDatabaseHost`), remembered for the next run. */
function databaseHost(flags: Flags): DatabaseHost {
  const cache = readCache()
  const host = chooseDatabaseHost({
    flag: flags.database,
    cached: cache.databaseHost,
    neonProject: Boolean(cache.neon?.projectId),
    urlSet: Object.values(URL_TOKENS).some(name => token(name)),
    hyperdrive: ENV_NAMES.some(env => hyperdriveIdFor(env)),
  })
  if (cache.databaseHost !== host) writeCache({ databaseHost: host })
  return host
}

/**
 * Write the driver into BOTH tomls. Both, because the parity test wants a `[[hyperdrive]]` block in
 * both files or neither — the same reason plugin declarations go into both (below). A `postgres`
 * switch adds the block with each environment's `<HYPERDRIVE[_STAGING]_ID>` placeholder, which
 * `cf-provision.sh --apply` then fills for the environment being provisioned; `neon` removes it.
 */
function applyDriver(driver: DatabaseDriver): void {
  // `.dev.vars`, else its example (the app's own names), else the kit's default.
  const fromFile = (name: string) => {
    const file = path.join(WEB_DIR, name)
    return (
      (fs.existsSync(file) &&
        /^DATABASE_URL=(.+)$/m.exec(fs.readFileSync(file, 'utf8'))?.[1]?.trim()) ||
      null
    )
  }
  const local =
    fromFile('.dev.vars') ?? fromFile('.dev.vars.example') ?? DEFAULT_LOCAL_CONNECTION_STRING
  for (const env of ENV_NAMES) {
    const changed = patchTomlFile(tomlFor(env), {
      databaseDriver: driver,
      hyperdriveBlock: { id: hyperdrivePlaceholder(env), localConnectionString: local },
    })
    log(`${tomlBasename(env)}: DATABASE_DRIVER = "${driver}" ${changed ? 'written' : 'unchanged'}`)
  }
}

/**
 * Put the `DATABASE_URL` Worker secret a `neon` Worker reads — the POOLED form of the branch URL
 * (many short-lived Worker connections share Neon's pooler; DDL and CI keep the direct host). Over
 * stdin, never printed. `force` re-puts an existing one (a rotated password).
 */
async function ensureWorkerDatabaseUrl(
  env: EnvName,
  url: string,
  opts: { force: boolean; say?: (s: string) => void }
): Promise<boolean> {
  const say = opts.say ?? log
  const existing = await listWorkerSecrets(env)
  if (existing.includes('DATABASE_URL') && !opts.force) {
    say(`  ${env}: DATABASE_URL already set on the Worker (pass --rotate to re-put it)`)
    return false
  }
  await putWorkerSecret(env, 'DATABASE_URL', toPooledNeonUrl(url))
  say(`  ${env}: DATABASE_URL (pooled Neon URI) set on the Worker`)
  return true
}

// ---- 2. neon ------------------------------------------------------------------------------

/** One environment's database, wherever it is hosted. */
interface EnvDatabase {
  host: string
  /** The DIRECT connection string, in memory only. */
  url: string
}

interface NeonBranchInfo extends EnvDatabase {
  branchId: string
  /** The project's Neon region (`aws-eu-west-2`): every branch lives in it. */
  regionId: string
}

/** The environment's database: what every later phase migrates, stores in GitHub or gives Hyperdrive. */
async function databaseFor(env: EnvName, flags: Flags): Promise<EnvDatabase> {
  if (databaseHost(flags) === 'neon') return (await resolveNeon(flags, { quiet: true }))[env]
  return urlDatabase(env)
}

/** `--database url`: the person's own connection string. */
function urlDatabase(env: EnvName): EnvDatabase {
  const read = (e: EnvName) => readDirectUrl(URL_TOKENS[e], requireToken(URL_TOKENS[e]))
  const url = read(env)
  const other = env === 'staging' ? 'production' : 'staging'
  if (token(URL_TOKENS[other]) && sameDatabase(url, read(other)))
    throw new ProvisionError(
      `${URL_TOKENS.staging} and ${URL_TOKENS.production} name one database: each environment needs its own`,
      2
    )
  return { url, host: new URL(url).hostname }
}

/** Connects and refuses a database the kit cannot run on, naming everything it lacks. */
async function checkDatabase(env: EnvName, database: EnvDatabase, flags?: Flags): Promise<void> {
  const scriptEnv = flags && databaseHost(flags) === 'neon' ? process.env : POSTGRES_ENV
  await waitForSelectOne(database.url, env, scriptEnv)
  const sql = openScriptSql(database.url, scriptEnv, { connectTimeout: 20 })
  try {
    const [facts] = await sql.query<DatabaseFacts>(DATABASE_FACTS_SQL, [APP_ROLE])
    const problems = facts ? databaseProblems(facts) : ['it answered nothing']
    if (problems.length)
      throw new ProvisionError(
        `the ${env} database (${database.host}) cannot run this app:\n  ${problems.join('\n  ')}`
      )
  } finally {
    await sql.end()
  }
  log(`  ${env}: host=${database.host} SELECT 1 ok, extensions and roles ok`)
}

/** A database that is not Neon's is reached over TCP, whatever driver the operator's shell names. */
const POSTGRES_ENV = { DATABASE_DRIVER: 'postgres' }

let neonMemo: Promise<Record<EnvName, NeonBranchInfo>> | undefined

/**
 * Resolved ONCE per process: `cloudflare`, `migrate` and `github` all need the URLs, and a
 * `--rotate` must reset each password exactly once (only `neonPhase` passes `rotate`), or the
 * Hyperdrive created a moment earlier would hold a stale password.
 */
function resolveNeon(
  flags: Flags,
  opts: { quiet?: boolean; rotate?: boolean } = {}
): Promise<Record<EnvName, NeonBranchInfo>> {
  neonMemo ??= resolveNeonUncached(flags, opts)
  return neonMemo
}

async function resolveNeonUncached(
  flags: Flags,
  opts: { quiet?: boolean; rotate?: boolean }
): Promise<Record<EnvName, NeonBranchInfo>> {
  const say = opts.quiet ? () => {} : log
  const rotate = opts.rotate ?? false
  const neon = new NeonClient(
    requireToken('NEON_API_KEY'),
    fetch,
    flags.debug,
    token('NEON_ORG_ID')
  )
  const answers = await collectAnswers(flags)
  const app = readAppName()
  const cache = readCache()

  const found = await neon.findProject(app)
  let createdProject = false
  let project: { id: string; name: string; region_id: string }
  if (found) project = found
  else {
    say(`neon project: creating "${app}" in ${answers.region} (pg 17)…`)
    project = await neon.createProject(app, answers.region)
    createdProject = true
  }
  say(
    `neon project: ${project.name} (${project.id}) ${createdProject ? 'created' : 'exists'} region=${project.region_id}`
  )

  const branches = await neon.listBranches(project.id)
  const main = branches.find(b => b.default || b.primary) ?? branches[0]
  if (!main) throw new ProvisionError('the Neon project has no default branch')
  let stagingBranch = branches.find(b => b.name === 'staging')
  let createdStaging = false
  if (!stagingBranch) {
    say('neon branch: creating "staging" from the default branch…')
    stagingBranch = await neon.createBranch(project.id, 'staging', main.id)
    createdStaging = true
  }
  say(
    `neon branches: production=${main.name} (${main.id}) staging=${stagingBranch.name} (${stagingBranch.id}) ${createdStaging ? 'created' : 'exists'}`
  )

  const out = {} as Record<EnvName, NeonBranchInfo>
  const hosts: Partial<Record<EnvName, string>> = {}
  const rotated: EnvName[] = []
  let dbName = cache.neon?.database
  let roleName = cache.neon?.role
  for (const [env, branch, fresh] of [
    ['production', main, createdProject],
    ['staging', stagingBranch, createdStaging || createdProject],
  ] as const) {
    const endpoint = pickEndpoint(await neon.listEndpoints(project.id, branch.id))
    const db = pickDatabase(await neon.listDatabases(project.id, branch.id))
    const role = pickRole(await neon.listRoles(project.id, branch.id), db.owner_name)
    dbName = db.name
    roleName = role
    // A reset after Neon's 412 syncs like a rotation, quiet callers included: the deployed Worker
    // or Hyperdrive would otherwise keep a password that no longer works.
    const { password, reset, reason } = await branchPassword(neon, {
      projectId: project.id,
      branchId: branch.id,
      role,
      fresh,
      rotate,
      onUnstored: () =>
        warn(
          `Neon does not store passwords for this project — resetting the ${role} password on ${env}`
        ),
    })
    if (reason === 'set' || reason === 'rotated')
      say(`  ${env}: password ${reason} for role ${role}`)
    if (reset) rotated.push(env)
    const url = buildConnectionUrl({ role, password, host: endpoint.host, database: db.name })
    await waitForSelectOne(url, env)
    hosts[env] = endpoint.host
    out[env] = { branchId: branch.id, host: endpoint.host, regionId: project.region_id, url }
    say(`  ${env}: host=${endpoint.host} db=${db.name} role=${role} SELECT 1 ok`)
  }
  writeCache({
    neon: {
      projectId: project.id,
      branches: { production: main.id, staging: stagingBranch.id },
      hosts,
      database: dbName,
      role: roleName,
    },
  })
  // Printed even for a quiet caller: a deployed credential changing is never a detail.
  for (const env of rotated) {
    if (driverFor(env, flags) === 'neon') await syncWorkerDatabaseUrl(env, out[env].url, log)
    else await syncHyperdrivePassword(env, out[env].url, log)
  }
  return out
}

/**
 * The `neon` twin of `syncHyperdrivePassword`: after a password reset, a Worker that ALREADY holds
 * `DATABASE_URL` must get the new one, or it keeps the dead password until someone notices 500s.
 * A Worker without it (never deployed, or not yet through `secrets`) is left for `secrets <env>`.
 */
async function syncWorkerDatabaseUrl(env: EnvName, url: string, say: (s: string) => void) {
  if (!(await listWorkerSecrets(env)).includes('DATABASE_URL')) return
  await ensureWorkerDatabaseUrl(env, url, { force: true, say })
}

/** After a password reset an EXISTING Hyperdrive config (reused by name) must learn the new credential. */
async function syncHyperdrivePassword(env: EnvName, url: string, say: (s: string) => void) {
  const id = hyperdriveIdFor(env)
  if (!id) return
  // Same caveat as cf-provision.sh: the URL is an argv of this one wrangler process; output is redacted.
  await wrangler(
    ['hyperdrive', 'update', id, `--connection-string=${url}`, ...wranglerConfigArgs(env)],
    { echo: false }
  )
  say(`  ${env}: Hyperdrive ${id} updated with the rotated password`)
}

function hyperdriveIdFor(env: EnvName): string | undefined {
  const m = /binding = "HYPERDRIVE"\n(?:[^\n]*\n)*?id = "([0-9a-f]{32})"/.exec(
    fs.readFileSync(tomlFor(env), 'utf8')
  )
  return m?.[1]
}

/** Neon computes scale to zero; the first connection can take a few seconds to wake one. */
async function waitForSelectOne(
  url: string,
  label: string,
  env: { readonly [key: string]: string | undefined } = process.env,
  attempts = 10
): Promise<void> {
  for (let i = 1; i <= attempts; i++) {
    // The operator's own DATABASE_DRIVER decides the transport: postgres.js over TCP, or a Neon
    // WebSocket pool from a sandbox with no TCP out (packages/kit-tools/src/database/internal/sql.ts).
    const sql = openScriptSql(url, env, { connectTimeout: 20 })
    try {
      await sql.query('SELECT 1')
      return
    } catch (err) {
      if (i === attempts)
        throw new ProvisionError(
          `${label}: SELECT 1 failed after ${attempts} attempts: ${redact(String(err))}`
        )
      if (i === 1) log(`  ${label}: waiting for the compute to wake…`)
      await sleep(4000)
    } finally {
      await sql.end()
    }
  }
}

/** The databases exist, answer and can run the app; the tomls learn their region. */
async function databasePhase(flags: Flags): Promise<void> {
  if (databaseHost(flags) === 'neon') return neonPhase(flags)
  heading('database')
  const { region } = await collectAnswers(flags)
  const hosts: string[] = []
  for (const env of flags.envs) {
    const database = urlDatabase(env)
    await checkDatabase(env, database)
    hosts.push(`${env}=${database.host}`)
    // The password is the person's to change; the Hyperdrive config is told of the new one here.
    if (flags.rotate) await syncHyperdrivePassword(env, database.url, log)
  }
  applyPlacementRegion(region)
  // Only an AWS name says which jurisdiction it implies, and storage never changes its own.
  if (placementRegionOf(region)) applyDataJurisdiction(region)
  else
    warn(
      `jurisdiction: set DATA_JURISDICTION in both tomls yourself before \`cloudflare\` creates storage (docs/DEPLOY.md § Data residency)`
    )
  verifyLine(`database ok — ${hosts.join(' ')} (each answers and can run the app)`)
}

async function neonPhase(flags: Flags): Promise<void> {
  heading('neon')
  const info = await resolveNeon(flags, { rotate: flags.rotate })
  for (const env of ENV_NAMES) await checkDatabase(env, info[env], flags)
  applyPlacementRegion(info.production.regionId)
  applyDataJurisdiction(info.production.regionId)
  verifyLine(
    `neon ok — production=${info.production.host} staging=${info.staging.host} (SELECT 1 on both)`
  )
}

/** Both tomls place requests in the database's region (docs/DEPLOY.md § Topology). */
function applyPlacementRegion(regionId: string): void {
  const region = placementRegionOf(regionId)
  if (!region) {
    warn(
      `placement: database region ${regionId} is not an AWS one, so its placement region is not known; [placement] is left as it is — write the hint by hand in both tomls (docs/DEPLOY.md § Topology)`
    )
    return
  }
  for (const env of ENV_NAMES) {
    if (patchTomlFile(tomlFor(env), { placementRegion: region }))
      log(`  ${env}: [placement] region = "${region}" (requests run in the database's region)`)
  }
}

/**
 * Both tomls name the jurisdiction the database's region implies (`DATA_JURISDICTION`, and the
 * `jurisdiction` of every `[[r2_buckets]]` block), so the cloudflare phase creates the buckets and
 * the KV namespace in it. Never over storage already created elsewhere (`planDataJurisdiction`).
 */
function applyDataJurisdiction(regionId: string): void {
  const target = dataJurisdictionOf(regionId) ?? ''
  const plan = planDataJurisdiction(
    target,
    ENV_NAMES.map(env => fs.readFileSync(tomlFor(env), 'utf8'))
  )
  if ('keep' in plan) {
    warn(
      `jurisdiction: database region ${regionId} means DATA_JURISDICTION = "${target}", but this app's storage was created with "${plan.keep}" and a bucket or namespace never changes jurisdiction; DATA_JURISDICTION is left as it is — move the storage first (docs/DEPLOY.md § Moving an existing app into a jurisdiction)`
    )
    return
  }
  for (const env of ENV_NAMES) {
    if (patchTomlFile(tomlFor(env), { dataJurisdiction: plan.write }))
      log(
        `  ${env}: DATA_JURISDICTION = "${plan.write}"${plan.write ? ' (R2, KV and the notifications hub rest in it)' : ' (no jurisdiction)'}`
      )
  }
}

// ---- 3. cloudflare ------------------------------------------------------------------------

function bothProvisioned(): boolean {
  return ENV_NAMES.every(
    env => tomlPlaceholders(fs.readFileSync(tomlFor(env), 'utf8')).length === 0
  )
}

async function parityTest(provisioned: boolean): Promise<void> {
  await run('pnpm', ['test:config'], {
    cwd: WEB_DIR,
    env: provisioned ? { REQUIRE_PROVISIONED: '1' } : {},
  })
}

/**
 * What every installed plugin declares that this account has to know about, and the public sites of
 * the app's own domains.
 * Read once per phase; a checkout with no plugins returns `[]` and every branch below is a no-op,
 * which is why none of them is conditional on "is this the kit".
 */
function installedPluginResources(): PluginResources[] {
  const { manifest } = readManifest(ROOT_DIR)
  return [
    ...readPluginResources(ROOT_DIR, manifest?.surfaces ?? []),
    ...domainSiteResources(ROOT_DIR),
  ]
}

/**
 * Write a plugin's DECLARATIONS into BOTH tomls before anything is created.
 *
 * Both, and before, for one reason each. Both, because the parity test compares binding names,
 * `[vars]` KEYS, crons and `run_worker_first` across the two files on every `pnpm test` — patching
 * only the environment being provisioned would leave the ordinary gate red until somebody
 * remembered to run the other one. Before, because `cf-provision.sh --apply` patches an id INTO an
 * existing block: the block has to be there first, carrying the `<PLACEHOLDER>` that
 * `REQUIRE_PROVISIONED=1` then refuses until both environments are done — exactly how the app's own
 * `<HYPERDRIVE_ID>` behaves.
 */
/**
 * Every Worker secret beyond the kit's own: each installed plugin's (`plugin.json` `vars` with
 * `secret: true`), then the app's and its domains' (`.rocketflare.json` `secrets`,
 * `../src/provision/app-secrets.mjs`). `by` says who declares it, for the line beside the
 * name; `required` only an app declaration sets. A name the kit or a plugin already declares is
 * refused, as is one that is a `[vars]` key: a secret never goes in a toml.
 */
function declaredSecrets(): Array<{
  key: string
  by: string
  required: boolean
  description?: string
}> {
  const pluginSecrets = installedPluginResources().flatMap(p =>
    p.vars.filter(v => v.secret).map(v => ({ plugin: p.id, key: v.key }))
  )
  const app = readAppSecrets(ROOT_DIR)
  const tomlVarKeys = ENV_NAMES.flatMap(env => {
    const vars = parseToml(fs.readFileSync(tomlFor(env), 'utf8')).vars
    return vars && typeof vars === 'object' ? Object.keys(vars) : []
  })
  // A kit name, a provisioning token or (unless the app allows it by name) a well-known
  // credential is refused before anything is put: its value would be read by that name.
  const issues = declaredSecretProblems({
    pluginSecrets,
    appSecrets: app,
    tomlVarKeys,
    allowed: readAllowedSecretNames(ROOT_DIR),
    domainIds: appDomainIds(ROOT_DIR),
  })
  if (issues.length) throw new ProvisionError(issues.join('\n'))
  const out: Array<{ key: string; by: string; required: boolean; description?: string }> =
    pluginSecrets.map(s => ({ key: s.key, by: `${s.plugin} plugin`, required: false }))
  for (const s of app)
    out.push({
      key: s.name,
      by: appSecretOwner(s),
      required: s.required,
      description: s.description,
    })
  return out
}

/**
 * Say which plugin secrets are set, and give each unset one a blank line in the token file, so
 * the person filling it in sees every key `secrets <env>` will look for. Only absent keys are
 * appended; nothing already in the file changes.
 */
function offerPluginSecrets(): void {
  const secrets = declaredSecrets()
  if (secrets.length === 0) return
  const unset = secrets.filter(s => !declaredSecretValue(s.key))
  log(
    `declared secrets: ${secrets.map(s => `${s.key} (${s.by}) ${declaredSecretValue(s.key) ? 'set' : 'UNSET'}`).join(', ')}`
  )
  if (unset.length === 0 || !fs.existsSync(TOKEN_FILE)) return
  const text = fs.readFileSync(TOKEN_FILE, 'utf8')
  const present = parseEnvFile(text)
  const absent = unset.filter(s => !(s.key in present))
  if (absent.length === 0) return
  const lines = absent.map(
    s =>
      `# ${s.by} — Worker secret${s.description ? ` (${s.description})` : ''}, copied by \`pnpm provision secrets <env>\`\n${s.key}=`
  )
  fs.writeFileSync(TOKEN_FILE, `${text.replace(/\n*$/, '\n')}${lines.join('\n')}\n`, {
    mode: 0o600,
  })
  warn(
    `${absent.map(s => s.key).join(', ')} added blank to ${TOKEN_FILE_LABEL} — fill them in before \`secrets <env>\` (a plugin's README, or the app's \`.rocketflare.json\` \`secrets\`, says what each is for and what breaks without it)`
  )
}

function applyPluginDeclarations(app: string, plugins: PluginResources[]): void {
  if (plugins.length === 0) return
  const { crons, apiPrefixes } = pluginDeclarations(plugins)
  for (const env of ENV_NAMES) {
    const changed = patchTomlFile(tomlFor(env), {
      bindings: pluginBindingBlocks(app, plugins, env),
      // A Durable Object class needs a `[[migrations]]` entry or `wrangler deploy` refuses the
      // whole script, so the tag goes in with the block. Append-only and never renumbered: it is
      // the record of what this Worker has already told Cloudflare.
      migrations: pluginMigrationBlocks(plugins),
      crons,
      workerFirstPrefixes: apiPrefixes,
      // `plugin add` already wrote this; here for a toml reset or a release that adopted it later.
      workerFirstAll: plugins.some(p => p.publicSites),
      // A secret is a Worker secret (`provision secrets <env>`), never a [vars] key.
      vars: pluginTomlVars(plugins),
    })
    log(`${tomlBasename(env)}: plugin declarations ${changed ? 'written' : 'unchanged'}`)
  }
}

/**
 * Offline: every installed plugin's binding blocks (placeholder ids), migration tags, crons,
 * route prefixes and non-secret vars into both tomls — exactly what `cloudflare <env>` writes
 * before it creates anything. `plugin add` runs it, so a plugin's bindings exist for `pnpm dev`
 * (local KV / R2 need only the block) and provisioning later fills the ids in place.
 */
async function declarationsPhase(): Promise<void> {
  heading('declarations')
  const plugins = installedPluginResources()
  applyPluginDeclarations(readAppName(), plugins)
  verifyLine(
    `declarations ok — ${plugins.length} plugin(s): ${plugins.map(p => p.id).join(', ') || '-'}; both tomls (ids stay placeholders until \`cloudflare <env>\`)`
  )
}

async function cloudflarePhase(env: EnvName, flags: Flags): Promise<void> {
  heading(`cloudflare ${env}`)
  const driver = driverFor(env, flags)
  if (flags.driver || databaseHost(flags) !== 'neon') applyDriver(driver)
  const database = await databaseFor(env, flags)
  const app = readAppName()
  const plugins = installedPluginResources()
  const resources = pluginResourceList(app, plugins, env)
  if (resources.length)
    log(
      `plugins: ${plugins.map(p => p.id).join(', ')} → ${resources.map(r => `${r.binding}=${r.name}`).join(', ')}`
    )
  applyPluginDeclarations(app, plugins)
  // The URL travels in the child's environment; under postgres cf-provision.sh hands it to
  // `wrangler hyperdrive create --connection-string=` (an argv of that one process) and redacts its
  // output; under neon it is not passed at all (the Worker gets it from `secrets <env>`).
  // PLUGIN_RESOURCES travels the same way and holds nothing secret — names and binding names only.
  await run(
    'bash',
    [
      '../../packages/kit-tools/bin/cf-provision.sh',
      env,
      '--apply',
      ...(flags.force ? ['--force'] : []),
    ],
    {
      cwd: WEB_DIR,
      env: {
        DATABASE_DRIVER: driver,
        ...(driver === 'postgres' ? { DIRECT_DATABASE_URL: database.url } : {}),
        CLOUDFLARE_API_TOKEN: token('CLOUDFLARE_API_TOKEN'),
        CLOUDFLARE_ACCOUNT_ID: token('CLOUDFLARE_ACCOUNT_ID'),
        ...(resources.length ? { PLUGIN_RESOURCES: JSON.stringify(resources) } : {}),
      },
    }
  )
  const left = tomlPlaceholders(fs.readFileSync(tomlFor(env), 'utf8'))
  if (left.length) throw new ProvisionError(`${tomlBasename(env)} still has ${left.join(', ')}`)
  await configureDirectUploads(env)
  await run(
    'git',
    ['diff', '--stat', '--', 'apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml'],
    { cwd: ROOT_DIR }
  )
  if (bothProvisioned()) {
    await parityTest(true)
    verifyLine(
      `cloudflare ${env} ok — ${tomlBasename(env)} patched (DATABASE_DRIVER=${driver}); REQUIRE_PROVISIONED=1 parity test passed for both tomls`
    )
  } else {
    const other = env === 'staging' ? 'production' : 'staging'
    verifyLine(
      `cloudflare ${env} ok — ${tomlBasename(env)} patched (DATABASE_DRIVER=${driver}); run \`pnpm provision cloudflare ${other}\` and the provisioned parity test runs then`
    )
  }
}

/**
 * Direct uploads: the vars the Worker presigns with, and on every bucket of the toml a CORS rule
 * letting the app's origin `PUT` with the signed headers. Idempotent (a set var is rewritten only
 * when it differs; the CORS policy is replaced whole). The key pair is `secrets <env>`'s.
 */
async function configureDirectUploads(env: EnvName): Promise<void> {
  const text = fs.readFileSync(tomlFor(env), 'utf8')
  const vars = uploadVars(text, requireToken('CLOUDFLARE_ACCOUNT_ID'))
  if (patchTomlFile(tomlFor(env), { setVars: vars })) {
    log(`${tomlBasename(env)}: ${Object.keys(vars).join(', ')} written`)
  }
  const appUrl = readTomlString(text, 'APP_URL')
  if (!appUrl)
    throw new ProvisionError(`${tomlBasename(env)} has no APP_URL for the upload CORS rule`)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-cors-'))
  const file = path.join(dir, 'cors.json')
  try {
    fs.writeFileSync(file, JSON.stringify(uploadCorsPolicy(appUrl)))
    for (const { bucketName, jurisdiction } of r2BucketBlocks(text)) {
      await wrangler([
        'r2',
        'bucket',
        'cors',
        'set',
        bucketName,
        '--file',
        file,
        '--force',
        ...(jurisdiction ? ['--jurisdiction', jurisdiction] : []),
      ])
      log(`r2 ${bucketName}: CORS allows PUT from ${new URL(appUrl).origin}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---- 4. migrate ---------------------------------------------------------------------------

function journalCount(): number {
  const journal = JSON.parse(
    fs.readFileSync(path.join(WEB_DIR, 'migrations/meta/_journal.json'), 'utf8')
  )
  return (journal.entries ?? []).length
}

async function migratePhase(env: EnvName, flags: Flags): Promise<void> {
  heading(`migrate ${env}`)
  const database = await databaseFor(env, flags)
  const driverEnv = databaseHost(flags) === 'neon' ? {} : POSTGRES_ENV
  await run('pnpm', ['db:migrate:ci'], {
    cwd: WEB_DIR,
    env: { ...driverEnv, DATABASE_URL: database.url },
  })
  const sql = openScriptSql(database.url, { ...process.env, ...driverEnv }, { connectTimeout: 20 })
  let applied = 0
  try {
    const [row] = await sql.query<{ n: string }>(
      'SELECT count(*) AS n FROM drizzle.__drizzle_migrations'
    )
    applied = Number(row?.n ?? 0)
  } finally {
    await sql.end()
  }
  const expected = journalCount()
  if (applied !== expected)
    throw new ProvisionError(
      `migrate ${env}: ${applied} applied but the journal has ${expected} entries`
    )
  verifyLine(`migrate ${env} ok — ${applied}/${expected} migrations applied on ${database.host}`)
}

// ---- 5. github ----------------------------------------------------------------------------

function repoSlug(): string {
  const remote = capture('git', ['remote', 'get-url', 'origin'], ROOT_DIR) ?? ''
  const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote)
  if (!m) throw new ProvisionError(`origin "${remote}" is not a GitHub remote`)
  return `${m[1]}/${m[2]}`
}

async function githubPhase(env: EnvName, flags: Flags): Promise<void> {
  heading(`github ${env}`)
  const database = await databaseFor(env, flags)
  const repo = repoSlug()
  await run('gh', ['api', '-X', 'PUT', `repos/${repo}/environments/${env}`, '--silent'], {
    cwd: ROOT_DIR,
    echo: false,
  })
  log(`github environment: ${repo} / ${env}`)
  const secrets: Record<string, string> = {
    DATABASE_URL: database.url,
    CLOUDFLARE_API_TOKEN: token('CLOUDFLARE_API_TOKEN') as string,
    CLOUDFLARE_ACCOUNT_ID: token('CLOUDFLARE_ACCOUNT_ID') as string,
  }
  for (const [name, value] of Object.entries(secrets)) {
    await run('gh', ['secret', 'set', name, '-e', env, '-R', repo], {
      cwd: ROOT_DIR,
      stdin: value,
      echo: false,
    })
    log(`  set ${name}`)
  }
  const list = await run('gh', ['secret', 'list', '-e', env, '-R', repo, '--json', 'name'], {
    cwd: ROOT_DIR,
    echo: false,
  })
  const names = (JSON.parse(list.stdout) as { name: string }[]).map(s => s.name)
  const missing = Object.keys(secrets).filter(n => !names.includes(n))
  if (missing.length)
    throw new ProvisionError(`github ${env}: secrets missing after set: ${missing.join(', ')}`)
  verifyLine(
    `github ${env} ok — environment ${env} on ${repo} has ${Object.keys(secrets).join(', ')}`
  )
}

// ---- 6. urls ------------------------------------------------------------------------------

/**
 * A public-site plugin's hosts var for one environment: the flag, else the toml's value, else (TTY)
 * a question. Left empty, the site is dormant in that environment — said out loud, since a site
 * that works locally and answers nothing deployed is the surprise this prevents.
 */
async function writeSiteHostsVar(
  env: EnvName,
  flags: Flags,
  plugins: PluginResources[]
): Promise<void> {
  for (const plugin of plugins) {
    const key = plugin.publicSites?.hostsVar
    if (!key) continue
    const current = readTomlString(fs.readFileSync(tomlFor(env), 'utf8'), key) ?? ''
    let value = flags.siteHosts[env] ?? current
    if (!value && process.stdin.isTTY)
      value = await ask(
        `${env}: public hosts for the ${plugin.id} plugin's sites, as ${key} (e.g. www.example.com=www), or blank for none`,
        ''
      )
    if (!value) {
      warn(
        `${tomlBasename(env)}: ${key} is empty — the ${plugin.id} plugin serves no public site in ${env}; pass --${env}-site-hosts to route one`
      )
      continue
    }
    const { invalid } = parseHostsVar(value)
    if (invalid.length > 0)
      throw new ProvisionError(`--${env}-site-hosts: invalid host(s) ${invalid.join(', ')}`, 2)
    if (value !== current) {
      patchTomlFile(tomlFor(env), { setVars: { [key]: value } })
      log(`${tomlBasename(env)}: ${key} = "${value}"`)
    }
  }
}

async function urlsPhase(flags: Flags): Promise<void> {
  heading('urls')
  const answers = await collectAnswers(flags)
  const urls: Record<EnvName, string> = { staging: '', production: '' }
  const zoneNote: Partial<Record<EnvName, string>> = {}
  const plugins = installedPluginResources()
  for (const env of flags.envs) {
    const host = answers.hosts[env]
    await writeSiteHostsVar(env, flags, plugins)
    const text = fs.readFileSync(tomlFor(env), 'utf8')
    const siteHosts = siteHostsFromToml(plugins, text)
    const workerName = readTomlString(text, 'name') ?? readAppName()
    if (host === WORKERS_DEV) {
      // An active `routes` line turns wrangler's workers.dev default off, which would take the app
      // down at the only address it has.
      if (siteHosts.length > 0)
        throw new ProvisionError(
          `${tomlBasename(env)}: ${siteHosts.join(', ')} need routes, and the app is on workers.dev — give the app a custom host first (docs/DEPLOY.md § Zone, DNS and multiple hosts)`
        )
      let sub = readCache().cloudflare?.workersSubdomain
      if (!sub) {
        sub = await cfClient().workersSubdomain(requireToken('CLOUDFLARE_ACCOUNT_ID'))
        writeCache({ cloudflare: { workersSubdomain: sub } })
      }
      urls[env] = `https://${workerName}.${sub}.workers.dev`
      patchTomlFile(tomlFor(env), {
        appUrl: urls[env],
        workersDevComment:
          "workers_dev = true is wrangler's default while `routes` stays commented, so this Worker is\n" +
          `served at ${urls[env]} (note added by \`pnpm provision urls\`).`,
      })
    } else {
      // The route is created by `wrangler deploy` in this zone — prove it exists now.
      const cf = cfClient()
      const zone = await requireZone(cf, host)
      // Each site host may sit on a zone of its own, and it has to be in this account.
      const zones: Record<string, Zone> = { [host]: zone }
      for (const siteHost of siteHosts) zones[siteHost] = await requireZone(cf, siteHost)
      urls[env] = `https://${host}`
      // The app alone stays a custom domain (wrangler makes its DNS record and certificate). With
      // site hosts beside it, every host is a zone route over a proxied record instead: one Worker
      // on several custom domains answers a browser that reuses one host's connection for another
      // with a bare 403 (docs/DEPLOY.md § Zone, DNS and multiple hosts).
      const zoned = siteHosts.length > 0
      patchTomlFile(tomlFor(env), {
        appUrl: urls[env],
        routeHost: host,
        siteRouteHosts: siteHosts,
        ...(zoned
          ? { routeZones: Object.fromEntries(Object.entries(zones).map(([h, z]) => [h, z.name])) }
          : {}),
      })
      const records: string[] = []
      if (zoned)
        for (const [h, z] of Object.entries(zones))
          records.push(`${h} ${await cf.ensureRouteRecord(z.id, h)}`)
      zoneNote[env] =
        ` routes=[${[host, ...siteHosts].join(', ')}] zone=${zone.name}` +
        (zoned ? ` (zone routes; dns: ${records.join(', ')})` : '')
    }
    log(`${tomlBasename(env)}: APP_URL=${urls[env]}${zoneNote[env] ?? ''}`)
  }
  const provisioned = bothProvisioned()
  await parityTest(provisioned)
  verifyLine(
    `urls ok — ${flags.envs.map(env => `${env}=${urls[env]}`).join(' ')}; parity test passed${provisioned ? ' (provisioned)' : ''}`
  )
}

// ---- 7. deploy ----------------------------------------------------------------------------

async function fetchJson(url: string, attempts = 6): Promise<any> {
  let last: any
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } })
      const body = await res.json().catch(() => ({}))
      last = { status: res.status, body }
      if (res.ok) return body
      if (res.status === 503) return { ...(body as object), __status: 503 }
    } catch (err) {
      last = err
    }
    if (i < attempts) await sleep(5000)
  }
  throw new ProvisionError(
    `${url}: ${redact(typeof last === 'string' ? last : JSON.stringify(last))}`
  )
}

async function deployPhase(env: EnvName, flags: Flags): Promise<void> {
  heading(`deploy ${env}`)
  const driver = driverFor(env, flags)
  const appUrl = readTomlString(fs.readFileSync(tomlFor(env), 'utf8'), 'APP_URL')
  if (!appUrl) throw new ProvisionError(`${tomlBasename(env)} has no APP_URL`)
  // `run`: a bare `pnpm deploy` is pnpm's own command (it copies a workspace package) and
  // deploys nothing.
  await run('pnpm', ['run', env === 'staging' ? 'deploy:staging' : 'deploy'], {
    cwd: WEB_DIR,
    env: {
      CLOUDFLARE_API_TOKEN: token('CLOUDFLARE_API_TOKEN'),
      CLOUDFLARE_ACCOUNT_ID: token('CLOUDFLARE_ACCOUNT_ID'),
    },
  })
  const list = await wrangler(['deployments', 'list', '--json', ...wranglerConfigArgs(env)], {
    echo: false,
  })
  const deployments = JSON.parse(list.stdout.slice(list.stdout.indexOf('['))) as any[]
  log(`deployments: ${deployments.length} listed`)
  // A `neon` Worker fails `loadConfig` until it holds DATABASE_URL, and a secret can only be put on
  // a Worker that exists — so the first deploy is followed straight away by the secret, before the
  // health checks below (which retry while the new version rolls out).
  if (driver === 'neon') {
    const info = await resolveNeon(flags, { quiet: true })
    await ensureWorkerDatabaseUrl(env, info[env].url, { force: false })
  }
  const health = await fetchJson(`${appUrl}/api/health`)
  if (health?.status !== 'ok')
    throw new ProvisionError(`${appUrl}/api/health → ${JSON.stringify(health)}`)
  const ready = await fetchJson(`${appUrl}/api/ready`)
  if (ready?.__status === 503 || ready?.status !== 'ready')
    throw new ProvisionError(
      driver === 'neon'
        ? `${appUrl}/api/ready → ${JSON.stringify(ready)} — the Worker cannot reach Neon (DATABASE_DRIVER=neon): check its DATABASE_URL secret is the POOLED Neon URI with sslmode=require and a live password (\`pnpm provision secrets ${env} --rotate\` re-puts it)`
        : `${appUrl}/api/ready → ${JSON.stringify(ready)} — the Worker cannot reach Postgres through Hyperdrive (DATABASE_DRIVER=postgres): check the Hyperdrive config points at the DIRECT host with sslmode=require (pnpm provision cloudflare ${env} --force after fixing)`
    )
  verifyLine(
    `deploy ${env} ok — ${appUrl}/api/health ok (version ${health.version}), /api/ready ok (DATABASE_DRIVER=${driver}), deployments listed`
  )
}

// ---- 8. secrets ---------------------------------------------------------------------------

async function secretsPhase(env: EnvName, flags: Flags): Promise<void> {
  heading(`secrets ${env}`)
  const existing = await listWorkerSecrets(env)
  const set: string[] = []
  const skipped: string[] = []
  if (!existing.includes('OAUTH_ENCRYPTION_KEY') || flags.rotate) {
    if (existing.includes('OAUTH_ENCRYPTION_KEY'))
      warn(
        'rotating OAUTH_ENCRYPTION_KEY invalidates every tenant AI credential and stored OAuth token — admins must re-enter them (docs/DEPLOY.md → Rollback)'
      )
    await putWorkerSecret(env, 'OAUTH_ENCRYPTION_KEY', generateHexKey())
    set.push('OAUTH_ENCRYPTION_KEY')
  } else log('OAUTH_ENCRYPTION_KEY already set (pass --rotate to regenerate)')

  // The relay's secret (#389): the queue consumer and the cron entry send it to the Worker's own
  // `/__internal/dispatch`. Nothing is stored under it, so rotating it only fails the relays in
  // flight at that moment, which retry.
  if (!existing.includes('INTERNAL_DISPATCH_SECRET') || flags.rotate) {
    await putWorkerSecret(env, 'INTERNAL_DISPATCH_SECRET', generateHexKey())
    set.push('INTERNAL_DISPATCH_SECRET')
  } else log('INTERNAL_DISPATCH_SECRET already set (pass --rotate to regenerate)')

  // A `neon` Worker's database connection IS a secret (the pooled Neon URI); a `postgres`
  // Worker reads the HYPERDRIVE binding and never holds DATABASE_URL.
  if (driverFor(env, flags) === 'neon') {
    const info = await resolveNeon(flags, { quiet: true })
    if (await ensureWorkerDatabaseUrl(env, info[env].url, { force: flags.rotate }))
      set.push('DATABASE_URL')
  }

  const answers = await collectAnswers(flags)
  for (const name of OPTIONAL_WORKER_SECRETS) {
    const value =
      name === 'BOOTSTRAP_ADMIN_EMAILS' ? (token(name) ?? answers.adminEmails) : token(name)
    if (!value) {
      skipped.push(name)
      continue
    }
    // Never DATABASE_URL here: it is not in OPTIONAL_WORKER_SECRETS, and it is set above only under
    // DATABASE_DRIVER=neon (a postgres Worker reads HYPERDRIVE).
    await putWorkerSecret(env, name, value)
    set.push(name)
  }

  // Plugin vars marked `secret`, and the app's declared secrets (`.rocketflare.json` `secrets`),
  // are Worker secrets, not `[vars]` keys. Their values come from apps/web/.provision.env, or a
  // hidden prompt in a terminal, and NEVER from an exported variable: a name somebody else chose
  // must not sweep a credential out of the operator's shell. An unset one is SKIPPED
  // rather than written blank — code that needs it should 503 loudly at runtime, not read an empty
  // string as a configured value. A REQUIRED one the Worker still lacks fails the phase, after the
  // rest are put. Names only, never a value, in every line.
  const missingRequired: string[] = []
  for (const v of declaredSecrets()) {
    if (set.includes(v.key)) continue
    const value =
      declaredSecretValue(v.key) ??
      (process.stdin.isTTY && !existing.includes(v.key)
        ? (await promptHidden(`${v.key} (${v.by}), blank to skip: `)).trim() || undefined
        : undefined)
    if (!value) {
      skipped.push(v.key)
      if (!existing.includes(v.key)) {
        if (v.required) missingRequired.push(v.key)
        warn(
          `${v.key} (${v.by}${v.required ? ', required' : ''}) is not set and the Worker has none — whatever needs it answers 503 in ${env}. Add it to ${TOKEN_FILE_LABEL} and re-run \`pnpm provision secrets ${env}\``
        )
      }
      continue
    }
    await putWorkerSecret(env, v.key, value)
    set.push(v.key)
  }

  for (const key of ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const) {
    if (!set.includes(key) && !existing.includes(key)) {
      warn(
        `${key} is not set — uploads in ${env} go through the Worker, at most 10 MB a file. For direct uploads, create an R2 API token (Object Read & Write on this environment's buckets), put its key pair in ${TOKEN_FILE_LABEL} and re-run \`pnpm provision secrets ${env}\` (docs/DEPLOY.md § Direct uploads)`
      )
    }
  }

  const after = await listWorkerSecrets(env)
  const missing = set.filter(n => !after.includes(n))
  if (missing.length)
    throw new ProvisionError(`secrets ${env}: not listed after put: ${missing.join(', ')}`)
  if (missingRequired.length)
    throw new ProvisionError(
      `secrets ${env}: required by .rocketflare.json secrets and not on the Worker: ${missingRequired.join(', ')} — add each to ${TOKEN_FILE_LABEL} (a declared secret is never read from an exported variable) and re-run \`pnpm provision secrets ${env}\``
    )
  log(
    `set: ${set.length} (${set.join(', ') || '-'}), skipped (unset): ${skipped.length} (${skipped.join(', ') || '-'})`
  )
  verifyLine(
    `secrets ${env} ok — wrangler secret list shows ${after.length} secret(s): ${after.sort().join(', ')}`
  )
}

// ---- 10. all ------------------------------------------------------------------------------

/** What an environment's first sign-in rests on: its toml, and the provider credentials set here. */
function signInSetup(env: EnvName, flags: Flags): SignInSetup {
  const toml = fs.readFileSync(tomlFor(env), 'utf8')
  const pair = (name: string) =>
    Boolean(token(`${name}_CLIENT_ID`) && token(`${name}_CLIENT_SECRET`))
  return {
    env,
    sender: readEmailSender(toml),
    skipEmail: flags.skipEmail,
    hasProvider:
      pair('GOOGLE') ||
      pair('MICROSOFT') ||
      Boolean(readTomlString(toml, 'OIDC_ISSUER') && readTomlString(toml, 'OIDC_CLIENT_ID')),
  }
}

function closeOut(flags: Flags, deployed: EnvName[]): void {
  const cache = readCache()
  const urls = Object.fromEntries(
    ENV_NAMES.map(env => [env, readTomlString(fs.readFileSync(tomlFor(env), 'utf8'), 'APP_URL')])
  ) as Record<EnvName, string | undefined>
  console.log(`
== close-out checklist ==
1. Sign in: open ${urls[deployed[0]]}/login and request a magic link for ${cache.adminEmails ?? 'your admin email'}.
   ${signInDelivery(signInSetup(deployed[0], flags))}
   With SIGNUP_MODE=invite_only the first login lands on /pending — you are the global admin: create the
   first organisation at ${urls[deployed[0]]}/admin.
2. OAuth (optional): add these redirect URIs to each provider, then \`pnpm provision secrets <env>\` with
   GOOGLE_* / MICROSOFT_* exported:${flags.envs.map(env => `\n     ${urls[env]}/auth/google/callback   ${urls[env]}/auth/microsoft/callback`).join('')}
3. Commit the provisioned tomls (ids and URLs are not secrets):
     git add apps/web/wrangler.toml apps/web/wrangler.staging.toml && git commit -m "chore: provision cloudflare" && git push
4. CI deploys from now on: tag X.Y.Z → staging, publish the Release → production (docs/DEPLOY.md), or
   right away: gh workflow run deploy.yml -f environment=staging
5. CLI: pnpm cli login --server ${urls[deployed[0]]}
${!deployed.includes('production') ? `6. Production is provisioned and migrated but NOT deployed: \`pnpm provision deploy production\` then\n   \`pnpm provision secrets production\`${runsEmailVerify('production', flags) ? ' and `pnpm provision email verify production`' : ''}, or publish a Release.\n` : ''}`)
}

async function allPhase(flags: Flags): Promise<void> {
  requireTokens(flags, 'all')
  const envs = flags.envs
  if (envs.some(env => lacksSignIn(signInSetup(env, flags))))
    warn(
      'nobody will be able to sign in to production: --skip-email sends no link, production never logs one, and no Google, Microsoft or OIDC sign-in is set up here (SETUP.md Part 2)'
    )
  const deployed: EnvName[] =
    envs.length === 1 ? envs : flags.deploy === 'both' ? ['staging', 'production'] : ['staging']
  const steps: Array<[string, () => Promise<void>]> = [
    ['preflight', () => preflight(flags)],
    ...(skipResend(flags)
      ? []
      : [['email create', () => emailCreate(flags)] as [string, () => Promise<void>]]),
    ['database', () => databasePhase(flags)],
    ...envs.map(
      env =>
        [`cloudflare ${env}`, () => cloudflarePhase(env, flags)] as [string, () => Promise<void>]
    ),
    ...envs.map(
      env => [`migrate ${env}`, () => migratePhase(env, flags)] as [string, () => Promise<void>]
    ),
    ...envs.map(
      env => [`github ${env}`, () => githubPhase(env, flags)] as [string, () => Promise<void>]
    ),
    ['urls', () => urlsPhase(flags)],
    ...deployed.map(
      env => [`deploy ${env}`, () => deployPhase(env, flags)] as [string, () => Promise<void>]
    ),
    ...deployed.map(
      env => [`secrets ${env}`, () => secretsPhase(env, flags)] as [string, () => Promise<void>]
    ),
    ...deployed
      .filter(env => runsEmailVerify(env, flags))
      .map(
        env =>
          [`email verify ${env}`, () => emailVerify(env, flags)] as [string, () => Promise<void>]
      ),
  ]
  for (const [name, fn] of steps) {
    try {
      await fn()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new ProvisionError(
        `phase "${name}" failed: ${msg}\n→ fix the cause and re-run \`pnpm provision ${name}\` (then \`pnpm provision all\` continues idempotently)`,
        err instanceof ProvisionError ? err.exitCode : 1
      )
    }
  }
  closeOut(flags, deployed)
  verifyLine(`all ok — ${steps.length} phases passed; deployed ${deployed.join(', ')}`)
}

// ---- main ---------------------------------------------------------------------------------

async function main(argv: string[]): Promise<void> {
  const { positional, flags } = parseArgs(argv)
  const [phase, a, b] = positional
  if (flags.help || !phase) {
    console.log(USAGE)
    if (!phase && !flags.help) process.exitCode = 2
    return
  }
  switch (phase) {
    case 'tokens':
      return tokensPhase({
        ...flags,
        skipEmail: skipResend(flags),
        database: databaseHost(flags),
      })
    case 'preflight':
      return preflight(flags)
    case 'email': {
      if (a === 'create' || a === 'status') requireResendSender(`email ${a}`, flags)
      if (a === 'create') return emailCreate(flags)
      if (a === 'status') return emailStatus(flags)
      if (a === 'verify') return emailVerify(parseEnv(b, 'email verify'), flags)
      throw new ProvisionError('email needs create | status | verify <env>', 2)
    }
    case 'database':
    case 'neon':
      return databasePhase(flags)
    case 'declarations':
      return declarationsPhase()
    case 'cloudflare':
      return cloudflarePhase(parseEnv(a, phase), flags)
    case 'migrate':
      return migratePhase(parseEnv(a, phase), flags)
    case 'github':
      return githubPhase(parseEnv(a, phase), flags)
    case 'urls':
      return urlsPhase(flags)
    case 'deploy':
      return deployPhase(parseEnv(a, phase), flags)
    case 'secrets':
      return secretsPhase(parseEnv(a, phase), flags)
    case 'all':
      return allPhase(flags)
    default:
      throw new ProvisionError(`unknown phase "${phase}"\n${USAGE}`, 2)
  }
}

main(process.argv.slice(2)).catch(err => {
  const code = err instanceof ProvisionError ? err.exitCode : 1
  console.error(redact(`\nerror: ${err instanceof Error ? err.message : String(err)}`))
  process.exitCode = code
})
