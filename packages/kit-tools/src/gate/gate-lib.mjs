/**
 * `pnpm gate` — an app's checks, defined once (docs/CONCEPTS.md §4). The same command is the
 * pre-commit gate on a laptop and the one job in a copy's CI; a runner that drives it step by step
 * reads `--list --json` (contract: `packages/shared/src/gate.ts`). `packages/kit-tools/bin/gate.mjs` executes;
 * this file holds the steps and the argument rules, unit-tested in
 * `packages/kit-tools/tests/config/gate.test.ts`.
 *
 * There is deliberately no step for generated files: `typecheck` regenerates
 * `worker-configuration.d.ts` (commit what changes), the plugin surface diff
 * (`packages/kit-tools/plugin-surface.json`, `docs/plugin-api.md`) is the kit's own check (kit.yml), and
 * `pnpm plugin check` runs at `plugin add|upgrade` and in plugin CI.
 */

import { PARALLEL_CORES } from './internal/test-plan.mjs'
import { KIT_TESTS_ENV, tiersLine } from './test-tiers.mjs'

export const GATE_LIST_SCHEMA_VERSION = 1

/** In run order. `command` is argv; `database` means the step needs a test database. */
export const GATE_STEPS = Object.freeze([
  // First: a tenth of a second. In an app it reports the package files the app edited or an
  // upgrade held, and fails only when it cannot read the tree; in the kit repository `gateSteps`
  // adds `--strict`, which holds the tree to release.json.
  {
    id: 'verify',
    command: ['pnpm', 'kit:verify'],
    display: 'pnpm kit:verify',
    database: false,
  },
  {
    id: 'lint',
    command: ['pnpm', 'lint'],
    display: 'biome check . --error-on-warnings',
    database: false,
  },
  // `pnpm -r typecheck`: web runs `wrangler types` first, so it always compiles against fresh types.
  // In an app the gate leaves out the kit packages that are still their release's (`typecheck-scope.mjs`).
  // Then (`after`) the kit's own program, the fixture app: the kit wires it here, never in an app's
  // script (`kitAppTypecheckPlan`).
  {
    id: 'typecheck',
    command: ['pnpm', 'typecheck'],
    after: ['node', 'packages/kit-tools/bin/kit-app-typecheck.mjs'],
    display: "pnpm -r typecheck, then the kit's fixture app program",
    database: false,
  },
  // packages/kit-tools/bin/test.mjs: the target and the database (internal/test-plan.mjs).
  { id: 'test', command: ['pnpm', 'test'], display: 'pnpm test', database: true },
  // web: vite build (the UI and the Worker) + a dry-run `wrangler deploy -c dist/api/wrangler.json`; cli: tsc.
  { id: 'build', command: ['pnpm', 'build'], display: 'pnpm -r build', database: false },
])

/**
 * The kit's fixture app program (`packages/kit-testkit/kit-app/` and the package tests run over
 * it): its own TypeScript program, so an app's types never reach it.
 */
export const KIT_APP_PROGRAM = 'apps/web/tsconfig.kit-app.json'

/**
 * Whether the gate typechecks the fixture app's program, and why: `{ run, why, edited }`.
 *
 * The program is the kit's code (the fixture, the packages' tests) over the checkout's packages.
 * The kit repository runs it always: it is the kit's check. In an app the release typechecked it
 * over the very same packages, so it can fail only through an edit to one: an app that edited no
 * kit package skips it; one that did runs it, and a failure is the edit's (`kitAppFailureLines`).
 * A checkout `kit:verify` cannot read runs it (strict when unsure). No program, nothing to run.
 * @param {{ hasProgram: boolean, kitRepository: boolean, edited: string[] | null }} input
 *   `edited`: the kit packages the app edited (`kit:verify`), null when it cannot tell
 */
export function kitAppTypecheckPlan({ hasProgram, kitRepository, edited }) {
  if (!hasProgram) return { run: false, why: `no ${KIT_APP_PROGRAM}`, edited: [] }
  if (kitRepository) return { run: true, why: 'the kit repository', edited: [] }
  if (edited === null) {
    return { run: true, why: 'kit:verify cannot tell which kit packages are edited', edited: [] }
  }
  if (edited.length === 0) {
    return {
      run: false,
      why: 'no kit package is edited, and the release typechecked it over these packages',
      edited: [],
    }
  }
  return { run: true, why: `the app edited ${edited.join(', ')}`, edited }
}

/**
 * What the gate says under a failed fixture app program in an app: the packages the errors name,
 * each marked when the app edited it, and that the failure is the edit's to fix. `output` is
 * tsc's.
 * @param {string} output
 * @param {string[]} edited
 */
export function kitAppFailureLines(output, edited) {
  const named = new Set()
  for (const m of output.matchAll(/(?:^|[\s/])packages\/([a-z0-9-]+)\/[^\s(:]+\(\d+,\d+\)/gm)) {
    named.add(m[1])
  }
  const where = [...named]
    .sort()
    .map(id => (edited.includes(id) ? `${id} (edited)` : id))
    .join(', ')
  return [
    `✖ The kit's fixture app program (${KIT_APP_PROGRAM}) does not typecheck over this app's edits to ${edited.join(', ')}.`,
    "  The release typechecks it over its own packages, so each error comes from an edit: in the edited file, or in the kit's code or tests that rely on what it changed.",
    ...(where ? [`  Errors in: ${where}.`] : []),
    `  Fix the edit; for a change you meant, run the package's tests (\`pnpm test --kit ${edited.join(',')}\`) and carry the change into what fails.`,
  ]
}

/** The verify step's command in the kit repository: any difference means a stale release.json. */
export const KIT_VERIFY_COMMAND = Object.freeze(['pnpm', 'kit:verify', '--strict'])

/**
 * The steps for one checkout: the same as `GATE_STEPS`, but the kit repository (`.rocketflare.json`
 * `app: null`) runs verify `--strict`.
 * @param {{ kitRepository?: boolean }} [options]
 */
export function gateSteps({ kitRepository = false } = {}) {
  if (!kitRepository) return GATE_STEPS
  return GATE_STEPS.map(s =>
    s.id === 'verify'
      ? { ...s, command: [...KIT_VERIFY_COMMAND], display: KIT_VERIFY_COMMAND.join(' ') }
      : s
  )
}

/**
 * The two steps a whole gate runs at the same time, or null for every step in turn. `typecheck`
 * leaves processors idle while packages wait for each other, and so do the tests. Neither needs what
 * the other writes: the one file `typecheck` writes is committed (`worker-configuration.d.ts`), and
 * a check that reads it beside an uncommitted change to a toml reads the version before. `build`
 * stays last: it clears the folder a test may read.
 *
 * Only on a machine with cores to share (the number the tests' own lanes start at), and only with
 * no terminal: there the second step's output would have to wait, which a person watching would
 * take for a stop. `GATE_PARALLEL=off` runs them in turn.
 * @param {{ steps: string[], whole: boolean, cores: number, terminal: boolean,
 *   env?: Record<string, string | undefined> }} input `whole`: neither `--changed` nor `--failed`
 * @returns {[string, string] | null} the one printed as it runs, then the one held
 */
export function stepsSideBySide({ steps, whole, cores, terminal, env = {} }) {
  if (!whole || terminal || cores < PARALLEL_CORES || env.GATE_PARALLEL === 'off') return null
  return steps.includes('typecheck') && steps.includes('test') ? ['typecheck', 'test'] : null
}

export const GATE_USAGE = `usage: pnpm gate [step…] [--skip <step>]… [--keep-going] [--changed[=<ref>] | --failed | --pull-request] | --list [--json]

  pnpm gate                 every step, in order, stopping at the first failure
  pnpm gate test build      just those steps (still in gate order)
  pnpm gate --skip test     every step but that one (for iterating locally — CI never skips)
  pnpm gate --keep-going    run every step and report every failure
  pnpm gate --changed       only what the branch changed (since the merge base with origin/main,
                            plus uncommitted files) — for local commits. Its last line says
                            whether that is enough to push (only documents changed) or the
                            full gate runs first. --changed=<ref> names the base
  pnpm gate --failed        every step, the test step only over what the last \`pnpm test\` left
                            failing (\`pnpm test --failed\`); the full gate runs before a push
  pnpm gate --pull-request  for CI: every step; on a pull request of nothing but documents or a
                            release's version, the test step runs only the tests that read them
  pnpm gate --list [--json] the steps; --json is the contract a step-by-step runner reads

steps: ${GATE_STEPS.map(s => s.id).join(', ')}`

/**
 * The `--list --json` document. `tiers` (`test-tiers.mjs`) adds `packageTests`: which kit packages'
 * tests the test step collects, which it leaves out, and the line `pnpm test` prints about them.
 * `kitChecks` (`kitChecksSummary` in `test-tiers.mjs`) adds what the always tier collects.
 * @param {import('./test-tiers.mjs').TestTiers} [tiers]
 * @param {{ kitRepository?: boolean, kitChecks?: object }} [options]
 */
export function gateList(tiers, options = {}) {
  return {
    schema: GATE_LIST_SCHEMA_VERSION,
    steps: gateSteps(options).map(({ id, display, database }) => ({
      id,
      command: display,
      database,
    })),
    ...(tiers
      ? {
          packageTests: {
            collected: tiers.collected,
            edited: tiers.edited,
            notCollected: tiers.skipped,
            override: KIT_TESTS_ENV,
            line: tiersLine(tiers),
          },
        }
      : {}),
    ...(options.kitChecks ? { kitChecks: options.kitChecks } : {}),
  }
}

/**
 * @param {string[]} argv
 * @returns {{ list: boolean, json: boolean, keepGoing: boolean, changed: string | null, failed: boolean, pullRequest: boolean, steps: string[] } | { error: string } | { help: true }}
 *   `changed`: null for the full gate, '' for `--changed` (the default base), else the named ref
 */
export function parseGateArgs(argv) {
  const ids = GATE_STEPS.map(s => s.id)
  const named = []
  const skipped = []
  let list = false
  let json = false
  let keepGoing = false
  let failed = false
  let pullRequest = false
  /** @type {string | null} */
  let changed = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--list') list = true
    else if (arg === '--json') json = true
    else if (arg === '--keep-going') keepGoing = true
    else if (arg === '--failed') failed = true
    else if (arg === '--pull-request') pullRequest = true
    else if (arg === '--changed') changed = ''
    else if (arg.startsWith('--changed=')) {
      changed = arg.slice('--changed='.length)
      if (!changed) return { error: '--changed= needs a ref (or drop the =)' }
    } else if (arg === '--skip' || arg.startsWith('--skip=')) {
      const value = arg === '--skip' ? argv[++i] : arg.slice('--skip='.length)
      if (!value || !ids.includes(value)) {
        return { error: `--skip needs a step (${ids.join(', ')}), got '${value ?? ''}'` }
      }
      skipped.push(value)
    } else if (arg.startsWith('-')) return { error: `unknown option '${arg}'` }
    else if (ids.includes(arg)) named.push(arg)
    else return { error: `unknown step '${arg}' (steps: ${ids.join(', ')})` }
  }
  if (json && !list) return { error: '--json only applies to --list' }
  if (
    list &&
    (named.length || skipped.length || keepGoing || changed !== null || failed || pullRequest)
  ) {
    return { error: '--list takes no step and no other option but --json' }
  }
  if (failed && changed !== null) return { error: '--failed and --changed do not combine' }
  if (pullRequest && (failed || changed !== null)) {
    return { error: '--pull-request does not combine with --failed or --changed' }
  }
  const wanted = named.length ? named : ids
  const steps = ids.filter(id => wanted.includes(id) && !skipped.includes(id))
  if (!list && steps.length === 0) return { error: 'nothing left to run' }
  return { list, json, keepGoing, changed, failed, pullRequest, steps }
}
