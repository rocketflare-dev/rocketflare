/**
 * `pnpm gate` — an app's checks, defined once (docs/CONCEPTS.md §4). The same command is the
 * pre-commit gate on a laptop and the one job in a copy's CI; a runner that drives it step by step
 * reads `--list --json` (contract: `packages/shared/src/gate.ts`). `packages/kit-tools/bin/gate.mjs` executes;
 * this file holds the steps and the argument rules, unit-tested in
 * `packages/kit-tools/tests/config/gate.test.ts`.
 *
 * There is deliberately no step for generated files: `typecheck` regenerates
 * `worker-configuration.d.ts` (commit what changes), the plugin surface diff
 * (`docs/plugin-surface.json`, `docs/plugin-api.md`) is the kit's own check (kit.yml), and
 * `pnpm plugin check` runs at `plugin add|upgrade` and in plugin CI.
 */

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
  {
    id: 'typecheck',
    command: ['pnpm', 'typecheck'],
    display: 'pnpm -r typecheck',
    database: false,
  },
  // packages/kit-tools/bin/test.mjs: the target, the database and the conformance pass (lib/test-plan.mjs).
  { id: 'test', command: ['pnpm', 'test'], display: 'pnpm test', database: true },
  // web: vite build (the UI and the Worker) + a dry-run `wrangler deploy -c dist/api/wrangler.json`; cli: tsc.
  { id: 'build', command: ['pnpm', 'build'], display: 'pnpm -r build', database: false },
])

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

export const GATE_USAGE = `usage: pnpm gate [step…] [--skip <step>]… [--keep-going] [--changed[=<ref>] | --failed] | --list [--json]

  pnpm gate                 every step, in order, stopping at the first failure
  pnpm gate test build      just those steps (still in gate order)
  pnpm gate --skip test     every step but that one (for iterating locally — CI never skips)
  pnpm gate --keep-going    run every step and report every failure
  pnpm gate --changed       only what the branch changed (since the merge base with origin/main,
                            plus uncommitted files) — for local commits; the full gate runs
                            before a push. --changed=<ref> names the base
  pnpm gate --failed        every step, the test step only over what the last \`pnpm test\` left
                            failing (\`pnpm test --failed\`); the full gate runs before a push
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
 * @returns {{ list: boolean, json: boolean, keepGoing: boolean, changed: string | null, failed: boolean, steps: string[] } | { error: string } | { help: true }}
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
  /** @type {string | null} */
  let changed = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--list') list = true
    else if (arg === '--json') json = true
    else if (arg === '--keep-going') keepGoing = true
    else if (arg === '--failed') failed = true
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
  if (list && (named.length || skipped.length || keepGoing || changed !== null || failed)) {
    return { error: '--list takes no steps, --skip, --keep-going, --changed or --failed' }
  }
  if (failed && changed !== null) return { error: '--failed and --changed do not combine' }
  const wanted = named.length ? named : ids
  const steps = ids.filter(id => wanted.includes(id) && !skipped.includes(id))
  if (!list && steps.length === 0) return { error: 'nothing left to run' }
  return { list, json, keepGoing, changed, failed, steps }
}
