#!/usr/bin/env node
/**
 * `pnpm test` — the one full test run, and the `test` step of `pnpm gate`. What it runs, and on
 * which target, is decided in `packages/kit-tools/src/gate/internal/test-plan.mjs`; this file prints the target, starts the
 * compose database when the target is local, and runs the steps. On a machine with cores to share
 * the steps run side by side, one lane a test database (`laneWorkers`); a failure starts no further
 * step, and the ones running finish. `TEST_PARALLEL=off` runs them in turn.
 *
 * `pnpm test <suite…> [file…]` is the inner loop: `api`, `ui`, `config`, `driver` (and `kit-only`
 * in the kit), each its shared and isolated vitest projects together, narrowed to any file paths or
 * filters given, under the suite driver. A path alone runs it in whichever project holds it.
 * `pnpm test web` is the full plan without the other packages.
 *
 * `--kit <id>[,<id>…]|all` adds kit packages' own tests to the run (in an app none are collected,
 * an edited one included: CONCEPTS §13.6); it sets `TEST_KIT_PACKAGES`, the same switch. With it a
 * failing step does not stop the run, so the named packages' tests run even when the app's fail;
 * the run still exits 1, naming every step that failed. Given only plugin folders and no suite or
 * file, it runs those plugins' tests and nothing else. The `apps/web` `test:*` scripts
 * are one-line aliases for these, so no `package.json` names a vitest project.
 *
 * `--changed=<base>` (what `pnpm gate --changed` runs) narrows the run to the tests the change
 * reaches: vitest's import graph, plus the tests that read the repository through the
 * filesystem and may be about the change (`// @covers`, `readerRuns` in `src/gate/gate-changed.mjs`).
 *
 * `--failed` re-runs what the last full run left failing: each web step narrowed to its failed
 * files, a step that failed outside any file or never ran whole (`src/gate/test-record.mjs`).
 * A full run and a `--failed` run replace the record (`.test-results/last-failed.json`); the inner
 * loop and `--changed` leave it alone.
 *
 * `TEST_FILES_FROM=<file>` narrows a full run to the test files the file lists, one path or glob a
 * line (`planListedTests`): the other packages, then each listed web file in its own project. A
 * line that matches nothing fails the run.
 *
 * A run that uses the shared test servers takes the machine-wide lock first
 * (`src/gate/test-lock.mjs`): a second checkout's run waits, naming the holder.
 * `--no-wait` fails instead; `RF_TEST_LOCK=off` skips the lock.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { planChanged, selectTests } from '../src/gate/gate-changed.mjs'
import { changedFiles, fsHelpers, workspacePackages } from '../src/gate/gate-changed-git.mjs'
import { hostGitDir } from '../src/gate/host-git.mjs'
import { testsReaching } from '../src/gate/import-graph.mjs'
import {
  COMPOSE_FILE,
  envTestDatabasePort,
  explainProxyLog,
  failureHint,
  laneOf,
  laneWorkers,
  PKG_VITEST_CONFIG,
  parseTestList,
  planListedTests,
  planSelectedTests,
  planSuites,
  planTests,
  proxyUrl,
  SUITES,
  TARGET_HINT,
  TEST_FILES_ENV,
  testPorts,
  VITEST_CONFIG,
  vitestCommand,
  WEB_DIR,
} from '../src/gate/internal/test-plan.mjs'
import { applyCheckoutDatabase, envTestDatabaseUrl, envTestValue } from '../src/gate/test-db.mjs'
import { acquireTestLock, lockFile } from '../src/gate/test-lock.mjs'
import {
  buildRecord,
  failedFilesOf,
  planFailed,
  RECORD_FILE,
  stepTiming,
  timingText,
  withResultsReporter,
} from '../src/gate/test-record.mjs'
import {
  alwaysLines,
  driverSeam,
  KIT_TESTS_ENV,
  kitChecksInputs,
  kitRequest,
  takeKitFlag,
  testTiers,
  tiersLine,
} from '../src/gate/test-tiers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const COMPOSE_TEXT = existsSync(path.join(ROOT, COMPOSE_FILE))
  ? readFileSync(path.join(ROOT, COMPOSE_FILE), 'utf8')
  : ''
const ENV_TEST_FILE = path.join(ROOT, WEB_DIR, '.env.test')
const ENV_TEST_TEXT = existsSync(ENV_TEST_FILE) ? readFileSync(ENV_TEST_FILE, 'utf8') : ''
// The ports this checkout's compose file publishes: a copy may move them off the kit's :5433 /
// :4433 so it never shares another checkout's servers (#178).
const PORTS = testPorts(COMPOSE_TEXT)
const PROXY = proxyUrl(PORTS.proxy)

function run(command, { cwd = ROOT, env = {}, quiet = false } = {}) {
  const [bin, ...args] = command
  const result = spawnSync(bin, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: quiet ? 'ignore' : 'inherit',
  })
  // Interrupted (Ctrl-C reaches the child too): 130, which the record treats as no result.
  if (result.signal) return 130
  return result.status ?? 1
}

function fail(message) {
  console.error(`\n✖ pnpm test: ${message}`)
  process.exit(1)
}

/** stdout of a command, or null when it fails. */
function capture(command) {
  const [bin, ...args] = command
  const result = spawnSync(bin, args, { cwd: ROOT, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

// vitest under an older Node dies on startup with `code.charCodeAt is not a function` — Vite's
// source-map handler failing on the real error — which says nothing about the cause.
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor < 26) {
  fail(
    `Node ${process.versions.node} is on PATH; the kit needs Node 26 (\`nvm use\` reads .nvmrc).`
  )
}

/** The container publishing `port`, or null. */
function holderOf(port) {
  const out = capture(['docker', 'ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'])
  return out ? out.split('\n')[0] : null
}

/**
 * Another checkout's test containers already hold the ports (every copy of the kit publishes
 * :5433 and :4433 unless it moved them in its compose file): reuse them instead of failing
 * `compose up`. This checkout's own database there is created by the suite's global setup
 * (`ensureTestDatabase`), as it is in our own containers. Returns true when the shared servers are
 * in use.
 */
function reuseSharedTestServers() {
  const ours = new Set([...COMPOSE_TEXT.matchAll(/container_name:\s*(\S+)/g)].map(m => m[1]))
  const pg = holderOf(PORTS.postgres)
  const proxy = holderOf(PORTS.proxy)
  if ((!pg || ours.has(pg)) && (!proxy || ours.has(proxy))) return false
  if (!pg || !proxy) {
    fail(
      `:${PORTS.postgres} is held by ${pg ?? 'nothing'} and :${PORTS.proxy} by ${proxy ?? 'nothing'} — ` +
        "another checkout's test containers are half up. `pnpm dev:db:status` lists them; start or " +
        'stop that pair.'
    )
  }
  const url = new URL(envTestDatabaseUrl(ENV_TEST_TEXT) ?? '')
  const user = decodeURIComponent(url.username)
  const psql = sql => ['docker', 'exec', pg, 'psql', '-U', user, '-d', 'postgres', '-tAc', sql]
  if (capture(psql('select 1')) === null) {
    fail(
      `cannot reach Postgres in ${pg} as ${user} — is it another app's test server with other credentials?`
    )
  }
  console.log(`· test servers: reusing ${pg} + ${proxy}`)
  return true
}

/**
 * `vitest list --filesOnly --json` in apps/web, as repo-relative `{ file, project }`: the web
 * projects, and the package projects over the fixture app when a package runs there.
 */
async function vitestList(extra) {
  const configs = FIXTURE ? [VITEST_CONFIG, PKG_VITEST_CONFIG] : [VITEST_CONFIG]
  return (await Promise.all(configs.map(config => vitestListOf(extra, config)))).flat()
}

function vitestListOf(extra, config) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-gate-list-'))
  const out = path.join(dir, 'list.json')
  const [bin, ...args] = vitestCommand('list', ['--filesOnly', `--json=${out}`, ...extra], config)
  return new Promise(resolve => {
    const child = spawn(bin, args, {
      cwd: path.join(ROOT, WEB_DIR),
      env: { ...process.env, NODE_ENV: 'test' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', d => {
      stderr += d
    })
    child.on('close', code => {
      const list = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null
      rmSync(dir, { recursive: true, force: true })
      if (code !== 0 || !list) fail(`vitest list failed:\n${stderr.slice(-2000)}`)
      resolve(list.map(t => ({ file: path.relative(ROOT, t.file), project: t.projectName })))
    })
  })
}

async function changedPlan(base) {
  const { changed, existing } = changedFiles(ROOT, base)
  const decided = planChanged({ changed, existing, packages: workspacePackages(ROOT) })
  if ('full' in decided) {
    console.log(`· ${decided.full} — running every test`)
    return null
  }
  let projects = {}
  if (decided.test.web) {
    // The import scan answers in under a second; vitest compiles every file to say the same, and
    // is asked only when the scan is not sure.
    const reached = testsReaching(ROOT, changed)
    if ('fallback' in reached) console.log(`· asking vitest what to run: ${reached.fallback}`)
    const [all, asked] = await Promise.all([
      vitestList([]),
      'fallback' in reached ? vitestList([`--changed=${base}`]) : null,
    ])
    const related = asked ?? all.filter(t => reached.tests.has(t.file))
    const sources = Object.fromEntries(
      [...new Set(all.map(t => t.file))].map(f => [f, readFileSync(path.join(ROOT, f), 'utf8')])
    )
    const chosen = selectTests({ all, related, sources, changed, fsHelpers: fsHelpers(ROOT) })
    // vitest runs in apps/web: hand it absolute paths, which match exactly one file each.
    projects = Object.fromEntries(
      Object.entries(chosen).map(([p, files]) => [p, files.map(f => path.join(ROOT, f))])
    )
  }
  return planSelectedTests(process.env, {
    projects,
    packages: decided.test.packages,
    proxy: PROXY,
    seam: SEAM,
  })
}

/**
 * Whether the driver seam is harm here (`driverSeam`): two drivers run the `driver` project under
 * both; one skips the second pass with a kit-check warning.
 */
const SEAM = driverSeam(ROOT, process.env)

// `--kit <id>[,<id>…]|all`: kit packages' own tests for this run (CONCEPTS §13.6). The same switch
// as `TEST_KIT_PACKAGES`, which it sets, so the vitest configs and the record read one answer.
const taken = takeKitFlag(process.argv.slice(2))
if ('error' in taken) fail(taken.error)
const asked = taken.kit
  ? kitRequest(ROOT, taken.kit, testTiers(ROOT, { env: {}, edits: false }))
  : { kit: null, only: [] }
if ('error' in asked) fail(asked.error)
if (asked.kit) {
  const before = process.env[KIT_TESTS_ENV]
  process.env[KIT_TESTS_ENV] = before ? `${before},${asked.kit}` : asked.kit
}
const argv = taken.argv
const changedArg = argv.find(a => a.startsWith('--changed='))
const failedMode = argv.includes('--failed')
const noWait = argv.includes('--no-wait')

// The tests start git thousands of times: past macOS's launcher, which triples each call.
const gitDir = hostGitDir()
if (gitDir) process.env.PATH = `${gitDir}${path.delimiter}${process.env.PATH}`

const kitOnly = existsSync(path.join(ROOT, WEB_DIR, 'tests/kit-only'))
// Whether a kit package's tests run over the test kit's fixture app in this run (every listed one
// in the kit; the ones `--kit` names in an app): the package steps.
let FIXTURE_PACKAGES = []
try {
  FIXTURE_PACKAGES = testTiers(ROOT).fixture ?? []
} catch {}
const FIXTURE = FIXTURE_PACKAGES.length > 0
// Paths arrive relative to the caller (`pnpm web test:api tests/api/x.test.ts` runs in apps/web,
// `pnpm test api apps/web/tests/api/x.test.ts` at the root); vitest runs in apps/web, so an
// existing path is handed over absolute. Anything else is a vitest name filter, passed as given.
const callerDir = process.env.INIT_CWD ?? process.cwd()
const OWN_FLAGS = new Set(['--failed', '--no-wait'])
const positional = argv.filter(a => !a.startsWith('--changed') && !OWN_FLAGS.has(a))
if (failedMode && (positional.length || changedArg)) {
  fail('--failed takes no suite, file or --changed: it re-runs what the last run recorded')
}
if (positional.length === 0 && !failedMode && !changedArg)
  positional.push(...asked.only.map(dir => path.join(ROOT, dir)))
const RECORD_PATH = path.join(ROOT, RECORD_FILE)

/** `pnpm test --failed`: the plan from the record, or an exit when there is nothing to run. */
function failedPlan() {
  let record = null
  if (existsSync(RECORD_PATH)) {
    try {
      record = JSON.parse(readFileSync(RECORD_PATH, 'utf8'))
    } catch {
      record = { version: 0 }
    }
  }
  const p = planFailed(process.env, record, { root: ROOT })
  if ('nothing' in p) {
    console.log(`✔ pnpm test --failed: ${p.nothing} — nothing to run`)
    process.exit(0)
  }
  return p
}

/**
 * `TEST_FILES_FROM=<file>`: the full run over the test files the file lists (one path or glob a
 * line). Only a whole run reads it: `--failed`, `--changed` and the inner loop name their own files.
 */
async function listedPlan(file) {
  const listPath = path.resolve(callerDir, file)
  if (!existsSync(listPath)) fail(`${TEST_FILES_ENV}=${file}: no such file`)
  const patterns = parseTestList(readFileSync(listPath, 'utf8'))
  return planListedTests(process.env, {
    all: await vitestList([]),
    patterns,
    root: ROOT,
    proxy: PROXY,
    seam: SEAM,
  })
}
const listFile =
  !failedMode && !changedArg && positional.length === 0 ? process.env[TEST_FILES_ENV] || null : null

const suites = positional.filter(a => a in SUITES)
const files = positional
  .filter(a => !(a in SUITES) && a !== 'web')
  .map(a => (existsSync(path.resolve(callerDir, a)) ? path.resolve(callerDir, a) : a))
const plan =
  (failedMode && failedPlan()) ||
  (changedArg && (await changedPlan(changedArg.slice('--changed='.length)))) ||
  (listFile && (await listedPlan(listFile))) ||
  (positional.length === 1 && positional[0] === 'web'
    ? planTests(process.env, { kitOnly, webOnly: true, proxy: PROXY, seam: SEAM })
    : positional.length
      ? planSuites(process.env, {
          suites,
          files,
          kitOnly,
          proxy: PROXY,
          fixture: FIXTURE_PACKAGES,
        })
      : planTests(process.env, { kitOnly, fixture: FIXTURE, proxy: PROXY, seam: SEAM }))
if ('error' in plan) fail(plan.error)
/** A full run (a listed one too) and a `--failed` run replace the record; the inner loop and `--changed` do not. */
const recording =
  failedMode ||
  (!changedArg && (positional.length === 0 || (positional.length === 1 && positional[0] === 'web')))

console.log(plan.banner)
// Which kit packages' tests the projects collect (every one in the kit; in an app, the ones
// `--kit` / `TEST_KIT_PACKAGES` asks for): said once, so a run never looks like more than it was.
// And the kit checks every run collects (the always tier), with the app's inputs to them.
try {
  const tiers = testTiers(ROOT)
  console.log(`· ${tiersLine(tiers)}`)
  for (const line of alwaysLines(tiers, { root: ROOT, inputs: await kitChecksInputs(ROOT) })) {
    console.log(`· ${line}`)
  }
} catch (err) {
  fail(err.message)
}
if (plan.target === 'local') {
  // What apps/web/vitest.config.ts will choose: shown, not set — vitest sets it for itself.
  const chosen = applyCheckoutDatabase(
    { DATABASE_URL: envTestDatabaseUrl(ENV_TEST_TEXT) ?? undefined },
    { envTestText: ENV_TEST_TEXT }
  )
  if (chosen) console.log(`· test database: ${chosen.name} (this checkout's, ${chosen.path})`)
}

// One heavy run at a time on the shared test servers (`src/gate/test-lock.mjs`): a run
// that starts them, or a whole suite on them; a run narrowed to files is light and does not wait.
const suiteRun =
  !failedMode &&
  !changedArg &&
  positional.length > 0 &&
  !(positional.length === 1 && positional[0] === 'web')
if (plan.target === 'local' && (plan.compose || (suiteRun && files.length === 0))) {
  const lock = await acquireTestLock({
    file: lockFile(PORTS.postgres),
    checkout: ROOT,
    command: `pnpm test ${argv.join(' ')}`.trim(),
    wait: !noWait,
  })
  if ('error' in lock) fail(lock.error)
}

if (plan.compose) {
  // The suite connects where `.env.test` says; the runner starts what the compose file says. When
  // they disagree, the database comes up on one port and every test waits on the other, failing
  // as "Database not ready after 15 attempts" with nothing naming the cause.
  const envPort = envTestDatabasePort(ENV_TEST_TEXT)
  if (envPort !== null && envPort !== PORTS.postgres) {
    fail(
      `${WEB_DIR}/.env.test connects to :${envPort}, but ${COMPOSE_FILE} publishes the test ` +
        `Postgres on :${PORTS.postgres}. Make them the same port (DATABASE_URL and APP_DATABASE_URL).`
    )
  }
  if (run(['docker', 'info'], { quiet: true }) !== 0) {
    fail(`Docker is not running, and a local target needs it. ${TARGET_HINT}`)
  }
  // `--wait` blocks until both health checks pass; a no-op when they are already up. Never torn
  // down: the next run reuses it, and `pnpm test:db:down` is there for whoever wants it gone.
  const up = reuseSharedTestServers()
    ? 0
    : run(['docker', 'compose', '-f', COMPOSE_FILE, '--profile', 'neon', 'up', '-d', '--wait'], {
        quiet: false,
      })
  if (up !== 0) {
    fail(
      'the test database did not start (docker compose up failed above). Another checkout holding ' +
        `:${PORTS.postgres} or :${PORTS.proxy} is the usual cause: \`pnpm dev:db:status\` lists them.`
    )
  }
}

/**
 * A step under `neon` failed on a local target: print what the proxy logged meanwhile. Its every
 * backend failure reaches the tests as one 500, "Control plane request failed", which names no
 * cause; the proxy's own log does (`explainProxyLog`).
 */
function explainProxy(sinceSeconds) {
  const proxy = holderOf(PORTS.proxy)
  if (!proxy) return
  const result = spawnSync('docker', ['logs', '--since', String(sinceSeconds), proxy], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  const lines = explainProxyLog(`${result.stdout ?? ''}\n${result.stderr ?? ''}`)
  if (!lines.length) return
  console.error(`\n· the Neon proxy (${proxy}) logged, while that step ran:`)
  for (const line of lines) console.error(`  ${line}`)
}

/**
 * The kit repository's own whole run goes in a Linux container beside the test Postgres on a Mac
 * (the module's header says why). An app has no such file, and runs here.
 */
const BOX_MODULE = path.join(ROOT, 'scripts/lib/test-container.mjs')
let box = null
if (recording && plan.compose && kitOnly && existsSync(BOX_MODULE)) {
  const { openTestContainer, REPORTS_DIR, wantsContainer } = await import(BOX_MODULE)
  if (wantsContainer()) {
    const opened = openTestContainer({
      root: ROOT,
      postgres: holderOf(PORTS.postgres),
      proxy: holderOf(PORTS.proxy),
      proxyPort: PORTS.proxy,
      databaseUrl: envTestDatabaseUrl(ENV_TEST_TEXT),
      appDatabaseUrl: envTestValue(ENV_TEST_TEXT, 'APP_DATABASE_URL') ?? '',
    })
    if ('why' in opened)
      console.log(`· test container: not used (${opened.why}); running on the Mac`)
    else {
      box = { ...opened, reports: path.join(ROOT, REPORTS_DIR) }
      process.once('exit', () => box.close())
    }
  }
}

const resultsDir = mkdtempSync(path.join(box ? box.reports : tmpdir(), 'rf-test-results-'))
/** @type {import('../src/gate/test-record.mjs').StepResult[]} */
const results = []
/** Each step that ran, with its time: the summary says how much of it came before any test. */
let timings = []
let failedStep = null
const failedSteps = []
// `--kit`: the package's tests are what was asked for, so an app step that fails before them does
// not skip them.
const keepGoing = Boolean(taken.kit)
// With the container, the steps on no database go there, where the tests that start git are, and
// the rest run here beside them: the machine has more cores than its Docker VM.
const inBox = step => Boolean(box) && ['app', 'kit'].includes(laneOf(step))
const workers = laneWorkers(
  { ...plan, steps: plan.steps.filter(s => !inBox(s)) },
  { cores: availableParallelism(), kitOnly, env: process.env }
)
const inTurn = process.env.TEST_PARALLEL === 'off' || !(box || workers)
let interrupted = false

/**
 * One step's process. Alone, it writes straight to the terminal; beside others, its output is kept
 * and printed whole when it ends, so two runs' lines never mix.
 */
function runStep(command, { cwd, env, beside }) {
  const [bin, ...args] = command
  return new Promise(resolve => {
    const child = spawn(bin, args, {
      cwd,
      env: {
        ...process.env,
        ...(beside && process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: '1' } : {}),
        ...env,
      },
      stdio: beside ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    const output = []
    child.stdout?.on('data', d => output.push(d))
    child.stderr?.on('data', d => output.push(d))
    child.on('error', err => resolve({ status: 1, output: [Buffer.from(`${err.message}\n`)] }))
    child.on('close', (code, signal) => resolve({ status: signal ? 130 : (code ?? 1), output }))
  })
}

async function takeStep(step, i) {
  if (failedStep && !keepGoing) {
    results[i] = { status: 'not-run' }
    return
  }
  console.log(`\n▶ ${step.label}`)
  const started = Math.floor(Date.now() / 1000)
  const reportFile = path.join(resultsDir, `step-${i}.json`)
  const command =
    recording && step.projects
      ? withResultsReporter(step.command, reportFile, {
          githubActions: process.env.GITHUB_ACTIONS === 'true',
        })
      : step.command
  const startedMs = Date.now()
  const boxed = inBox(step)
  const count = process.env.TEST_MAX_WORKERS || (boxed ? box.workers : workers?.[laneOf(step)])
  const env = { ...(count ? { TEST_MAX_WORKERS: String(count) } : {}), ...step.env }
  const { status, output } = await runStep(
    boxed ? box.wrap(command, { cwd: step.cwd, env }) : command,
    {
      cwd: path.join(ROOT, step.cwd),
      env: boxed ? {} : env,
      beside: !inTurn,
    }
  )
  if (!inTurn) {
    const took = ((Date.now() - startedMs) / 1000).toFixed(1)
    console.log(`\n${status === 0 ? '✔' : '✖'} ${step.label} (${took}s)`)
    // Written before the next line of ours: a pipe takes a large write in pieces.
    await new Promise(done => process.stdout.write(Buffer.concat(output), done))
  }
  let report = null
  try {
    if (existsSync(reportFile)) report = JSON.parse(readFileSync(reportFile, 'utf8'))
  } catch {}
  timings[i] = {
    label: step.label,
    ...stepTiming(report, { started: startedMs, ended: Date.now() }),
  }
  if (status === 130 || interrupted) {
    rmSync(resultsDir, { recursive: true, force: true })
    fail(`${step.label} was interrupted (the record of the last run is unchanged)`)
  }
  if (status === 0) {
    results[i] = { status: 'passed' }
    return
  }
  const files = report ? failedFilesOf(report, ROOT) : []
  results[i] = { status: 'failed', files }
  const hint = failureHint(step)
  if (hint) console.error(`\n· ${hint}`)
  if (plan.target === 'local' && step.env.DATABASE_DRIVER === 'neon') explainProxy(started)
  failedStep ??= step.label
  failedSteps.push(step.label)
}

// Ctrl-C reaches the children too: wait for the one it ends, which says so.
process.on('SIGINT', () => {
  interrupted = true
})
const laneFor = step =>
  inTurn ? 'all' : inBox(step) ? 'container' : workers ? laneOf(step) : 'here'
const numbered = plan.steps.map((step, i) => ({ step, i, lane: laneFor(step) }))
if (!inTurn) {
  const counts = Object.entries({ ...workers, ...(box ? { container: box.workers } : {}) })
  console.log(
    `· steps side by side (workers: ${counts.map(([lane, n]) => `${lane} ${n}`).join(', ')}), ` +
      'each output printed when its step ends; TEST_PARALLEL=off runs them in turn'
  )
}
await Promise.all(
  [...new Set(numbered.map(s => s.lane))].map(async lane => {
    for (const s of numbered) if (s.lane === lane) await takeStep(s.step, s.i)
  })
)
rmSync(resultsDir, { recursive: true, force: true })
// The fixed cost a step pays before any test (`stepTiming`: vitest and its config, then global
// setup and the workers), said so a rise in it shows.
timings = timings.filter(Boolean)
if (timings.length) {
  const width = Math.max(...timings.map(t => t.label.length))
  console.log(
    '\n· step times (startup: vitest and its config · setup: global setup, workers, first imports)'
  )
  for (const t of timings) console.log(`  ${t.label.padEnd(width)}  ${timingText(t)}`)
}
if (recording) {
  const record = buildRecord({
    plan,
    results,
    root: ROOT,
    testKitPackages: process.env.TEST_KIT_PACKAGES ?? null,
  })
  mkdirSync(path.dirname(RECORD_PATH), { recursive: true })
  writeFileSync(RECORD_PATH, `${JSON.stringify(record, null, 2)}\n`)
  if (record.steps.length) {
    const n = record.steps.reduce((sum, s) => sum + s.files.length, 0)
    console.log(
      `\n· recorded ${n} failed file(s) in ${record.steps.length} step(s) (${RECORD_FILE}): ` +
        '`pnpm test --failed` re-runs only them'
    )
    for (const s of record.steps) {
      for (const f of s.files) console.log(`  ${f}`)
      if (!s.files.length) console.log(`  ${s.label} (whole)`)
    }
  }
}
if (failedStep) fail(`${failedSteps.join('; ')} failed`)
for (const note of plan.notes) console.log(`\n· ${note}`)
console.log(`\n✔ pnpm test: ${plan.steps.length} step(s) passed (${plan.target})`)
