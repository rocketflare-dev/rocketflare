#!/usr/bin/env node
/**
 * `pnpm gate` — lint, typecheck, test, build: an app's checks, defined once. The pre-commit gate,
 * a copy's one CI job and a sandboxed agent's gate all run this. Steps and flags:
 * `lib/gate-lib.mjs`.
 *
 * `--changed` runs each step over what the branch changed (`lib/gate-changed.mjs` decides) — the
 * fast loop for local commits. A push gets the full gate, unless it ends with "you can push"; CI
 * never runs `--changed`.
 * `--pull-request` is CI's: a pull request of nothing but documents or a release's version runs only
 * the tests that read them (`../src/gate/untested-change.mjs`), and its step sets no `tests=all`
 * output, without which ci.yml keeps no record for main to skip its gate by.
 * `--failed` runs every step, the test step as `pnpm test --failed`: after a failed gate, the
 * fixes, then this.
 *
 * A full gate that passes records the tree it ran on (`../src/gate/gate-record.mjs`,
 * `.test-results/gate-passed.json`), so a runner about to gate the same tree can skip it; a full
 * gate that fails deletes the record.
 *
 * Each part's time goes to `.test-results/timings.ndjson` (`../src/gate/timings.mjs`).
 */
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedLint, planChanged } from '../src/gate/gate-changed.mjs'
import { changedFiles, resolveBase, workspacePackages } from '../src/gate/gate-changed-git.mjs'
import { GATE_USAGE, gateList, gateSteps, parseGateArgs } from '../src/gate/gate-lib.mjs'
import {
  buildGateRecord,
  clearGateRecord,
  GATE_RECORD_FILE,
  gateConditions,
  installMatchesLockfile,
  isFullGate,
  workingTree,
  writeGateRecord,
} from '../src/gate/gate-record.mjs'
import {
  alwaysLines,
  driverSeam,
  kitChecksInputs,
  kitChecksSummary,
  testTiers,
  tiersLine,
} from '../src/gate/test-tiers.mjs'
import { openTimings, packageWatcher } from '../src/gate/timings.mjs'
import { readTypecheckScope, typecheckCommand } from '../src/gate/typecheck-scope.mjs'
import { isDocument, localChange, pullRequestChange } from '../src/gate/untested-change.mjs'
import { isKitRepository } from '../src/repository/kit-repository.mjs'

const startedAt = Date.now()
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const KIT_APP_TYPECHECK_BIN = 'packages/kit-tools/bin/kit-app-typecheck.mjs'
/** The kit repository's gate runs verify `--strict` (`gateSteps`). */
const KIT_REPOSITORY = isKitRepository(ROOT)

const args = parseGateArgs(process.argv.slice(2))
if ('help' in args) {
  console.log(GATE_USAGE)
  process.exit(0)
}
if ('error' in args) {
  console.error(`pnpm gate: ${args.error}\n\n${GATE_USAGE}`)
  process.exit(2)
}

/** Which kit packages' tests the test step collects (`../src/gate/test-tiers.mjs`). */
function packageTests() {
  try {
    return testTiers(ROOT)
  } catch (err) {
    console.error(`pnpm gate: ${err.message}`)
    process.exit(2)
  }
}

if (args.list) {
  const tiers = packageTests()
  const kitChecks = kitChecksSummary(tiers, {
    root: ROOT,
    inputs: await kitChecksInputs(ROOT),
    seam: driverSeam(ROOT, process.env),
  })
  const list = gateList(tiers, { kitRepository: KIT_REPOSITORY, kitChecks })
  if (args.json) console.log(JSON.stringify(list, null, 2))
  else {
    for (const s of list.steps) console.log(`${s.id.padEnd(10)} ${s.command}`)
    console.log(`\n${list.packageTests.line}`)
    for (const line of kitChecks.lines) console.log(line)
    console.log(
      `driver seam: ${kitChecks.drivers.join(', ')} — ${
        kitChecks.driverSeam === 'fail'
          ? 'driver-specific code outside the seam fails'
          : 'one driver, so driver-specific code only warns'
      }`
    )
  }
  process.exit(0)
}

/** @type {Record<string, { display: string, runs: { cwd: string, command: string[], packageDir?: string }[] }>} */
const steps = Object.fromEntries(
  gateSteps({ kitRepository: KIT_REPOSITORY }).map(s => [
    s.id,
    {
      display: s.display,
      runs: [
        { cwd: '.', command: s.command },
        ...(s.after ? [{ cwd: '.', command: s.after }] : []),
      ],
    },
  ])
)
if (args.changed === null && args.steps.includes('typecheck')) {
  // In an app: without the kit packages that are still their release's.
  const scope = readTypecheckScope(ROOT, { kitRepository: KIT_REPOSITORY })
  steps.typecheck.runs[0].command = typecheckCommand(scope.skip)
  if (scope.why) steps.typecheck.display += `\n· ${scope.why}`
}
let partial = false
/** `--changed` over nothing that could change a result: its pass is enough for a push. */
let enoughToPush = false
// `TEST_FILES_FROM` narrows the test step to a list (packages/kit-tools/bin/test.mjs): said, so a
// narrowed gate never reads as the full one.
const listed = !args.failed && args.changed === null ? process.env.TEST_FILES_FROM : undefined
if (listed && steps.test) {
  steps.test.display += ` — only the tests ${listed} lists (TEST_FILES_FROM)`
  partial = args.steps.includes('test')
}
if (args.failed) {
  // What the last `pnpm test` left failing, nothing more (packages/kit-tools/src/gate/test-record.mjs).
  steps.test = {
    display: 'pnpm test --failed (what the last run left failing)',
    runs: [
      { cwd: '.', command: [process.execPath, 'packages/kit-tools/bin/test.mjs', '--failed'] },
    ],
  }
  partial = args.steps.includes('test')
}
if (args.changed !== null) {
  const base = resolveBase(ROOT, args.changed)
  if ('error' in base) {
    console.error(`pnpm gate --changed: ${base.error}`)
    process.exit(2)
  }
  const { changed, existing } = changedFiles(ROOT, base.base)
  const plan = planChanged({ changed, existing, packages: workspacePackages(ROOT) })
  console.log(
    `gate --changed: ${changed.length} path(s) since ${base.base.slice(0, 10)} (${base.label})`
  )
  if (changed.length === 0) {
    console.log('✔ nothing changed — nothing to gate')
    process.exit(0)
  }
  const local = localChange(ROOT, base.base)
  if ('files' in local) {
    enoughToPush = true
    partial = true
    console.log('· only documents, generated references or versions: no full gate is needed')
    Object.assign(
      steps,
      changedSteps(
        { lint: existing, typecheck: [], build: [], test: { web: false, packages: [] } },
        base.base
      )
    )
    steps.test = readersStep(base.base)
  } else if ('full' in plan) console.log(`· ${plan.full} — running the full gate`)
  else {
    if (changed.every(isDocument))
      console.log(`· the full gate is needed before a push: ${local.why}`)
    Object.assign(steps, changedSteps(plan, base.base))
    partial = true
  }
}

/** `--pull-request` over documents or a version alone: the files, when the tests are narrowed. */
let untested = null
if (args.pullRequest && args.steps.includes('test') && !listed) {
  const change = pullRequestChange(ROOT, process.env)
  if ('why' in change) console.log(`· every test runs: ${change.why}`)
  else {
    untested = change.files
    const shown = untested.slice(0, 10).join(', ')
    const more = untested.length > 10 ? ` and ${untested.length - 10} more` : ''
    const said =
      'most tests skipped: this pull request changes only documents or versions ' +
      `(${shown}${more}). The tests that read them run here, and every test runs on the merge.`
    console.log(`· ${said}`)
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`)
    }
    steps.test = readersStep(change.base)
  }
}

/** The test step of a change that needs only the tests that read it. */
function readersStep(base) {
  return {
    display: 'pnpm test --readers (the tests that read the changed files)',
    runs: [
      {
        cwd: '.',
        command: [process.execPath, 'packages/kit-tools/bin/test.mjs', `--readers=${base}`],
      },
    ],
  }
}

/** The root `package.json` `lint` script: what the full gate's lint step runs. */
function lintScript() {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts?.lint
  } catch {
    return undefined
  }
}

/**
 * The lint step over the changed files, with the flags of the checkout's own `lint` script
 * (`changedLint`), so `--changed` never holds an app to more than its full gate; a script it
 * cannot read runs whole.
 */
function changedLintStep(files) {
  if (files.length === 0) return { display: 'biome check on 0 file(s)', runs: [] }
  const lint = changedLint(lintScript(), files)
  if ('full' in lint) {
    return {
      display: `pnpm lint (${lint.full})`,
      runs: [{ cwd: '.', command: ['pnpm', 'lint'] }],
    }
  }
  return {
    display: `biome ${lint.args.slice(0, lint.args.length - files.length).join(' ')} on ${files.length} file(s)`,
    runs: [{ cwd: '.', command: [path.join(ROOT, 'node_modules/.bin/biome'), ...lint.args] }],
  }
}

/** The steps over a `--changed` plan; a step with no runs is reported as skipped. */
function changedSteps(plan, base) {
  return {
    lint: changedLintStep(plan.lint),
    typecheck: {
      display: `typecheck in ${plan.typecheck.join(', ') || 'no package'}`,
      runs: [
        ...plan.typecheck.map(dir => ({
          cwd: '.',
          command: ['pnpm', '--filter', `./${dir}`, 'typecheck'],
          packageDir: dir,
        })),
        // A kit package changed: the fixture app program reads it (it decides whether to run).
        ...(plan.typecheck.some(dir => dir.startsWith('packages/kit-'))
          ? [{ cwd: '.', command: [process.execPath, KIT_APP_TYPECHECK_BIN] }]
          : []),
      ],
    },
    test: {
      display: 'pnpm test --changed (the tests the change reaches)',
      runs:
        plan.test.web || plan.test.packages.length
          ? [
              {
                cwd: '.',
                command: [process.execPath, 'packages/kit-tools/bin/test.mjs', `--changed=${base}`],
              },
            ]
          : [],
    },
    build: {
      display: `build in ${plan.build.join(', ') || 'no package'}`,
      runs: plan.build.map(dir => ({
        cwd: '.',
        command: ['pnpm', '--filter', `./${dir}`, 'build'],
        packageDir: dir,
      })),
    },
  }
}

// The full gate records its pass against the tree it started on (`../src/gate/gate-record.mjs`).
const full = !untested && isFullGate(args, process.env)
const startTree = full ? workingTree(ROOT) : null

const timings = openTimings(ROOT)
timings.startFresh()
const gatePart = timings.begin({ kind: 'gate', name: 'gate', started: startedAt })
process.once('exit', code => gatePart.end(code === 0 ? 'passed' : 'failed'))

/** The steps that run one script in every package, whose output says when each starts and ends. */
const PACKAGE_STEPS = ['typecheck', 'build']

/**
 * One command of a step: its exit status. Its output goes straight to ours. Only where no terminal
 * is attached, and nothing it prints could look different, does a package step's stdout pass
 * through here to be read.
 */
function runCommand(run, id, stepKey) {
  const [bin, ...rest] = run.command
  const watcher =
    PACKAGE_STEPS.includes(id) && !run.packageDir && !process.stdout.isTTY
      ? packageWatcher(id, p => timings.write([{ key: timings.key(), parent: stepKey, ...p }]))
      : null
  const part = run.packageDir
    ? timings.begin({ kind: 'package', name: run.packageDir, parent: stepKey })
    : null
  return new Promise(resolve => {
    const child = spawn(bin, rest, {
      cwd: path.join(ROOT, run.cwd),
      env: { ...process.env, ...timings.envFor(stepKey) },
      stdio: ['inherit', watcher ? 'pipe' : 'inherit', 'inherit'],
    })
    child.stdout?.on('data', chunk => {
      process.stdout.write(chunk)
      watcher?.data(chunk)
    })
    const finish = status => {
      part?.end(status === 0 ? 'passed' : 'failed')
      if (!watcher) return resolve(status)
      watcher.end()
      // The next command writes to the same place: ours first.
      process.stdout.write('', () => resolve(status))
    }
    child.on('error', () => finish(1))
    child.on('close', code => finish(code ?? 1))
  })
}

const failed = []
const stepTimes = []
for (const id of args.steps) {
  const step = steps[id]
  if (!step) continue
  const part = timings.begin({ kind: 'step', name: id, parent: gatePart.key })
  if (failed.length && !args.keepGoing) {
    part.end('skipped')
    continue
  }
  console.log(`\n━━ gate: ${id} ━━ ${step.display}`)
  if (step.runs.length === 0) {
    console.log('· nothing to do for this change')
    stepTimes.push(`${id} skipped`)
    part.end('skipped')
    continue
  }
  const started = Date.now()
  let status = 0
  for (const run of step.runs) {
    status = await runCommand(run, id, part.key)
    if (status !== 0) break
  }
  const seconds = Math.round((Date.now() - started) / 1000)
  stepTimes.push(`${id} ${seconds}s${status === 0 ? '' : ' ✖'}`)
  part.end(
    status === 0 ? 'passed' : 'failed',
    id === 'test' ? { ran: partial || untested ? 'some' : 'all' } : {}
  )
  if (status !== 0) failed.push(id)
}

console.log(`\ngate: ${stepTimes.join(' · ')}`)
if (args.steps.includes('test')) {
  const tiers = packageTests()
  console.log(`· ${tiersLine(tiers)}`)
  for (const line of alwaysLines(tiers, { root: ROOT, inputs: await kitChecksInputs(ROOT) })) {
    console.log(`· ${line}`)
  }
}
if (failed.length) {
  if (full) clearGateRecord(ROOT)
  console.error(`✖ pnpm gate failed: ${failed.join(', ')}`)
  process.exit(1)
}
if (full) recordPass()
if (full && args.pullRequest && process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'tests=all\n')
}
console.log(
  untested
    ? '✔ pnpm gate passed, with only the tests that read this change'
    : !partial
      ? '✔ pnpm gate passed'
      : enoughToPush && args.steps.includes('test')
        ? '✔ pnpm gate --changed passed: only documents, generated references or versions changed, so you can push'
        : `✔ pnpm gate ${args.failed ? '--failed' : listed ? 'over TEST_FILES_FROM' : '--changed'} passed — run the full \`pnpm gate\` before you push`
)

/** Record the full gate's pass, unless the tree it ran on can no longer be named as one. */
function recordPass() {
  const end = workingTree(ROOT)
  const why =
    !startTree || 'error' in startTree
      ? `cannot name the tree (${startTree?.error ?? 'unknown'})`
      : 'error' in end || end.tree !== startTree.tree
        ? 'the tree changed while the gate ran (commit or revert what changed, then gate again)'
        : installMatchesLockfile(ROOT) === false
          ? 'node_modules is not the lockfile’s install (run `pnpm install`)'
          : null
  if (why || 'error' in end) {
    clearGateRecord(ROOT)
    console.log(`· pass not recorded: ${why}`)
    return
  }
  writeGateRecord(
    ROOT,
    buildGateRecord({ tree: end.tree, conditions: gateConditions(process.env) })
  )
  console.log(`· recorded: passed on tree ${end.tree.slice(0, 9)} (${GATE_RECORD_FILE})`)
}
