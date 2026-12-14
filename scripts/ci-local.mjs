#!/usr/bin/env node
/**
 * `pnpm ci:local [job…] [--failed] [--list] [--dry-run] [--jobs <n>] [--keep] [--base <ref>] [--plugins]
 * [--all-jobs] [--no-wait] [--no-reuse] [--clean] [--divergent]` — run every job a kit pull request runs in CI (ci.yml's gate and kit.yml's jobs),
 * here, before the push.
 * Kit-only: the renamed, examples-removed and ejected copies and the CI plugins are the kit
 * repository's concerns, so the rename deletes this file (`kitOnly`).
 *
 * The steps are read from the workflow files (`scripts/lib/ci-local.mjs` plans them and holds the
 * one table of what runs differently here). Each job runs in its own scratch worktree of the
 * working tree AS IT IS — HEAD plus every uncommitted change and untracked file that is not
 * ignored, committed to a throwaway snapshot so the kit's `git ls-files` scanners see it — with
 * its own `pnpm install --frozen-lockfile` and its own test database on the shared test server.
 *
 * ci.yml's gate job repeats the full `pnpm gate` a developer runs before pushing. When the last
 * full gate in this checkout passed on the very tree the jobs run (`.test-results/gate-passed.json`,
 * `packages/kit-tools/src/gate/gate-record.mjs`: the same tree hash, Node version, package tests
 * and driver), the job skips its install and its `pnpm gate` and runs the rest (gitleaks). No
 * other job is ever skipped on that basis.
 *
 *   job…        ids from `--list` (default: every runnable job)
 *   --list      the jobs, their steps and what each step runs locally; runs nothing
 *   --dry-run   which jobs this tree would run and why (the gate record, each copy job's path
 *               rule); runs nothing
 *   --jobs <n>  jobs at once (default: every job when the gate job is reused, else 3)
 *   --no-reuse  run ci.yml's gate job in full even when a passing `pnpm gate` recorded this tree
 *   --keep      keep the worktrees, their containers and databases (`--clean` removes them)
 *   --base <r>  the base the porting-note check and the copy jobs' path rules diff against
 *               (default: the merge base with origin/main)
 *   --all-jobs  run every copy job whatever changed. Otherwise each is skipped, saying why, as CI
 *               skips it, when its path rule (`scripts/lib/job-paths.mjs`) finds no changed file
 *               it reads versus the base. No base → every one runs. Naming a job runs it too.
 *   --plugins   run kit.yml's `plugins` job whatever changed (`pnpm kit:release` runs
 *               `ci:local plugins` before every tag)
 *   --divergent run `pnpm kit:divergent` (scripts/divergent.mjs) instead of the jobs: the divergent
 *               copy's gate, which no CI job runs (`pnpm kit:release` runs it before every tag)
 *   --clean     remove what earlier `--keep` runs left, and exit
 *   --failed    re-run only the jobs that failed last time (`.test-results/ci-local.json`): a job
 *               whose gate failed in its tests alone runs its setup, then `pnpm gate --failed test
 *               build` over the failed test files `pnpm test` recorded in it; any other runs whole
 *   --no-wait   fail at once when another run holds the test servers' lock, instead of waiting
 *
 * Every exit removes the run's worktrees, the containers they started and their databases (logs
 * stay), unless `--keep`: a failure, an exception, SIGINT, SIGTERM and SIGHUP included. A run
 * killed outright (SIGKILL) cannot; the next run removes what a dead run left (`run.json` in its
 * scratch folder names its pid), and `--clean` removes everything.
 *
 * The whole run holds the machine-wide test-server lock (`packages/kit-tools/src/gate/test-lock.mjs`), so
 * another checkout's `pnpm test` or `ci:local` waits for it; its own jobs inherit it.
 *
 * Never touches a container, database or port it did not create: other checkouts' test servers on
 * :5433/:4433 are reused as `pnpm test` reuses them, and only containers whose compose working
 * directory is one of this run's worktrees are removed.
 *
 * Exit 0 every job passed · 1 a job failed · 2 usage, or a workflow step it cannot map.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  gateConditions,
  matchGateRecord,
  readGateRecord,
} from '../packages/kit-tools/src/gate/gate-record.mjs'
import { COMPOSE_FILE, testPorts } from '../packages/kit-tools/src/gate/internal/test-plan.mjs'
import {
  COMMENT_PREFIX,
  checkoutComment,
  checkoutHash,
  checkoutPath,
} from '../packages/kit-tools/src/gate/test-db.mjs'
import { acquireTestLock, isAlive, lockFile } from '../packages/kit-tools/src/gate/test-lock.mjs'
import { RECORD_FILE } from '../packages/kit-tools/src/gate/test-record.mjs'
import {
  CI_RECORD_FILE,
  failingLines,
  formatDuration,
  gateFailedSteps,
  jobCondition,
  jobSkipReason,
  materializeStep,
  mergeCiRecord,
  planRerun,
  planWorkflows,
  rerunSteps,
  runsGate,
  selectJobs,
} from './lib/ci-local.mjs'
import { changedFiles, jobVerdicts, kitOnlyGlobs } from './lib/job-paths.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WORKFLOWS_DIR = path.join(ROOT, '.github/workflows')
/**
 * Beside the checkout, never inside it (the checkout's own lint and tests would scan it), and on
 * no hidden path: under one (`~/.cache/…`) Biome reports suppressions as unused that it does not
 * in the checkout, so the lint failed there and nowhere else. Under the home folder, where Colima
 * and remote Docker contexts can see it.
 */
const SCRATCH_BASE = path.join(path.dirname(ROOT), 'rf-ci-local')
const USAGE =
  'usage: pnpm ci:local [job…] [--failed] [--list] [--dry-run] [--jobs <n>] [--keep] [--base <ref>] [--plugins] [--all-jobs] [--no-wait] [--no-reuse] [--clean] [--divergent]'
const CI_RECORD_PATH = path.join(ROOT, CI_RECORD_FILE)
/** What `--divergent` runs: `pnpm kit:divergent`. */
const DIVERGENT_SCRIPT = 'scripts/divergent.mjs'
/** The kit.yml job `--plugins` forces. */
const PLUGINS_JOB = 'plugins'

function die(message, code = 2) {
  console.error(`✖ ci:local: ${message}`)
  process.exit(code)
}

function parseArgs(argv) {
  const opts = {
    jobs: [],
    list: false,
    parallel: null,
    keep: false,
    base: null,
    clean: false,
    failed: false,
    wait: true,
    plugins: false,
    reuse: true,
    allJobs: false,
    dryRun: false,
    divergent: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--list') opts.list = true
    else if (a === '--keep') opts.keep = true
    else if (a === '--clean') opts.clean = true
    else if (a === '--failed') opts.failed = true
    else if (a === '--no-wait') opts.wait = false
    else if (a === '--plugins') opts.plugins = true
    else if (a === '--no-reuse') opts.reuse = false
    else if (a === '--all-jobs') opts.allJobs = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--divergent') opts.divergent = true
    else if (a === '--jobs') opts.parallel = Number(argv[++i])
    else if (a.startsWith('--jobs=')) opts.parallel = Number(a.slice(7))
    else if (a === '--base') opts.base = argv[++i]
    else if (a.startsWith('--base=')) opts.base = a.slice(7)
    else if (a === '--help' || a === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else if (a.startsWith('-')) die(`unknown option ${a}\n${USAGE}`)
    else opts.jobs.push(a)
  }
  if (opts.parallel !== null && !(Number.isInteger(opts.parallel) && opts.parallel >= 1))
    die(`--jobs needs a number ≥ 1`)
  if (opts.base === undefined) die('--base needs a ref')
  if (opts.failed && opts.jobs.length)
    die('--failed takes no job ids: it re-runs what failed last time')
  return opts
}

/** stdout of a command, trimmed, or null when it fails. */
function capture(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...options })
  return r.status === 0 ? r.stdout.trim() : null
}

function git(args, options = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', ...options })
  if (r.status !== 0) die(`git ${args.join(' ')} failed:\n${r.stderr}`)
  return r.stdout.trim()
}

// ---------------------------------------------------------------------------------------------
// The plan

function readPlan() {
  const files = readdirSync(WORKFLOWS_DIR).filter(f => /\.ya?ml$/.test(f))
  const plan = planWorkflows(
    files.map(file => ({ file, text: readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8') }))
  )
  if (plan.problems.length) {
    die(
      `the workflows hold steps the local runner cannot map — add each to the tables in ` +
        `scripts/lib/ci-local.mjs:\n${plan.problems.map(p => `  - ${p}`).join('\n')}`
    )
  }
  return plan
}

function printList(plan) {
  // What each rewrite would do, shown against a stand-in context.
  const ctx = {
    base: '<base>',
    ciPluginCount: 1,
    tempDir: '<tmp>',
    outputFile: '<tmp>/github-output',
    testPort: PORTS.postgres,
    databaseName: db => `${db}_<hash>`,
  }
  for (const job of plan.runnable) {
    console.log(`${job.id}  ${job.name}  (${job.file}, CI timeout ${job.timeoutMinutes} min)`)
    if (job.if) console.log(`    if: ${job.if}`)
    for (const step of job.steps) {
      const tag = { setup: 'setup', skip: 'skip ', run: 'run  ' }[step.kind]
      const applied = step.kind === 'run' ? materializeStep(step, ctx).applied : []
      const notes = [step.why, ...applied.map(id => `ci:local rewrites: ${id}`)].filter(Boolean)
      console.log(`    ${tag}  ${step.label}${notes.length ? ` — ${notes.join('; ')}` : ''}`)
    }
  }
  for (const job of plan.skipped) {
    console.log(`${job.id}  ${job.name}  (${job.file}) — not run locally: ${job.reason}`)
  }
}

// ---------------------------------------------------------------------------------------------
// The tree the jobs run: HEAD plus the working tree, as one throwaway commit

function snapshot(runDir) {
  const head = git(['rev-parse', 'HEAD'])
  const index = path.join(runDir, 'snapshot.index')
  const env = { ...process.env, GIT_INDEX_FILE: index }
  // A copy of the real index, so `add -A` re-hashes only what changed; the real one is untouched.
  // It keeps the real index's mtime, or git's racy-entry check would miss a same-size edit
  // (packages/kit-tools/src/gate/gate-record.mjs).
  const realIndex = path.resolve(ROOT, git(['rev-parse', '--git-path', 'index']))
  copyFileSync(realIndex, index)
  const { atime, mtime } = statSync(realIndex)
  utimesSync(index, atime, mtime)
  git(['add', '-A'], { env })
  const tree = git(['write-tree'], { env })
  rmSync(index, { force: true })
  if (tree === git(['rev-parse', 'HEAD^{tree}'])) return { sha: head, dirty: false }
  const sha = git(
    ['commit-tree', tree, '-p', head, '-m', 'ci:local snapshot of the working tree'],
    {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'ci-local',
        GIT_AUTHOR_EMAIL: 'ci-local@example.com',
        GIT_COMMITTER_NAME: 'ci-local',
        GIT_COMMITTER_EMAIL: 'ci-local@example.com',
      },
    }
  )
  return { sha, dirty: true }
}

function defaultBase() {
  for (const ref of ['origin/main', 'main']) {
    const base = capture('git', ['merge-base', 'HEAD', ref])
    if (base) return base
  }
  return 'HEAD~1'
}

// ---------------------------------------------------------------------------------------------
// The shared test servers and the databases on them

const COMPOSE_TEXT = readFileSync(path.join(ROOT, COMPOSE_FILE), 'utf8')
const PORTS = testPorts(COMPOSE_TEXT)
/** The kit's shared test containers: never removed by this script, whoever's worktree recreated them. */
const SHARED_NAMES = new Set([...COMPOSE_TEXT.matchAll(/container_name:\s*(\S+)/g)].map(m => m[1]))
const PG_USER = 'test'

function holderOf(port) {
  const out = capture('docker', ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'])
  return out ? out.split('\n')[0] : null
}

/** Start the shared test servers when nothing holds their ports. Returns the Postgres container and whether we started it. */
function ensureTestServers() {
  if (capture('docker', ['info', '--format', '{{.ID}}']) === null) die('Docker is not running')
  let pg = holderOf(PORTS.postgres)
  let proxy = holderOf(PORTS.proxy)
  let started = false
  if (!pg && !proxy) {
    console.log(
      `· starting the test servers (${COMPOSE_FILE}) on :${PORTS.postgres} / :${PORTS.proxy}`
    )
    const r = spawnSync(
      'docker',
      ['compose', '-f', COMPOSE_FILE, '--profile', 'neon', 'up', '-d', '--wait'],
      { cwd: ROOT, stdio: 'inherit' }
    )
    if (r.status !== 0) die('the test servers did not start')
    started = true
    pg = holderOf(PORTS.postgres)
    proxy = holderOf(PORTS.proxy)
  }
  if (!pg || !proxy) {
    die(
      `:${PORTS.postgres} is held by ${pg ?? 'nothing'} and :${PORTS.proxy} by ${proxy ?? 'nothing'}: ` +
        'a pair of test servers is half up (`pnpm dev:db:status`)'
    )
  }
  if (psql(pg, 'select 1') === null) die(`cannot reach Postgres in ${pg} as ${PG_USER}`)
  console.log(`· test servers: ${pg} + ${proxy}${started ? ' (started by this run)' : ''}`)
  return { pg, started }
}

function psql(container, sql) {
  return capture('docker', [
    'exec',
    container,
    'psql',
    '-U',
    PG_USER,
    '-d',
    'postgres',
    '-tAc',
    sql,
  ])
}

const quoteLiteral = s => `'${String(s).replaceAll("'", "''")}'`

/** Create `name` for the worktree at `realPath`, labelled as `pnpm test` labels its own. */
function ensureDatabase(container, name, realPath) {
  if (psql(container, `SELECT 1 FROM pg_database WHERE datname = ${quoteLiteral(name)}`) === '1')
    return
  psql(container, `CREATE DATABASE "${name}"`)
  psql(container, `COMMENT ON DATABASE "${name}" IS ${quoteLiteral(checkoutComment(realPath))}`)
}

/** Drop every per-checkout database whose checkout is `prefix` or lies under it. */
function dropDatabasesUnder(container, prefix) {
  const comment = `${COMMENT_PREFIX}${prefix}`
  const like = `${comment}${path.sep}`.replace(/[\\%_]/g, c => `\\${c}`)
  const names = psql(
    container,
    `SELECT datname FROM pg_database WHERE shobj_description(oid, 'pg_database') = ${quoteLiteral(comment)} ` +
      `OR shobj_description(oid, 'pg_database') LIKE ${quoteLiteral(`${like}%`)}`
  )
  const dropped = []
  for (const name of (names ?? '').split('\n').filter(Boolean)) {
    if (psql(container, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`) !== null)
      dropped.push(name)
  }
  return dropped
}

/** Remove the containers a compose project under `prefix` started (never the shared ones). */
function removeContainersUnder(prefix) {
  const out = capture('docker', [
    'ps',
    '-a',
    '--format',
    '{{.Names}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project"}}',
  ])
  const removed = []
  const projects = new Set()
  for (const line of (out ?? '').split('\n').filter(Boolean)) {
    const [name, dir, project] = line.split('\t')
    if (!dir || !(dir === prefix || dir.startsWith(`${prefix}${path.sep}`))) continue
    if (SHARED_NAMES.has(name)) continue
    if (capture('docker', ['rm', '-f', '-v', name]) !== null) removed.push(name)
    if (project) projects.add(project)
  }
  for (const project of projects) {
    // Gone only when nothing else uses it; an error here means another container still does.
    capture('docker', ['network', 'rm', `${project}_default`])
  }
  return removed
}

// ---------------------------------------------------------------------------------------------
// One job

/** A JSON file's value, or null when it is missing or unreadable. */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** Variables of this shell a CI runner does not have: pnpm's own, and the user's database and test settings. */
const LEAKS =
  /^(npm_|PNPM_|INIT_CWD$|NODE_ENV$|VITEST|DATABASE_|APP_DATABASE_URL$|TEST_|NEON_|GITHUB_|RUNNER_)/

/** The environment a step starts from: this shell's, minus `LEAKS`, with CI=true as on a runner. */
function cleanEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    // TEST_LATENCY_FACTOR is the kit's own knob for a slow machine (it only raises limits).
    if (LEAKS.test(k) && k !== 'TEST_LATENCY_FACTOR') continue
    env[k] = v
  }
  // pnpm puts this checkout's node_modules/.bin first on PATH; a worktree resolves its own.
  env.PATH = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter(p => !(p === ROOT || p.startsWith(`${ROOT}${path.sep}`)))
    .join(path.delimiter)
  env.CI = 'true'
  return env
}

/** The one job that runs the whole suite; every other runs a copy's own tests or a list. */
const FULL_SUITE_JOB = 'ci.yml#gate'

/**
 * Vitest forks per job. Each gate sizes itself for the whole machine (`apps/web/vitest.config.ts`:
 * up to 10), and each fork holds its own Postgres pools; three gates doing that at once on one
 * machine ran a 0.2 s test past its 5 s limit. A CI job has a runner to itself, so here the
 * machine is split between the jobs running together, within vitest's own bounds (3 to 10). When
 * the full suite (ci.yml's gate) runs, it is the longest job and the run's critical path, so with
 * others beside it it takes half the machine and they share the other half: the copy jobs run a
 * fraction of the tests (scripts/lib/copy-tests.mjs) and spend most of their time in install,
 * rename and typecheck. When it is reused (`run.fullSuite` false), the jobs share it evenly.
 */
function testWorkers(parallel, jobKey, fullSuite = true) {
  const cpus = availableParallelism() - 2
  const share =
    parallel === 1
      ? cpus
      : !fullSuite
        ? cpus / parallel
        : jobKey === FULL_SUITE_JOB
          ? cpus / 2
          : cpus / 2 / Math.max(1, parallel - 1)
  return Math.max(3, Math.min(10, Math.floor(share)))
}

/** A step that installs the workspace's packages. */
const INSTALL_RUN = /^\s*pnpm install\b/
/** A step that runs the gate, a `--failed` re-run's narrowed one included. */
const GATE_ANY = /\bpnpm gate\b/

/**
 * The gate job's steps when a passing `pnpm gate` recorded this tree: its install and its
 * `pnpm gate` are skipped, saying why; every other step (gitleaks) runs.
 */
function reusedGateSteps(steps, reuse) {
  const why = `skipped: passed on this tree at ${reuse.passedAt} (pnpm gate record)`
  return steps.map(step =>
    step.kind === 'run' &&
    (GATE_ANY.test(String(step.run ?? '')) || INSTALL_RUN.test(String(step.run ?? '')))
      ? { ...step, kind: 'skip', why }
      : step
  )
}

const children = new Set()

/**
 * As Actions runs a step: no `shell:` is `bash -e {0}`, `shell: bash` is
 * `bash --noprofile --norc -eo pipefail {0}`.
 */
function bashArgs(shell) {
  return shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e']
}

function runScript(script, { shell, cwd, env, logFd, timeoutMs }) {
  return new Promise(resolve => {
    const child = spawn('bash', [...bashArgs(shell), '-c', script], {
      cwd,
      env,
      stdio: ['ignore', logFd, logFd],
      detached: true,
    })
    children.add(child)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }, timeoutMs)
    child.on('close', code => {
      clearTimeout(timer)
      children.delete(child)
      resolve({ code: code ?? 1, timedOut })
    })
  })
}

async function runJob(job, run) {
  const started = Date.now()
  const dir = path.join(run.scratch, job.id)
  const tempDir = path.join(run.logs, job.id)
  mkdirSync(tempDir, { recursive: true })
  const logFile = path.join(run.logs, `${job.id}.log`)
  const logFd = openSync(logFile, 'a')
  const log = text => writeFileSync(logFd, `${text}\n`)
  const say = text => console.log(`[${job.id}] ${text}`)
  const result = {
    job,
    log: logFile,
    status: 'passed',
    failedStep: null,
    gateFailed: null,
    testRecord: null,
    lines: [],
    dir,
  }
  try {
    const ctx = {
      base: run.base,
      ciPluginCount: run.ciPluginCount,
      jobPaths: run.jobPaths,
      tempDir,
      outputFile: path.join(tempDir, 'github-output'),
      testPort: PORTS.postgres,
      databaseName: db => `${db}_${checkoutHash(result.realPath)}`,
      databases: new Set(),
    }
    if (!jobCondition(job, ctx)) {
      result.status = 'skipped'
      result.lines = [jobSkipReason(job, ctx)]
      return result
    }
    say('worktree')
    run.active.add(result)
    const add = spawnSync('git', ['worktree', 'add', '--detach', dir, run.sha], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    log(add.stdout + add.stderr)
    if (add.status !== 0) throw new Error(`git worktree add failed: ${add.stderr.trim()}`)
    result.realPath = checkoutPath(dir)
    writeFileSync(ctx.outputFile, '')
    // CI's limit is for a runner of its own; here jobs share the machine, so three times it.
    const timeoutMs = job.timeoutMinutes * 3 * 60_000
    const reused = job.key === FULL_SUITE_JOB && run.gateReuse
    if (reused) {
      result.notes = [
        `skipped, passed on this tree at ${run.gateReuse.passedAt} (pnpm gate record); its other steps ran`,
      ]
    }
    for (const step of reused ? reusedGateSteps(job.steps, run.gateReuse) : job.steps) {
      if (step.kind === 'setup') {
        log(`· setup: ${step.label} — ${step.why}`)
        continue
      }
      if (step.kind === 'skip') {
        log(`· skipped: ${step.label} — ${step.why}`)
        continue
      }
      if (step.requires && capture('sh', ['-c', `command -v ${step.requires}`]) === null) {
        log(`· skipped: ${step.label} — \`${step.requires}\` is not on PATH`)
        result.notes = [...(result.notes ?? []), `${step.label}: skipped, no ${step.requires}`]
        continue
      }
      const { script, env, applied } = materializeStep(step, ctx)
      for (const name of ctx.databases) ensureDatabase(run.pg, name, result.realPath)
      if (step.seedRecord && job.rerun?.testRecord) {
        // `pnpm gate --failed` reads what the last run's `pnpm test` recorded in this job.
        const record = path.join(dir, RECORD_FILE)
        mkdirSync(path.dirname(record), { recursive: true })
        writeFileSync(record, `${JSON.stringify(job.rerun.testRecord, null, 2)}\n`)
        log(`· ci:local --failed: ${RECORD_FILE} from the last run`)
      }
      say(`▶ ${step.label}`)
      log(`\n▶ ${step.label}${applied.length ? `   (ci:local: ${applied.join(', ')})` : ''}`)
      const offset = statSync(logFile).size
      const t = Date.now()
      const { code, timedOut } = await runScript(script, {
        shell: step.shell,
        cwd: dir,
        env: {
          ...run.env,
          TEST_MAX_WORKERS: String(testWorkers(run.parallel, job.key, run.fullSuite)),
          ...env,
        },
        logFd,
        timeoutMs: Math.max(60_000, timeoutMs - (Date.now() - started)),
      })
      log(`· ${step.label}: exit ${code} in ${formatDuration(Date.now() - t)}`)
      if (code !== 0 || timedOut) {
        result.status = timedOut ? 'timed out' : 'failed'
        result.failedStep = step.label
        // `offset` counts bytes: slice the bytes, then decode (the log is full of multi-byte marks).
        const text = readFileSync(logFile).subarray(offset).toString('utf8')
        result.lines = failingLines(text)
        if (runsGate(step)) {
          result.gateFailed = gateFailedSteps(text)
          result.testRecord = readJson(path.join(dir, RECORD_FILE))
        }
        break
      }
    }
  } catch (err) {
    result.status = 'failed'
    result.lines = [String(err.message ?? err)]
  } finally {
    result.ms = Date.now() - started
    closeSync(logFd)
    say(`${result.status} in ${formatDuration(result.ms)}`)
    if (!run.keep && !run.interrupted) cleanupJob(result, run)
  }
  return result
}

/** Remove a job's containers, database and worktree (its log stays). */
function cleanupJob(result, run) {
  run.active?.delete(result)
  const realPath = result.realPath ?? (existsSync(result.dir) ? checkoutPath(result.dir) : null)
  for (const prefix of new Set([result.dir, realPath].filter(Boolean))) {
    removeContainersUnder(prefix)
  }
  if (realPath) dropDatabasesUnder(run.pg, realPath)
  removeWorktree(result.dir)
}

function removeWorktree(dir) {
  spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT })
  rmSync(dir, { recursive: true, force: true })
}

/** What a run writes in its scratch folder, so a later run knows whether it is still alive. */
const RUN_FILE = 'run.json'

/**
 * Remove what runs killed outright left (SIGKILL, a crash of Node itself): every scratch folder
 * whose `run.json` names a dead pid and no `--keep`. A live run, a kept one and a folder with no
 * `run.json` are left alone (`--clean` removes those).
 */
function sweepDeadRuns(pg) {
  if (!existsSync(SCRATCH_BASE)) return
  for (const id of readdirSync(SCRATCH_BASE)) {
    const runDir = path.join(SCRATCH_BASE, id)
    const meta = readJson(path.join(runDir, RUN_FILE))
    if (!meta || meta.keep || isAlive(meta.pid)) continue
    const real = checkoutPath(runDir)
    for (const prefix of new Set([runDir, real])) removeContainersUnder(prefix)
    const dropped = dropDatabasesUnder(pg, real)
    const jobs = jobDirs(runDir)
    for (const job of jobs) removeWorktree(job)
    rmSync(runDir, { recursive: true, force: true })
    console.log(
      `· removed what a dead run (pid ${meta.pid}) left: ${jobs.length} worktree(s), ${dropped.length} database(s) in ${runDir}`
    )
  }
  spawnSync('git', ['worktree', 'prune'], { cwd: ROOT })
}

/** The job worktrees in a run's scratch folder. */
function jobDirs(runDir) {
  return readdirSync(runDir, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => path.join(runDir, e.name))
}

async function pool(items, size, worker) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await worker(items[i])
      }
    })
  )
  return results
}

// ---------------------------------------------------------------------------------------------

function cleanAll() {
  const { pg } = ensureTestServers()
  const base = checkoutPath(SCRATCH_BASE)
  const containers = removeContainersUnder(base)
  const databases = dropDatabasesUnder(pg, base)
  if (existsSync(SCRATCH_BASE)) {
    for (const run of readdirSync(SCRATCH_BASE)) {
      for (const job of jobDirs(path.join(SCRATCH_BASE, run))) {
        spawnSync('git', ['worktree', 'remove', '--force', job], { cwd: ROOT })
      }
    }
    rmSync(SCRATCH_BASE, { recursive: true, force: true })
  }
  spawnSync('git', ['worktree', 'prune'], { cwd: ROOT })
  console.log(
    `✔ ci:local --clean: removed ${containers.length} container(s), ${databases.length} database(s) and ${SCRATCH_BASE}`
  )
}

/** The failure lines show time limits and no assertion. */
function onlyTimeouts(lines) {
  const text = lines.join('\n')
  return /timed out in \d+ms/i.test(text) && !/AssertionError|expected .* to /.test(text)
}

function printSummary(results, totalMs) {
  const rows = results.map(r => [
    r.job.id,
    r.status,
    formatDuration(r.ms),
    r.status === 'passed' || r.status === 'skipped' ? '' : (r.failedStep ?? ''),
    r.log,
  ])
  const head = ['job', 'result', 'time', 'failed step', 'log']
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)))
  const line = cells =>
    cells
      .map((c, i) => String(c).padEnd(widths[i]))
      .join('  ')
      .trimEnd()
  console.log(`\n${line(head)}\n${line(widths.map(w => '-'.repeat(w)))}`)
  for (const r of rows) console.log(line(r))
  for (const r of results) {
    if (r.status !== 'passed' && r.lines.length) {
      console.log(`\n${r.job.id} (${r.status}${r.failedStep ? `: ${r.failedStep}` : ''}):`)
      for (const l of r.lines) console.log(`  ${l}`)
      if (onlyTimeouts(r.lines)) {
        console.log(
          `  (only time limits, no assertion: on a busy machine — other test runs on the shared ` +
            `test server, fewer cores — run it alone: \`pnpm ci:local ${r.job.id}\`, or with ` +
            `TEST_LATENCY_FACTOR=2. A test that is slow on an idle machine is a defect to fix.)`
        )
      }
    }
    for (const note of r.notes ?? []) console.log(`\n${r.job.id}: ${note}`)
    const over = r.ms > r.job.timeoutMinutes * 60_000
    if (over) {
      console.log(`\n${r.job.id}: took longer than CI's ${r.job.timeoutMinutes}-minute timeout`)
    }
  }
  console.log(`\ntotal ${formatDuration(totalMs)}`)
}

/** `--failed`: the jobs the last run left failing, each as it re-runs; exits when there are none. */
function failedJobs(plan) {
  const rerun = planRerun(readJson(CI_RECORD_PATH), plan.runnable)
  if ('error' in rerun) return rerun
  const record = readJson(CI_RECORD_PATH)
  const head = capture('git', ['rev-parse', 'HEAD'])
  console.log(
    `· --failed: the run of ${record.recordedAt} on HEAD ${String(record.head).slice(0, 9)}` +
      (head && head !== record.head ? ` (HEAD is now ${head.slice(0, 9)})` : '')
  )
  if (rerun.passed.length)
    console.log(`· --failed: passed or skipped last time, not re-run: ${rerun.passed.join(', ')}`)
  if (!rerun.reruns.length) {
    console.log('✔ ci:local --failed: no job failed in the last run — nothing to re-run')
    process.exit(0)
  }
  for (const r of rerun.reruns) console.log(`· --failed: re-running ${r.job.id} — ${r.reason}`)
  return {
    jobs: rerun.reruns.map(r => ({
      ...r.job,
      steps: r.mode === 'tests' ? rerunSteps(r.job) : r.job.steps,
      rerun: r,
    })),
  }
}

/** Each job's result into the checkout's record, for the next `--failed`. */
function writeCiRecord(results, tree) {
  const record = mergeCiRecord(
    readJson(CI_RECORD_PATH),
    results.map(r => ({
      id: r.job.id,
      status: r.status,
      failedStep: r.failedStep,
      gateFailed: r.gateFailed,
      testRecord: r.testRecord,
      log: r.log,
    })),
    { head: capture('git', ['rev-parse', 'HEAD']) ?? '', tree }
  )
  mkdirSync(path.dirname(CI_RECORD_PATH), { recursive: true })
  writeFileSync(CI_RECORD_PATH, `${JSON.stringify(record, null, 2)}\n`)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (Number(process.versions.node.split('.')[0]) < 26) {
    die(`Node ${process.versions.node} is on PATH; the kit needs Node 26 (.nvmrc).`)
  }
  if (SCRATCH_BASE.split(path.sep).some(part => part.startsWith('.'))) {
    die(`${SCRATCH_BASE} is on a hidden path, where the lint does not behave as in a checkout`)
  }
  if (opts.clean) return cleanAll()
  if (opts.divergent) {
    // Not a CI job: the divergent copy (scripts/lib/divergent-recipe.mjs) and its whole gate.
    const r = spawnSync(process.execPath, [path.join(ROOT, DIVERGENT_SCRIPT)], {
      cwd: ROOT,
      stdio: 'inherit',
    })
    process.exit(r.status ?? 1)
  }
  const plan = readPlan()
  if (opts.list) return printList(plan)
  const chosen = opts.failed ? failedJobs(plan) : selectJobs(plan.runnable, opts.jobs)
  if ('error' in chosen) {
    die(opts.failed ? chosen.error : `${chosen.error}; \`pnpm ci:local --list\` names them`)
  }

  const runId = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}-${process.pid}`
  const scratch = path.join(SCRATCH_BASE, runId)
  const logs = path.join(tmpdir(), `rf-ci-local-${runId}`)
  mkdirSync(logs, { recursive: true })

  const { sha, dirty } = snapshot(logs)
  // ci.yml's gate job, reused when the last full `pnpm gate` here passed on this very tree.
  const gateJob = chosen.jobs.find(j => j.key === FULL_SUITE_JOB)
  const gateMatch =
    gateJob && opts.reuse
      ? matchGateRecord(readGateRecord(ROOT), {
          tree: git(['rev-parse', `${sha}^{tree}`]),
          conditions: gateConditions(cleanEnv()),
        })
      : null
  const gateReuse = gateMatch?.match ? gateMatch : null
  // Default lanes: with the full suite reused, every job at once (the copy jobs run short test
  // lists, so they fit beside each other); with it, three.
  const parallel = opts.parallel ?? (gateJob && !gateReuse ? 3 : chosen.jobs.length)
  const base = opts.base ?? defaultBase()
  const tsv = capture('node', ['scripts/default-plugins.mjs', '--ci', '--tsv'])
  if (tsv === null) die('`node scripts/default-plugins.mjs --ci --tsv` failed')
  const ciPluginCount = tsv.split('\n').filter(Boolean).length
  // Each copy job's path rule, as kit-checks applies it in CI: the snapshot against the base.
  const verdicts = jobVerdicts(changedFiles(base, sha, { cwd: ROOT }), {
    kitOnly: kitOnlyGlobs(ROOT),
  })
  const forcedBy = id =>
    opts.allJobs
      ? '--all-jobs runs it'
      : opts.failed
        ? 'it failed in the last run (--failed)'
        : opts.jobs.includes(id)
          ? 'named on the command line'
          : id === PLUGINS_JOB && opts.plugins
            ? '--plugins runs it'
            : null
  const jobPaths = Object.fromEntries(
    Object.entries(verdicts).map(([id, verdict]) => {
      const by = forcedBy(id)
      return [id, by ? { run: true, reason: by, matched: [] } : verdict]
    })
  )
  const copyJobLines = chosen.jobs
    .filter(j => jobPaths[j.id])
    .map(
      j => `· ${j.id} job: ${jobPaths[j.id].run ? 'runs' : 'skipped'} — ${jobPaths[j.id].reason}`
    )
  if (opts.dryRun) {
    rmSync(logs, { recursive: true, force: true })
    console.log(
      `· tree: ${dirty ? `HEAD + the working tree (snapshot ${sha.slice(0, 9)})` : `HEAD ${sha.slice(0, 9)}`}` +
        ` · base ${base.slice(0, 9)}`
    )
    if (gateJob) {
      console.log(
        gateReuse
          ? `· gate: skipped, passed on this tree at ${gateReuse.passedAt} (pnpm gate record)`
          : `· gate: runs${gateMatch ? ` — ${gateMatch.reason}` : ' (--no-reuse)'}`
      )
    }
    for (const line of copyJobLines) console.log(line)
    for (const j of chosen.jobs.filter(j => j.key !== FULL_SUITE_JOB && !jobPaths[j.id])) {
      console.log(`· ${j.id} job: runs`)
    }
    console.log('· --dry-run: nothing run')
    return
  }
  mkdirSync(scratch, { recursive: true })
  writeFileSync(
    path.join(scratch, RUN_FILE),
    `${JSON.stringify({ pid: process.pid, keep: opts.keep, checkout: ROOT, logs }, null, 2)}\n`
  )
  // One heavy run at a time on the shared test servers; this run's jobs inherit the lock.
  const lock = await acquireTestLock({
    file: lockFile(PORTS.postgres),
    checkout: ROOT,
    command: `pnpm ci:local ${process.argv.slice(2).join(' ')}`.trim(),
    wait: opts.wait,
  })
  if ('error' in lock) die(lock.error, 1)
  const { pg, started } = ensureTestServers()
  sweepDeadRuns(pg)
  // After the lock: it sets RF_TEST_LOCK_TOKEN, which the jobs inherit so they pass through it.
  const env = cleanEnv()
  const run = {
    sha,
    base,
    ciPluginCount,
    jobPaths,
    scratch,
    logs,
    pg,
    keep: opts.keep,
    interrupted: false,
    // Fewer jobs than lanes (`ci:local plugins`): each job has the lanes it would leave empty.
    parallel: Math.min(parallel, chosen.jobs.length),
    env,
    gateReuse,
    fullSuite: Boolean(gateJob && !gateReuse),
    /** Jobs whose worktree exists and is not yet removed: every exit path removes them. */
    active: new Set(),
  }
  console.log(
    `· tree: ${dirty ? `HEAD + the working tree (snapshot ${sha.slice(0, 9)})` : `HEAD ${sha.slice(0, 9)}`}` +
      ` · base ${base.slice(0, 9)} · ${chosen.jobs.length} job(s), ${parallel} at once,` +
      (run.fullSuite
        ? ` test workers ${testWorkers(run.parallel, FULL_SUITE_JOB)} for the full suite,` +
          ` ${testWorkers(run.parallel, '')} for each other job`
        : ` test workers ${testWorkers(run.parallel, '', false)} each`) +
      ` · logs ${logs}`
  )
  if (gateReuse) {
    console.log(
      `· gate: skipped, passed on this tree at ${gateReuse.passedAt} (pnpm gate record);` +
        ' its other steps still run (`--no-reuse` runs it whole)'
    )
  } else if (gateMatch) {
    console.log(`· gate: runs — ${gateMatch.reason}`)
  }
  for (const s of plan.skipped) console.log(`· not run: ${s.id} — ${s.reason}`)
  for (const line of copyJobLines) console.log(line)

  // Every exit — a failure, an exception, a signal — removes what is still standing, unless --keep.
  process.on('exit', () => {
    if (run.keep) return
    for (const result of [...run.active]) cleanupJob(result, run)
    rmSync(scratch, { recursive: true, force: true })
    if (existsSync(SCRATCH_BASE) && readdirSync(SCRATCH_BASE).length === 0) {
      rmSync(SCRATCH_BASE, { recursive: true, force: true })
    }
    spawnSync('git', ['worktree', 'prune'], { cwd: ROOT })
  })
  const interrupt = signal => {
    run.interrupted = true
    for (const c of children) {
      try {
        process.kill(-c.pid, 'SIGKILL')
      } catch {}
    }
    console.error(
      `\n✖ ci:local interrupted (${signal}): ` +
        (run.keep
          ? `worktrees kept in ${scratch}; \`pnpm ci:local --clean\` removes them`
          : `removing its worktrees and databases; logs in ${logs}`)
    )
    process.exit(130)
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  process.on('SIGHUP', interrupt)

  const t0 = Date.now()
  const results = await pool(chosen.jobs, parallel, job => runJob(job, run))
  printSummary(results, Date.now() - t0)
  writeCiRecord(results, sha)

  if (!opts.keep) {
    // The worktrees and the scratch folder go in the exit hook above.
    if (started) {
      spawnSync('docker', ['compose', '-f', COMPOSE_FILE, '--profile', 'neon', 'down', '-v'], {
        cwd: ROOT,
        stdio: 'ignore',
      })
    }
  } else {
    console.log(
      `\n· kept: ${scratch} (\`pnpm ci:local --clean\` removes it, its containers and databases)`
    )
  }
  const failed = results.filter(r => r.status === 'failed' || r.status === 'timed out')
  if (failed.length) {
    console.log(`\n✖ ci:local: ${failed.length} of ${results.length} job(s) failed`)
    process.exit(1)
  }
  const skipped = results.filter(r => r.status === 'skipped').length
  console.log(
    `\n✔ ci:local: ${results.length - skipped} job(s) passed${skipped ? `, ${skipped} skipped` : ''}`
  )
}

await main()
