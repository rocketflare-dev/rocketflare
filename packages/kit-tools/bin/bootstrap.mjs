#!/usr/bin/env node
/**
 * One-shot first run (`pnpm bootstrap`, or `bash packages/kit-tools/bin/bootstrap.sh` when Node/pnpm may be
 * missing): ten steps from a fresh clone to a running stack with the browser signed in — the
 * hand-run walkthrough in SETUP.md Part 1, as one idempotent command. Every step is re-runnable on
 * a half-done machine: it inspects before it acts and never overwrites a value a person wrote.
 *
 *   1 toolchain   2 install   3 secrets   4 database   5 migrate   6 plugins
 *   7 seed        8 cloudflare  9 cli      10 run
 *
 * Output follows `packages/kit-tools/bin/dev-server.mjs`: each child's output is buffered and shown only
 * when it fails (`--verbose` / `DEV_VERBOSE=1` streams everything), one `✔ n/10` line per step with
 * its verification, and the dev stack is started through `pnpm dev` so its preflight sweep and
 * ownership rules apply unchanged. Everything shells out to the root pnpm scripts — `migrate.ts`
 * and `seed.ts` need `tsx` and `node_modules`, which may not exist yet.
 *
 * `--check` (`pnpm preflight`) is the read-only half (plus an informational `· tracing` line, D32,
 * and a `! brand` warning when a toml sets APP_LOGO_URL over the kit's placeholder rocket): steps 1, 3, 4 (one `db:check`, no compose
 * up), 8 and `dev-server.mjs --status`, every failure listed, exit 3 if any.
 *
 * `--db-url <url>` bootstraps against a database this checkout does not run (a Neon branch in a
 * sandbox with no Docker): no Docker checks, DATABASE_URL upserted in step 3, step 4 only polls
 * `db:check`, step 7 seeds with SEED_ALLOW_REMOTE=1. Still ten steps. `bootstrapStepPlan` decides.
 *
 * For a caller that has done part of the work itself (a coding sandbox: its own `pnpm install`, a
 * database it just made): `--no-install` leaves step 2 out, `ROCKETFLARE_BOOTSTRAP_SKIP` names any
 * of steps 1–8 to leave out, and `ROCKETFLARE_ALLOW_ROOT=1` lifts the root refusal (a container
 * whose commands all run as root). None of them is set by a person's normal run.
 *
 * Exit codes: 0 ok · 1 a step failed · 2 usage · 3 prerequisite missing · 4 a port or the Postgres
 * container is held by another checkout · 5 Cloudflare login required.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import {
  checkoutDatabaseName,
  checkoutPath,
  envTestDatabaseName,
  envTestDatabaseUrl,
} from '../src/gate/test-db.mjs'
import {
  devVarsSecretNotes,
  readAppSecrets,
  withDeclaredSecretLines,
} from '../src/provision/app-secrets.mjs'
import { pluginSurfaces, readManifest } from '../src/repository/internal/manifest.mjs'
import {
  aiBindingWarnings,
  aiBlockState,
  BootstrapUsageError,
  bootstrapStepPlan,
  checkoutTag,
  databaseUrlPort,
  describeCheckout,
  describeTracing,
  extractSeedKey,
  fillDevVars,
  localDriverFor,
  PLACEHOLDER_BRAND_FILES,
  parseBootstrapArgs,
  parseNvmrc,
  parseWhoami,
  placeholderBrandWarnings,
  planDefaultPlugins,
  readDevVars,
  toggleAiBlock,
  upsertDevVar,
  versionAtLeast,
} from '../src/setup/bootstrap-lib.mjs'
import { DEV_WORKERS_AI, devWorkersAiMode } from '../src/setup/dev-ai.mjs'
import { devPort } from '../src/setup/dev-ports.mjs'
import { checkoutEmailWarnings } from '../src/setup/outside-email.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const WEB_DIR = path.join(REPO_ROOT, 'apps/web')
const DEV_VARS = path.join(WEB_DIR, '.dev.vars')
const DEV_VARS_EXAMPLE = path.join(WEB_DIR, '.dev.vars.example')
const TOMLS = ['wrangler.toml', 'wrangler.staging.toml'].map(f => path.join(WEB_DIR, f))
/** Keys `config.ts` validates with `optionalSecret(32)` — blank is "unset", short is a ConfigError. */
const REQUIRED_SECRETS = ['OAUTH_ENCRYPTION_KEY', 'INTERNAL_DISPATCH_SECRET']
const SECRET_MIN_LENGTH = 32
/** The one dev origin (UI, API, `/ws`): :3000 unless DEV_PORT is set (shell or .dev.vars). */
const DEV_URL = `http://localhost:${devPort().port}`
const HEALTH_TIMEOUT_MS = 90_000
const DB_CHECK_ATTEMPTS = 30
/** `--db-url`: nothing is booting, so a short retry covers a Neon compute waking from idle. */
const EXTERNAL_DB_CHECK_ATTEMPTS = 5
const TOTAL_STEPS = 10
const TAIL_LINES = 30

const EXIT = { ok: 0, failed: 1, usage: 2, prerequisite: 3, held: 4, login: 5 }

// ---- Arguments ---------------------------------------------------------------------------------

const USAGE = `Usage: pnpm bootstrap [options]        (or: bash packages/kit-tools/bin/bootstrap.sh [options])

Take a fresh clone to a running, signed-in dev stack in one command. Re-runnable.

  --yes         never prompt; a missing Cloudflare login is exit 5 instead of a question
  --offline     run the dev Worker without Workers AI: DEV_WORKERS_AI=off in .dev.vars, no
                tracked file changes (no Cloudflare account needed; chat/agents/embeddings then
                need a key or a tenant provider); never runs \`wrangler whoami\`, so step 8
                makes no network call
  --online      DEV_WORKERS_AI=on; exit 5 if wrangler is not logged in. Any run restores an
                [ai] block an older bootstrap commented out of the tomls
  --no-dev      stop after step 8 and print the commands to run next
  --no-demo     seed without the demo data (plain \`pnpm seed\`)
  --no-plugins  skip the plugins step (do not install .rocketflare.json's defaultPlugins)
  --no-install  skip step 2 (\`pnpm install\`) when the caller has just installed; still checks
                that apps/web/node_modules/.bin/wrangler is there
  --share-db    accepted and ignored: every checkout now gets its own database (pnpm dev:db:status)
  --no-open     do not open the browser once the server answers
  --as <email>  seeded account to sign in as (default owner@example.test)
  --db-url <url>
                use this Postgres (e.g. a Neon branch) instead of the Docker one: no Docker
                checks, DATABASE_URL written to apps/web/.dev.vars, step 4 only waits for it,
                the seed may write to it (SEED_ALLOW_REMOTE=1). A Neon URL selects the neon
                driver (HTTPS/WebSocket — works with no TCP out). Also --db-url=<url>;
                not with --check
  --driver neon|postgres
                the LOCAL database driver, written to apps/web/.dev.vars (D35). Default: what
                .dev.vars already says, else neon for a Neon --db-url, else postgres (TCP to the
                Docker database). neon with the Docker database also starts the Neon proxy
  --check      read-only preflight (= pnpm preflight): toolchain, secrets, database, Cloudflare,
                dev status; exit 3 when anything is missing
  --verbose     stream every child's output (also DEV_VERBOSE=1)
  --help        this text

Environment (for a caller that has done part of the work itself — a coding sandbox; not --check):
  ROCKETFLARE_BOOTSTRAP_SKIP=<steps>
                comma-separated steps to leave out: toolchain, install, secrets, database,
                migrate, plugins, seed, cloudflare (an unknown name is exit 2). Skipping
                cloudflare leaves both wrangler tomls untouched
  ROCKETFLARE_ALLOW_ROOT=1
                run as root (a container whose commands all run as uid 0)

Exit codes: 0 ok · 1 a step failed · 2 usage · 3 prerequisite missing · 4 port/container held by
another checkout · 5 Cloudflare login required`

/** A step's failure: what to print (the child's tail + a fix hint) and how to exit. */
class StepError extends Error {
  constructor(message, { hint = '', output = '', exitCode = EXIT.failed } = {}) {
    super(message)
    this.hint = hint
    this.output = output
    this.exitCode = exitCode
  }
}

// ---- Output ------------------------------------------------------------------------------------

const tty = process.stdout.isTTY === true
const ESC = String.fromCharCode(27) // built, not a literal: biome rejects the control char
const paint = code => text => (tty ? `${ESC}[${code}m${text}${ESC}[0m` : text)
const green = paint('32')
const red = paint('31')
const yellow = paint('33')
const dim = paint('2')
const bold = paint('1')

const say = text => process.stdout.write(`${text}\n`)
const tail = output =>
  output
    .split('\n')
    .filter(line => line.trim() !== '')
    .slice(-TAIL_LINES)

const stepLabel = (n, name) => `${String(n)}/${TOTAL_STEPS} ${name.padEnd(10)}`

function printOk(n, name, verify, notes = []) {
  say(`${green('✔')} ${stepLabel(n, name)} ${verify}`)
  for (const note of notes) say(`  ${dim(note)}`)
}

function printFail(n, name, err) {
  say(`${red('✖')} ${stepLabel(n, name)} ${err.message}`)
  for (const line of tail(err.output ?? '')) say(`  ${dim(line)}`)
  if (err.hint) say(`  ${bold('fix:')} ${err.hint}`)
}

// ---- Children ----------------------------------------------------------------------------------

let verbose = false

/**
 * Run a child, buffering its combined output; `verbose` streams it as well. Resolves with
 * `{ code, output }` and never rejects — a missing binary is `code: 127` with the error as output.
 */
function run(cmd, args, { cwd = REPO_ROOT, env = process.env, input } = {}) {
  return new Promise(resolve => {
    let output = ''
    let child
    try {
      child = spawn(cmd, args, { cwd, env, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ code: 127, output: String(error) })
      return
    }
    const consume = stream => {
      stream.setEncoding('utf8')
      stream.on('data', chunk => {
        output += chunk
        if (verbose) process.stdout.write(chunk)
      })
    }
    consume(child.stdout)
    consume(child.stderr)
    child.on('error', error => resolve({ code: 127, output: `${output}\n${error.message}` }))
    child.on('close', code => resolve({ code: code ?? 1, output }))
    if (input) child.stdin.end(input)
  })
}

/** Run a child on the terminal (login prompts, the dev stack); resolves with its exit code. */
function runInherit(cmd, args, { cwd = REPO_ROOT, env = process.env } = {}) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd, env, stdio: 'inherit' })
    child.on('error', () => resolve(127))
    child.on('close', code => resolve(code ?? 1))
  })
}

const has = bin => spawnSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }).status === 0
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** `pnpm <script> …` at the root — the only way the bootstrap reaches migrate/seed/db:check. */
const pnpm = (args, opts) => run('pnpm', args, opts)

// ---- Steps -------------------------------------------------------------------------------------

/** `plan.docker` false (`--db-url`, or preflight against an off-box DATABASE_URL): no Docker. */
async function stepToolchain(plan) {
  // First, before anything installs or writes: `.rocketflare.json` (and the sidecar) of a format
  // newer than these tools read is refused, never read and rewritten (step 6 records plugins).
  try {
    readManifest(REPO_ROOT)
  } catch (error) {
    throw new StepError(error instanceof Error ? error.message : String(error), {
      hint: 'this checkout was written by a later kit release: run its tools, or restore the file',
      exitCode: EXIT.prerequisite,
    })
  }
  const nvmrc = parseNvmrc(readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8'))
  if (!versionAtLeast(process.version, nvmrc)) {
    throw new StepError(`node ${process.version} < ${nvmrc}`, {
      hint: `bash packages/kit-tools/bin/bootstrap.sh installs Node ${nvmrc} via fnm/nvm, or: nvm install ${nvmrc}`,
      exitCode: EXIT.prerequisite,
    })
  }
  const pnpmVersion = await pnpm(['-v'])
  const pnpmV = pnpmVersion.output.trim().split('\n').pop() ?? ''
  if (pnpmVersion.code !== 0 || !pnpmV.startsWith('10.')) {
    throw new StepError(`pnpm 10.x not found (${pnpmV || 'missing'})`, {
      hint: 'npm i -g pnpm@<version>   (the version in packageManager, package.json)',
      output: pnpmVersion.output,
      exitCode: EXIT.prerequisite,
    })
  }
  const tools = await dockerToolchain(plan)
  for (const bin of ['lsof', 'ps', 'git']) {
    if (!has(bin)) {
      throw new StepError(`${bin} not on PATH`, {
        hint: `install ${bin} (dev-server.mjs needs lsof/ps to own its ports)`,
        exitCode: EXIT.prerequisite,
      })
    }
  }
  return { verify: `node ${process.version} · pnpm ${pnpmV} · ${tools}` }
}

/** The Docker half of step 1; skipped when the database is not ours to run. */
async function dockerToolchain(plan) {
  if (!plan.docker) return `docker skipped (external database ${plan.target})`
  const docker = await run('docker', ['info', '--format', '{{.ServerVersion}}'])
  if (docker.code !== 0) {
    throw new StepError('docker daemon not reachable', {
      hint:
        process.platform === 'darwin'
          ? 'brew install colima docker && colima start   (or start Docker Desktop)'
          : 'install Docker Engine, add your user to the docker group, start the daemon',
      output: docker.output,
      exitCode: EXIT.prerequisite,
    })
  }
  const compose = await run('docker', ['compose', 'version', '--short'])
  if (compose.code !== 0) {
    throw new StepError('docker compose (v2 plugin) not found', {
      hint: 'install the docker-compose-plugin (Docker Desktop and colima ship it)',
      output: compose.output,
      exitCode: EXIT.prerequisite,
    })
  }
  return `docker ${docker.output.trim()} · compose ${compose.output.trim()}`
}

/** `skipped` (`--no-install`): the caller just installed; only the wrangler binary is checked. */
async function stepInstall({ skipped = false } = {}) {
  const wrangler = path.join(WEB_DIR, 'node_modules/.bin/wrangler')
  if (skipped) {
    if (!existsSync(wrangler)) {
      throw new StepError('apps/web/node_modules/.bin/wrangler missing (install skipped)', {
        hint: 'pnpm install, or run the bootstrap without --no-install',
        exitCode: EXIT.prerequisite,
      })
    }
    return { verify: 'skipped (--no-install); apps/web/node_modules/.bin/wrangler present' }
  }
  const result = await pnpm(['install', '--prefer-offline'])
  if (result.code !== 0) {
    throw new StepError('pnpm install failed', {
      hint: 'read the tail above; a registry outage is the usual cause — re-run',
      output: result.output,
    })
  }
  if (!existsSync(wrangler)) {
    throw new StepError('apps/web/node_modules/.bin/wrangler missing after install', {
      hint: 'pnpm install --force',
      output: result.output,
    })
  }
  return { verify: 'apps/web/node_modules/.bin/wrangler present' }
}

/**
 * Verify-only when `write` is false (`--check`). `dbUrl` (`--db-url`) is written as DATABASE_URL —
 * an explicit flag, so it replaces whatever the file had; the value itself is never printed.
 */
function stepSecrets({ write, dbUrl = null, driver = null }) {
  const example = readFileSync(DEV_VARS_EXAMPLE, 'utf8')
  // Malformed declarations stop here, before anything is written (AppSecretsError names each).
  let appSecrets
  try {
    appSecrets = readAppSecrets(REPO_ROOT)
  } catch (error) {
    throw new StepError(error.message, {
      hint: 'each entry of .rocketflare.json secrets is { "name": "UPPER_CASE", "description": "…", "required"?: true, "unit"?: "<domain>" }',
      exitCode: EXIT.prerequisite,
    })
  }
  const existing = existsSync(DEV_VARS) ? readFileSync(DEV_VARS, 'utf8') : null
  const notes = []
  let text = existing
  if (write) {
    const result = fillDevVars(
      example,
      existing,
      () => randomBytes(32).toString('hex'),
      REQUIRED_SECRETS
    )
    text = result.text
    if (dbUrl) {
      const before = text
      text = upsertDevVar(text, 'DATABASE_URL', dbUrl)
      if (text !== before) notes.push('DATABASE_URL set from --db-url')
    }
    // D35: the local driver. Written only when it changes, so a re-run never churns the file.
    const current = readDevVars(text)
    const local = localDriverFor({ flag: driver, dbUrl, existing: current.DATABASE_DRIVER })
    if (current.DATABASE_DRIVER !== local) {
      text = upsertDevVar(text, 'DATABASE_DRIVER', local)
      notes.push(`DATABASE_DRIVER=${local} (local driver)`)
    }
    // An external database is reached directly, never through the local proxy.
    if (dbUrl && current.NEON_LOCAL_PROXY) text = upsertDevVar(text, 'NEON_LOCAL_PROXY', '')
    // The app's declared secrets (`.rocketflare.json` `secrets`): a blank line each, to fill in.
    const declared = withDeclaredSecretLines(text, appSecrets, {
      assigned: Object.keys(readDevVars(text)),
    })
    text = declared.text
    if (declared.added.length > 0)
      notes.push(
        `added ${declared.added.join(', ')} blank (.rocketflare.json secrets): fill them in`
      )
    if (existing === null || text !== existing) writeFileSync(DEV_VARS, text)
    if (existing === null) notes.push('created apps/web/.dev.vars from .dev.vars.example')
    if (result.filled.length > 0) notes.push(`generated ${result.filled.join(', ')}`)
    for (const key of result.missing) {
      notes.push(`warning: ${key} is in .dev.vars.example but not in your .dev.vars`)
    }
  } else if (text === null) {
    throw new StepError('apps/web/.dev.vars is missing', {
      hint: 'pnpm bootstrap (creates it from .dev.vars.example and generates the keys)',
      exitCode: EXIT.prerequisite,
    })
  }
  const values = readDevVars(text)
  const short = REQUIRED_SECRETS.filter(key => (values[key] ?? '').length < SECRET_MIN_LENGTH)
  if (short.length > 0) {
    throw new StepError(`${short.join(', ')} must be at least ${SECRET_MIN_LENGTH} characters`, {
      hint: `openssl rand -hex 32 → ${short[0]} in apps/web/.dev.vars`,
      exitCode: EXIT.prerequisite,
    })
  }
  // Names and descriptions only, never a value; a warning, because local dev may not reach the
  // code that reads one (`provision secrets` is where a required one refuses).
  const declared = devVarsSecretNotes(appSecrets, values)
  notes.push(...declared.notes)
  const app = appSecrets.length
    ? `; ${appSecrets.length - declared.unset.length}/${appSecrets.length} declared app secret(s) set`
    : ''
  return {
    verify: `${REQUIRED_SECRETS.join(', ')} set (≥ ${SECRET_MIN_LENGTH} chars) in apps/web/.dev.vars${app}`,
    notes,
  }
}

/** A file's text, or '' when it is not there. */
const readIfExists = file => (existsSync(file) ? readFileSync(file, 'utf8') : '')

const dbCheck = () => pnpm(['web', 'db:check'])
const dbVerifyLine = output =>
  output
    .split('\n')
    .filter(line => /^Connected to |^pgvector extension/.test(line))
    .join(' · ')

/** `--check`: one `db:check` against whatever DATABASE_URL says, no compose. */
async function stepDatabaseCheck(plan) {
  const result = await dbCheck()
  if (result.code !== 0) {
    if (plan.database === 'external') {
      throw new StepError(`external Postgres ${plan.target} not reachable`, {
        hint: 'check DATABASE_URL in apps/web/.dev.vars (host, password, sslmode) and the network',
        output: result.output,
        exitCode: EXIT.prerequisite,
      })
    }
    const url = existsSync(DEV_VARS)
      ? readDevVars(readFileSync(DEV_VARS, 'utf8')).DATABASE_URL
      : undefined
    const where = url ? `:${databaseUrlPort(url) ?? '?'}` : 'the configured port'
    throw new StepError(`Postgres on ${where} not reachable`, {
      hint: 'pnpm dev:db:up   (or pnpm bootstrap, which waits for it); pnpm dev:db:status lists them',
      output: result.output,
      exitCode: EXIT.prerequisite,
    })
  }
  const line = dbVerifyLine(result.output)
  return { verify: plan.database === 'external' ? `external ${plan.target} · ${line}` : line }
}

/**
 * `--db-url`: the database is somebody else's to run (a Neon branch, a shared server), so there is
 * no compose and no port to own — only wait for it to answer. Step 3 already wrote DATABASE_URL.
 */
async function stepExternalDatabase(plan) {
  let last = { code: 1, output: '' }
  for (let attempt = 1; attempt <= EXTERNAL_DB_CHECK_ATTEMPTS; attempt += 1) {
    last = await dbCheck()
    if (last.code === 0) break
    await sleep(2000)
  }
  if (last.code !== 0) {
    throw new StepError(`external Postgres ${plan.target} did not answer`, {
      hint: 'check the --db-url value (host, password, ?sslmode=require for Neon) and the network',
      output: last.output,
    })
  }
  return { verify: `external ${plan.target} · ${dbVerifyLine(last.output)}` }
}

async function stepDatabase(opts, plan) {
  if (plan.database === 'external') return stepExternalDatabase(plan)
  // packages/kit-tools/bin/dev-db.mjs owns the port, the container name and the compose project: it keeps the
  // port already in .dev.vars when that is still ours or still free, refuses a CHOSEN port that
  // something else holds, and moves only a fresh checkout's default (writing the new one back,
  // with the reason). A second checkout therefore starts its OWN database
  // instead of colliding on 5432 or silently attaching to the first checkout's container.
  const up = await run(
    'node',
    [path.join(REPO_ROOT, 'packages/kit-tools/bin/dev-db.mjs'), 'up', '--json'],
    {
      cwd: WEB_DIR,
    }
  )
  if (up.code !== 0) {
    throw new StepError('could not start the dev Postgres container', {
      hint: 'pnpm dev:db:status shows every dev database on this machine and who owns it',
      output: up.output,
      exitCode: EXIT.held,
    })
  }
  const notes = []
  if (opts.shareDbIgnored) {
    notes.push('--share-db is no longer needed: this checkout has its own database (ignored)')
  }
  let chosen = null
  try {
    chosen = JSON.parse(up.output.trim().split('\n').at(-1))
  } catch {
    /* older docker printing something unexpected: the db:check below is the real gate */
  }
  if (chosen?.moved) {
    notes.push(
      `port ${chosen.port}: ${chosen.reason ?? 'the previous one was taken by another checkout or another program'}`
    )
  }
  if (chosen?.wroteDevVars) notes.push('apps/web/.dev.vars updated to match (DATABASE_URL, driver)')
  if (chosen?.driver === 'neon') notes.push(`local driver neon: Neon proxy at ${chosen.proxy}`)
  const orphan = await legacyVolume()
  if (orphan) {
    notes.push(
      `an older single-checkout volume is still on this machine: ${orphan}\n` +
        `  it holds the database this checkout used BEFORE per-checkout projects; nothing reads it now.\n` +
        `  remove it when you are sure: docker volume rm ${orphan}`
    )
  }
  // `--wait` honours the compose healthcheck, but first boot restarts postgres once after
  // pg_isready first succeeds — the poll is what migrate.ts's waitForDatabase would do.
  let last = { code: 1, output: '' }
  for (let attempt = 1; attempt <= DB_CHECK_ATTEMPTS; attempt += 1) {
    last = await dbCheck()
    if (last.code === 0) break
    await sleep(1000)
  }
  if (last.code !== 0) {
    throw new StepError(`Postgres did not answer within ${DB_CHECK_ATTEMPTS} s`, {
      hint: 'pnpm dev:db:status, then docker compose logs for the container it names',
      output: last.output,
    })
  }
  return { verify: dbVerifyLine(last.output), notes }
}

/**
 * The volume from before per-checkout compose projects (`web_<slug>-dev-data`), when it still
 * exists: this checkout no longer reads it, so say so once rather than leaving stray disk.
 */
async function legacyVolume() {
  const ls = await run('docker', ['volume', 'ls', '--format', '{{.Name}}'])
  if (ls.code !== 0) return null
  return ls.output.split('\n').find(name => name.trim() === 'web_rocketflare-dev-data') ?? null
}

async function stepMigrate() {
  const result = await pnpm(['db:migrate'])
  if (result.code !== 0 || !result.output.includes('Migrations applied')) {
    throw new StepError('pnpm db:migrate did not report "Migrations applied"', {
      hint: 'pnpm web db:check, then pnpm db:migrate by hand and read its output',
      output: result.output,
    })
  }
  return { verify: 'Migrations applied (role → migrations → grants)' }
}

/**
 * Install `.rocketflare.json`'s `defaultPlugins` (D31) — what makes a fresh clone of an app come
 * up with the plugins it lists already there. The kit lists none: analytics is opt-in.
 *
 * It runs BEFORE the seed on purpose: a plugin contributes a `hooks.seedDemo`, so installing one
 * after `pnpm seed` would leave the demo workspace missing exactly the rows the plugin exists to
 * show. And it runs the migration itself rather than printing it, because the bootstrap promises a
 * working app: a barrel line with no table is a checkout that does not typecheck.
 *
 * Idempotent: an id already recorded as a surface is skipped, never re-added (a second
 * `pnpm plugin add` of an installed plugin is exit 7).
 */
async function stepPlugins({ plugins }) {
  if (!plugins) return { verify: 'skipped (--no-plugins)' }
  const { manifest } = readManifest(REPO_ROOT)
  const declared = manifest?.defaultPlugins ?? []
  const plan = planDefaultPlugins(
    declared,
    pluginSurfaces(manifest).map(surface => surface.id)
  )
  if (plan.problems.length > 0) {
    throw new StepError(`.rocketflare.json defaultPlugins: ${plan.problems[0]}`, {
      hint: 'each entry is { "id": "…", "repo": "…", "ref"?: "…", "subdir"?: "…" }',
      output: plan.problems.join('\n'),
    })
  }
  if (plan.install.length === 0) {
    const verify =
      declared.length === 0
        ? 'no defaultPlugins declared — nothing to install'
        : `already installed: ${plan.skipped.join(', ')}`
    return { verify }
  }
  const installed = []
  for (const entry of plan.install) {
    const result = await pnpm(entry.args)
    if (result.code !== 0) {
      throw new StepError(`pnpm plugin add ${entry.spec} exited ${result.code}`, {
        hint: `pnpm plugin add ${entry.spec} (no --apply) and read the plan`,
        output: result.output,
      })
    }
    if (!verbose) process.stdout.write(result.output)
    installed.push(entry.id)
    // One migration per plugin, named after it, so the journal says which release brought which
    // tables — and so a failure names the plugin rather than "the schema".
    const generated = await pnpm(['db:generate', '--name', `plugin-${entry.id}`])
    if (generated.code !== 0) {
      throw new StepError(`pnpm db:generate for ${entry.id} exited ${generated.code}`, {
        hint: `pnpm db:generate --name plugin-${entry.id} by hand and read the SQL`,
        output: generated.output,
      })
    }
  }
  const migrated = await pnpm(['db:migrate'])
  if (migrated.code !== 0 || !migrated.output.includes('Migrations applied')) {
    throw new StepError(
      'pnpm db:migrate after the plugin schema did not report "Migrations applied"',
      {
        hint: 'pnpm db:migrate by hand and read its output',
        output: migrated.output,
      }
    )
  }
  const skipped = plan.skipped.length > 0 ? ` (already there: ${plan.skipped.join(', ')})` : ''
  return { verify: `installed ${installed.join(', ')}; tables generated and migrated${skipped}` }
}

/** Returns the one-time API key, kept in memory only, or undefined when the seed had one. */
async function stepSeed({ demo }, plan) {
  // `plan.seedEnv` is `SEED_ALLOW_REMOTE=1` under --db-url: seed.ts refuses a non-local host
  // otherwise, and the flag is the person saying this database is theirs to seed.
  const result = await pnpm(demo ? ['seed', '--demo'] : ['seed'], {
    env: { ...process.env, ...plan.seedEnv },
  })
  if (result.code !== 0) {
    throw new StepError('pnpm seed failed', {
      hint: 'pnpm seed by hand and read the error above',
      output: result.output,
    })
  }
  // The seed's stdout goes through unchanged: the one-time API key print is intentional.
  if (!verbose) process.stdout.write(result.output)
  const key = extractSeedKey(result.output)
  return {
    verify: key
      ? 'demo tenant + users; local demo API key minted (shown once above, safe to discard)'
      : 'demo tenant + users; API key already existed',
    key,
  }
}

const wranglerWhoami = async () =>
  parseWhoami((await pnpm(['web', 'exec', 'wrangler', 'whoami'])).output)

const AI_COST_NOTE =
  'Workers AI is the zero-key floor for chat, agents and embeddings: 10 000 free neurons a day, ' +
  'then metered, billed to that Cloudflare account. `pnpm bootstrap --offline` turns it off.'

/**
 * The tomls are never the offline switch any more (`packages/kit-tools/src/setup/dev-ai.mjs`): a copy whose `[ai]`
 * block an older bootstrap commented out gets it back, in BOTH files, on any run. Answers whether
 * anything was restored, so the caller can carry that copy's offline choice into `.dev.vars`.
 */
function restoreAiBlocks() {
  let restored = false
  for (const file of TOMLS) {
    const text = readFileSync(file, 'utf8')
    const next = toggleAiBlock(text, 'on')
    if (next !== text) {
      writeFileSync(file, next)
      restored = true
    }
  }
  return restored
}

const tomlsCommentedOut = () => TOMLS.some(f => aiBlockState(readFileSync(f, 'utf8')) === 'off')

const devVarsValues = () =>
  existsSync(DEV_VARS) ? readDevVars(readFileSync(DEV_VARS, 'utf8')) : {}

/** `'on'` / `'off'` for the dev Worker: `DEV_WORKERS_AI` in the shell, then `.dev.vars`. */
const aiState = () => (tomlsCommentedOut() ? 'off' : devWorkersAiMode(process.env, devVarsValues()))

/** Write `DEV_WORKERS_AI=<mode>` into `.dev.vars` (step 3 created it, so it exists here). */
function setDevWorkersAi(mode) {
  const text = existsSync(DEV_VARS) ? readFileSync(DEV_VARS, 'utf8') : ''
  const next = upsertDevVar(text, DEV_WORKERS_AI, mode)
  if (next !== text) writeFileSync(DEV_VARS, next)
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await new Promise(resolve => rl.question(question, resolve))
  } finally {
    rl.close()
  }
}

/**
 * The offline switch is `DEV_WORKERS_AI=off` in `.dev.vars` (git-ignored): the dev Worker then
 * starts without `[ai]` and without a remote session, and no tracked file changes — not the tomls, not `worker-configuration.d.ts` (`packages/kit-tools/src/setup/dev-ai.mjs`).
 *
 * First, on every run: a toml an older bootstrap commented out is restored in both files, and
 * that copy's offline choice moves to `.dev.vars` (unless `--online` says otherwise).
 * `--offline`, or `.dev.vars` already off without `--online` → off, and wrangler is never asked
 * anything: the result is the same logged in or not, so `wrangler whoami` (a network call) is
 * skipped.
 * Logged in → on (`--online` writes `DEV_WORKERS_AI=on` over an `off`).
 * Not logged in → `--online` / `--yes` / a non-TTY stdin exit 5 with the login command; a
 * terminal is asked once.
 */
async function stepCloudflare(opts) {
  const notes = []
  if (restoreAiBlocks()) {
    notes.push('[ai] restored in both wrangler tomls: the offline switch is .dev.vars now, not git')
    if (!opts.online) setDevWorkersAi('off')
  }
  const offlineNotes = () => [
    ...notes,
    `${DEV_WORKERS_AI}=off in apps/web/.dev.vars: the dev Worker runs without Workers AI, and no`,
    'tracked file changes. Chat, agents and embeddings need',
    'an API key or a tenant provider (SETUP.md §2.5). `pnpm bootstrap --online` turns it back on.',
  ]
  if (opts.offline) {
    setDevWorkersAi('off')
    return { verify: '[ai] off (--offline; wrangler login not checked)', notes: offlineNotes() }
  }
  if (!opts.online && aiState() === 'off') {
    return {
      verify: `[ai] off (${DEV_WORKERS_AI}=off; wrangler login not checked)`,
      notes: offlineNotes(),
    }
  }
  let who = await wranglerWhoami()
  if (who.loggedIn) {
    const identity = [who.email, who.account].filter(Boolean).join(' · ')
    if (opts.online && devWorkersAiMode({}, devVarsValues()) === 'off') {
      setDevWorkersAi('on')
      notes.push(`${DEV_WORKERS_AI}=on in apps/web/.dev.vars (--online)`)
    }
    const state = aiState()
    if (state === 'on') notes.push(AI_COST_NOTE)
    else notes.push(`[ai] is off: ${DEV_WORKERS_AI}=off in the shell — unset it for Workers AI`)
    return { verify: `logged in as ${identity}; [ai] ${state}`, notes }
  }

  const loginRequired = () =>
    new StepError('wrangler is not logged in', {
      hint: 'pnpm web exec wrangler login   (a free account is enough)  — or: pnpm bootstrap --offline',
      exitCode: EXIT.login,
    })
  if (opts.online || opts.yes || opts.check || !process.stdin.isTTY) throw loginRequired()

  say(
    `${yellow('?')} Cloudflare: the dev Worker calls Workers AI through the [ai] binding, which needs`
  )
  say(`  a logged-in account (free is enough). Offline sets ${DEV_WORKERS_AI}=off in .dev.vars.`)
  const answer = (await ask('  [l]ogin now (recommended) / [o]ffline: ')).trim().toLowerCase()
  if (answer.startsWith('o')) {
    setDevWorkersAi('off')
    return { verify: 'not logged in; [ai] off (chosen)', notes: offlineNotes() }
  }
  const code = await runInherit('pnpm', ['web', 'exec', 'wrangler', 'login'])
  who = await wranglerWhoami()
  if (code !== 0 || !who.loggedIn) throw loginRequired()
  const identity = [who.email, who.account].filter(Boolean).join(' · ')
  return {
    verify: `logged in as ${identity}; [ai] ${aiState()}`,
    notes: [...notes, AI_COST_NOTE],
  }
}

/**
 * The prefix of the variables the app's CLI reads (`<PREFIX>_API_KEY`): its slug in upper snake
 * case, as the rename writes it into `apps/cli/src/cli.ts`. kit-tools is sealed, so it reads the
 * name from `.rocketflare.json` rather than carrying it.
 */
function cliEnvPrefix() {
  const { manifest } = readManifest(REPO_ROOT)
  const slug = manifest?.app?.slug ?? manifest?.kit?.name ?? ''
  return slug.replaceAll('-', '_').toUpperCase()
}

/** Step 8, run after the server answers: the CLI against the seed key, env of the child only. */
async function stepCli(key) {
  const prefix = cliEnvPrefix()
  const result = await pnpm(['--silent', 'cli', 'whoami'], {
    env: { ...process.env, [`${prefix}_API_KEY`]: key, [`${prefix}_URL`]: DEV_URL },
  })
  if (result.code !== 0) {
    throw new StepError(`pnpm cli whoami exited ${result.code}`, {
      hint: `pnpm cli login --server ${DEV_URL}`,
      output: result.output,
    })
  }
  return { verify: 'pnpm cli whoami with the seed key', output: result.output }
}

/** Poll `/api/health` until it answers or the budget is spent (a dead child exits the process). */
async function waitForHealth() {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${DEV_URL}/api/health`, { signal: AbortSignal.timeout(2000) })
      if (res.ok) return true
    } catch {
      // ECONNREFUSED while wrangler boots is the normal state; keep polling.
    }
    await sleep(1000)
  }
  return false
}

function openBrowser(url) {
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
  try {
    spawn(opener, [url], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref()
  } catch {
    // No opener: the URL is printed anyway.
  }
}

// ---- Orchestration -----------------------------------------------------------------------------

/** Run one numbered step; print its line; a StepError ends the run with its exit code. */
async function step(n, name, fn) {
  try {
    const result = await fn()
    printOk(n, name, result.verify, result.notes)
    return result
  } catch (error) {
    const err = error instanceof StepError ? error : new StepError(String(error?.stack ?? error))
    printFail(n, name, err)
    process.exit(err.exitCode)
  }
}

async function check() {
  const failures = []
  const tryStep = async (n, name, fn) => {
    try {
      const result = await fn()
      printOk(n, name, result.verify, result.notes)
    } catch (error) {
      const err = error instanceof StepError ? error : new StepError(String(error))
      printFail(n, name, err)
      failures.push(name)
    }
  }
  // An off-box DATABASE_URL (a Neon branch set up by `--db-url`) means no Docker to check.
  const plan = bootstrapStepPlan({
    check: true,
    devVarsDatabaseUrl: existsSync(DEV_VARS)
      ? readDevVars(readFileSync(DEV_VARS, 'utf8')).DATABASE_URL
      : undefined,
  })
  await tryStep(1, 'toolchain', () => stepToolchain(plan))
  await tryStep(3, 'secrets', () => stepSecrets({ write: false }))
  await tryStep(4, 'database', () => stepDatabaseCheck(plan))
  await tryStep(8, 'cloudflare', async () => {
    if (!existsSync(path.join(WEB_DIR, 'node_modules/.bin/wrangler'))) {
      throw new StepError('wrangler not installed yet', {
        hint: 'pnpm bootstrap (step 2 installs it), then pnpm preflight again',
        exitCode: EXIT.prerequisite,
      })
    }
    const tomlTexts = TOMLS.map(f => [path.relative(REPO_ROOT, f), readFileSync(f, 'utf8')])
    const commented = tomlTexts.filter(([, text]) => aiBlockState(text) === 'off')
    if (commented.length > 0) {
      throw new StepError(
        `[ai] is commented out of ${commented.map(([f]) => f).join(' and ')}: local dev and every deploy from it run without Workers AI`,
        {
          hint: 'pnpm bootstrap --offline (or --online): restores both tomls, keeps the switch in .dev.vars',
          exitCode: EXIT.prerequisite,
        }
      )
    }
    // A toml with no [ai] block at all runs locally, but deploys without Workers AI: say so.
    const deployNotes = aiBindingWarnings(Object.fromEntries(tomlTexts)).map(w => `warning: ${w}`)
    const who = await wranglerWhoami()
    const state = aiState()
    if (!who.loggedIn && state === 'on') {
      throw new StepError('wrangler not logged in while [ai] is on', {
        hint: 'pnpm web exec wrangler login — or pnpm bootstrap --offline',
        exitCode: EXIT.login,
      })
    }
    const identity = who.loggedIn
      ? `logged in as ${[who.email, who.account].filter(Boolean).join(' · ')}`
      : 'not logged in'
    return { verify: `${identity}; [ai] ${state}`, notes: deployNotes }
  })
  // Informational: what this checkout runs on, so nobody reads the compose files for it.
  {
    const devUrl =
      plan.database === 'external' ? undefined : readDevVars(readIfExists(DEV_VARS)).DATABASE_URL
    const envTest = readIfExists(path.join(WEB_DIR, '.env.test'))
    const testBase = envTestDatabaseName(envTest)
    say(
      `${dim('·')} ${'checkout'.padEnd(15)} ${describeCheckout({
        devPort: devPort().port,
        devDatabaseUrl: devUrl,
        devProject: devUrl ? `rocketflare-dev-${checkoutTag(WEB_DIR)}` : undefined,
        testDatabaseUrl: envTestDatabaseUrl(envTest),
        testDatabase: testBase ? checkoutDatabaseName(testBase, checkoutPath(REPO_ROOT)) : null,
      })}`
    )
  }
  // Informational, never a failure (D32): where AI traces go. Secret values are never printed.
  if (existsSync(DEV_VARS)) {
    say(
      `${dim('·')} ${'tracing'.padEnd(15)} ${describeTracing(readDevVars(readFileSync(DEV_VARS, 'utf8')))}`
    )
  }
  // A warning, never a failure: a deployment's own logo with the kit's rocket as its fallback.
  const readIfThere = f => (existsSync(f) ? readFileSync(f, 'utf8') : null)
  const brandWarnings = placeholderBrandWarnings({
    tomls: Object.fromEntries(TOMLS.map(f => [path.relative(REPO_ROOT, f), readIfThere(f) ?? ''])),
    brandFiles: Object.fromEntries(
      PLACEHOLDER_BRAND_FILES.map(f => [f, readIfThere(path.join(REPO_ROOT, f))])
    ),
  })
  for (const warning of brandWarnings) {
    say(`${yellow('!')} ${'brand'.padEnd(15)} warning: ${warning}`)
  }
  for (const warning of checkoutEmailWarnings(REPO_ROOT)) {
    say(`${yellow('!')} ${'outside people'.padEnd(15)} warning: ${warning}`)
  }
  const status = await run('node', [
    path.join(REPO_ROOT, 'packages/kit-tools/bin/dev-server.mjs'),
    '--status',
  ])
  say(dim('— pnpm dev:status —'))
  process.stdout.write(status.output)
  if (failures.length > 0) {
    say(`${red('✖')} preflight: ${failures.join(', ')} — fix the above and run pnpm bootstrap`)
    process.exit(EXIT.prerequisite)
  }
  say(`${green('✔')} preflight ok — pnpm bootstrap (or pnpm dev) is ready to run`)
}

async function bootstrap(opts) {
  say(bold(`Rocketflare bootstrap — ${REPO_ROOT}`))
  const plan = bootstrapStepPlan({ dbUrl: opts.dbUrl })
  const skip = new Set(opts.skip)
  // A step named in ROCKETFLARE_BOOTSTRAP_SKIP prints its line and does nothing. `install` is the
  // exception: skipped, it still checks the wrangler binary every later step relies on.
  const maybe = (n, name, fn) =>
    skip.has(name)
      ? step(n, name, () => ({ verify: 'skipped (ROCKETFLARE_BOOTSTRAP_SKIP)' }))
      : step(n, name, fn)
  await maybe(1, 'toolchain', () => stepToolchain(plan))
  await step(2, 'install', () => stepInstall({ skipped: skip.has('install') }))
  await maybe(3, 'secrets', () =>
    stepSecrets({ write: true, dbUrl: opts.dbUrl, driver: opts.driver })
  )
  await maybe(4, 'database', () => stepDatabase(opts, plan))
  await maybe(5, 'migrate', stepMigrate)
  await maybe(6, 'plugins', () => stepPlugins(opts))
  const seeded = await maybe(7, 'seed', () => stepSeed({ demo: opts.demo }, plan))
  await maybe(8, 'cloudflare', () => stepCloudflare(opts))

  const loginUrl = `${DEV_URL}/login?as=${encodeURIComponent(opts.as)}`
  if (!opts.dev) {
    const why = seeded.key ? '--no-dev' : 'no new seed key'
    printOk(9, 'cli', `skipped (${why}) — after \`pnpm dev\`: pnpm cli login --server ${DEV_URL}`)
    printOk(10, 'run', 'skipped (--no-dev). Next:')
    say('  pnpm dev')
    say(`  ${loginUrl}`)
    say(`  pnpm cli login --server ${DEV_URL}`)
    return
  }
  if (seeded.key) say(`${dim('·')} ${stepLabel(9, 'cli')} deferred until the server answers`)
  else if (skip.has('seed'))
    printOk(9, 'cli', 'skipped (seed skipped) — run `pnpm cli login` once the server is up')
  else printOk(9, 'cli', 'skipped — key already exists; run `pnpm cli login` once the server is up')

  // dev-server's preflight, piped, so a foreign port holder is a clear exit 4 rather than a
  // child dying on the terminal; `pnpm dev` runs the same sweep again (idempotent) in a moment.
  const preflight = await run('node', [
    path.join(REPO_ROOT, 'packages/kit-tools/bin/dev-server.mjs'),
    '--preflight',
  ])
  if (preflight.code !== 0) {
    printFail(
      10,
      'run',
      new StepError('a dev port is held by another checkout or app', {
        hint: 'stop it (pnpm dev:stop there, or kill <pid>) and re-run',
        output: preflight.output,
        exitCode: EXIT.held,
      })
    )
    process.exit(EXIT.held)
  }

  say(`${dim('·')} ${stepLabel(10, 'run')} starting pnpm dev (Ctrl-C stops everything)`)
  const startedAt = Date.now()
  const child = spawn('pnpm', ['dev'], { cwd: REPO_ROOT, env: process.env, stdio: 'inherit' })
  const forward = signal => () => {
    child.kill(signal)
  }
  process.on('SIGINT', forward('SIGINT'))
  process.on('SIGTERM', forward('SIGTERM'))
  // The stack's exit code is ours — except after a health timeout, where dev-server's clean
  // shutdown (exit 0) must not turn a failed step 9 into a success.
  let runFailed = false
  child.on('close', code => process.exit(runFailed ? EXIT.failed : (code ?? 0)))

  if (!(await waitForHealth())) {
    runFailed = true
    printFail(
      10,
      'run',
      new StepError(`${DEV_URL}/api/health did not answer within ${HEALTH_TIMEOUT_MS / 1000} s`, {
        hint: 'read the [web] lines above; pnpm dev:status shows what is running',
      })
    )
    child.kill('SIGTERM')
    return
  }
  const secs = ((Date.now() - startedAt) / 1000).toFixed(1)
  printOk(10, 'run', `${DEV_URL}/api/health ok in ${secs}s`)

  if (seeded.key) {
    try {
      const cli = await stepCli(seeded.key)
      printOk(9, 'cli', cli.verify)
      for (const line of cli.output.trimEnd().split('\n')) say(`  ${line}`)
    } catch (error) {
      const err = error instanceof StepError ? error : new StepError(String(error))
      printFail(9, 'cli', err) // the server is up; a CLI hiccup does not stop the stack
    }
  }

  say(`${green('✔')} ready  ${bold(loginUrl)}`)
  if (opts.open) openBrowser(loginUrl)
  else say(dim('  (--no-open: open the URL above)'))
}

// ---- Main --------------------------------------------------------------------------------------

let opts
try {
  opts = parseBootstrapArgs(process.argv.slice(2), process.env)
} catch (error) {
  if (!(error instanceof BootstrapUsageError)) throw error
  process.stderr.write(`bootstrap: ${error.message}\n\n${USAGE}\n`)
  process.exit(EXIT.usage)
}
if (opts.help) {
  say(USAGE)
  process.exit(EXIT.ok)
}
verbose = opts.verbose
if (process.platform !== 'darwin' && process.platform !== 'linux') {
  process.stderr.write('bootstrap: macOS or Linux only (Windows: WSL2)\n')
  process.exit(EXIT.prerequisite)
}
// A container whose commands all run as root (a coding sandbox) says so explicitly; the container
// is its isolation boundary. Everyone else is refused, because root-owned node_modules and
// .dev.vars break the next run as the person's own user.
if (!opts.allowRoot && typeof os.userInfo === 'function' && os.userInfo().uid === 0) {
  process.stderr.write(
    'bootstrap: refusing to run as root — run as your own user (a container: ROCKETFLARE_ALLOW_ROOT=1)\n'
  )
  process.exit(EXIT.prerequisite)
}
if (opts.check) await check()
else await bootstrap(opts)
