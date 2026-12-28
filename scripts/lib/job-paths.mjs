/**
 * When each of kit.yml's COPY jobs runs: one path rule per job, in one place. Kit-only (the rename
 * deletes it with `scripts/**`).
 *
 * A copy job proves something about a tree made from this one (a renamed copy, the same with the
 * examples removed, one with an edited package, the kit with the CI plugins installed). A change
 * that cannot reach that tree cannot change the verdict, so the job is skipped and counts as
 * passed (a job skipped by its `if:` passes branch protection; a workflow `paths:` filter would
 * leave the required check pending). ci.yml's gate, the one full suite, runs on every change.
 *
 * ONE declaration, read by both places that decide: kit.yml's `kit-checks` job (through
 * `scripts/job-paths.mjs --github-output`, one output per job, which each job's `if:` reads) and
 * `pnpm ci:local` (scripts/lib/ci-local.mjs maps those `if:`s to the same verdicts).
 *
 * A rule is evaluated per changed file: a file under `run` selects the job; otherwise a file under
 * `skip` does not; otherwise the rule's `otherwise` decides. The job runs when any changed file
 * selects it. Every decision fails OPEN: no base to diff against (a ref that does not resolve, an
 * all-zero sha) runs every job, and a file no rule names runs every job whose `otherwise` is `run`.
 *
 * `{ kitOnly: true }` in a `skip` list stands for every glob in `packages/kit-tools/kit.json`'s `kitOnly`:
 * the files the rename deletes before a copy's gate, so they cannot reach it. The list is read
 * from the checkout, so a new kit-only file needs no line here.
 */
import { spawnSync } from 'node:child_process'
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import { readKitLists } from '../../packages/kit-tools/src/repository/internal/kit-lists.mjs'

/** The job and this declaration: a change to either changes what the job is. */
const SELF = [
  { glob: '.github/workflows/kit.yml', why: "the job's own steps" },
  { glob: 'scripts/job-paths.mjs', why: 'this decision' },
  { glob: 'scripts/lib/job-paths.mjs', why: 'this decision' },
]

/** What the rename deletes before a copy's gate: `kitOnly` in `packages/kit-tools/kit.json`. */
const KIT_ONLY = {
  kitOnly: true,
  why:
    "kitOnly (packages/kit-tools/kit.json): the rename deletes it before the copy's gate, so it cannot " +
    'reach the copy (the kit-only tests, docs/plans, CONTRIBUTING.md, the porting-note fragments, ' +
    "the kit's scripts and workflows)",
}

/**
 * The plugins job's paths: what a plugin imports, the published API, and what the job's own steps
 * run. Everything else skips it: a plugin reaches the host only through these.
 */
const PLUGINS_RUN = [
  // What a plugin imports: the SDK, the contracts, the test kit, the CLI's plugin entries, the
  // host's plugin barrels.
  { glob: 'packages/kit-sdk/**', why: 'what a plugin imports' },
  { glob: 'packages/kit-contracts/**', why: 'what a plugin imports' },
  { glob: 'packages/kit-testkit/**', why: "what a plugin's tests import" },
  { glob: 'packages/kit-cli/src/plugins/**', why: "the CLI's plugin entries" },
  { glob: 'apps/web/src/plugins/**', why: "the host's plugin barrels" },
  { glob: 'apps/cli/src/plugins/**', why: "the CLI's plugin barrel" },
  { glob: 'packages/shared/src/plugins/**', why: "the shared contracts' plugin barrel" },
  // The published plugin API, generated from those entries.
  { glob: 'packages/kit-tools/ledger/**', why: 'the published plugin API' },
  { glob: 'docs/plugin-api.md', why: 'the published plugin API' },
  { glob: 'packages/kit-tools/plugin-surface.json', why: 'the published plugin API' },
  // What the job's own steps run: `pnpm plugin add` and its audit, the CI plugin list and its
  // reader, the manifest both read, the migration generator, and the dependency set they install.
  { glob: 'packages/kit-tools/src/plugins/**', why: '`pnpm plugin add` and its audit' },
  { glob: 'packages/kit-tools/bin/plugin.mjs', why: '`pnpm plugin`' },
  { glob: 'packages/kit-tools/bin/db-generate.ts', why: 'the migration the job generates' },
  {
    glob: 'packages/kit-tools/src/repository/internal/manifest.mjs',
    why: 'the manifest the install writes',
  },
  {
    glob: 'packages/kit-tools/src/repository/internal/kit-lists.mjs',
    why: "the kit's lists the manifest's reader folds in",
  },
  { glob: 'packages/kit-tools/kit.json', why: "the kit's lists (its surfaces, kitOnly)" },
  {
    glob: 'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs',
    why: "the install's version checks",
  },
  { glob: '.rocketflare.json', why: 'where each installed plugin records its surface' },
  { glob: '.github/ci-plugins.json', why: 'which plugins the job installs' },
  { glob: 'scripts/default-plugins.mjs', why: 'the reader of that list' },
  { glob: 'pnpm-lock.yaml', why: 'the dependency set the plugins install into' },
  // The tests it runs.
  { glob: 'scripts/copy-tests.mjs', why: 'the list of tests the job runs' },
  { glob: 'scripts/lib/copy-tests.mjs', why: 'the list of tests the job runs' },
]

/**
 * The exit job's paths: the fixture app and the harness every package test runs over, the runner
 * and the gate, the rename that makes the copy, and what `kit:verify` reads to name an edit.
 */
const EXIT_RUN = [
  {
    glob: 'packages/kit-testkit/**',
    why: 'the fixture app and the harness a package test runs over',
  },
  { glob: 'apps/web/vitest*.config.ts', why: 'the projects the package tests join' },
  { glob: 'packages/kit-tools/bin/test.mjs', why: 'the runner, which collects the package tests' },
  { glob: 'packages/kit-tools/bin/gate.mjs', why: 'the gate the job runs' },
  { glob: 'packages/kit-tools/src/gate/**', why: 'the gate and which tests a run collects' },
  { glob: 'packages/kit-tools/bin/rename.mjs', why: 'the rename that makes the copy' },
  { glob: 'packages/kit-tools/bin/verify.mjs', why: '`kit:verify`, which names the edit' },
  {
    glob: 'packages/kit-tools/src/upgrade/verify-lib.mjs',
    why: '`kit:verify`, which names the edit',
  },
  {
    glob: 'packages/kit-tools/src/upgrade/release-manifest.mjs',
    why: 'the manifest an edit is read against',
  },
  { glob: 'packages/kit-tools/kit.json', why: "the kit's lists (kitOnly: what the copy keeps)" },
  {
    glob: 'apps/web/tests/kit-only/package-tests-scope.test.ts',
    why: 'the rule that lets this job skip a change to a package',
  },
]

/** The copy jobs' path rules. Every job in kit.yml that renames or installs into the tree has one. */
export const JOB_PATHS = Object.freeze({
  renamed: {
    proves:
      'a copy renamed to a hyphenated slug lints and compiles with its examples, and gates green ' +
      'once `pnpm examples remove` took them all: every file the rename leaves reaches it (the ' +
      "copy's lint, typecheck, build and own tests read the whole shipped tree)",
    run: [
      ...SELF,
      {
        glob: 'apps/web/tests/kit-only/kit-tools/checkout-manifest.test.ts',
        why: "kit-only, but the job puts it back and runs it in the copy's gate",
      },
    ],
    skip: [KIT_ONLY],
    otherwise: 'run',
  },
  exit: {
    proves:
      "a renamed copy with an edited kit package passes every kit package's tests over the test " +
      "kit's fixture app: ci.yml's gate runs the same tests on every change, and " +
      'package-tests-scope.test.ts holds each to its package, so only what could tie one to the ' +
      'app it runs in can change the verdict. `pnpm kit:release` runs it whatever changed',
    run: [...SELF, ...EXIT_RUN],
    skip: [],
    otherwise: 'skip',
  },
  plugins: {
    proves:
      'the kit with every CI plugin installed gates green: a plugin reaches the host only through ' +
      'its entries, the published API and the install machinery',
    run: [...SELF, ...PLUGINS_RUN],
    skip: [],
    otherwise: 'skip',
  },
})

/** The kitOnly globs of the checkout at `root`. */
export function kitOnlyGlobs(root) {
  const lists = readKitLists(root)
  return Array.isArray(lists.kitOnly) ? lists.kitOnly : []
}

/** `[pattern, why, regexps]` for one list of a rule, `{ kitOnly }` expanded. */
function compile(list, kitOnly) {
  return list.map(entry => ({
    label: entry.kitOnly ? 'kitOnly' : entry.glob,
    why: entry.why,
    res: (entry.kitOnly ? kitOnly : [entry.glob]).map(g => globToRegExp(g)),
  }))
}

/** Whether `file` selects `job` under its rule: `{ selects, by }` (`by`: the list entry, or null). */
function fileVerdict(rule, file) {
  const hit = rule.run.find(e => e.res.some(re => re.test(file)))
  if (hit) return { selects: true, by: hit.label }
  const skip = rule.skip.find(e => e.res.some(re => re.test(file)))
  if (skip) return { selects: false, by: skip.label }
  return { selects: rule.otherwise === 'run', by: null }
}

/**
 * Whether `job` runs for a change: `{ run, reason, matched }`.
 * @param {keyof typeof JOB_PATHS} job
 * @param {string[] | null} changed  repo-relative paths, or null when there is no base (runs)
 * @param {{ kitOnly: string[] }} options  the checkout's kitOnly globs (`kitOnlyGlobs(root)`)
 */
export function jobVerdict(job, changed, { kitOnly }) {
  const spec = JOB_PATHS[job]
  if (!spec)
    throw new Error(`no path rule for job ${job}: one of ${Object.keys(JOB_PATHS).join(', ')}`)
  if (changed === null) {
    return { run: true, reason: 'no base to diff against, so it runs (fails open)', matched: [] }
  }
  const rule = {
    run: compile(spec.run, kitOnly),
    skip: compile(spec.skip, kitOnly),
    otherwise: spec.otherwise,
  }
  const matched = changed.filter(file => fileVerdict(rule, file).selects)
  if (matched.length === 0) {
    const why =
      spec.otherwise === 'run'
        ? 'every changed file is one the rename deletes (kitOnly)'
        : 'no changed file is on its paths'
    return {
      run: false,
      reason: `${why}: ${changed.length} file(s) (scripts/lib/job-paths.mjs)`,
      matched,
    }
  }
  const shown = matched.slice(0, 3).join(', ')
  const more = matched.length > 3 ? ` and ${matched.length - 3} more` : ''
  return { run: true, reason: `a path it reads changed: ${shown}${more}`, matched }
}

/** Every copy job's verdict for a change: `{ <job>: { run, reason, matched } }`. */
export function jobVerdicts(changed, options) {
  return Object.fromEntries(
    Object.keys(JOB_PATHS).map(job => [job, jobVerdict(job, changed, options)])
  )
}

/**
 * The files that differ between `base` and `head` (`git diff --name-only`), or null when `base`
 * is missing, all zeros or does not resolve.
 */
export function changedFiles(base, head = 'HEAD', { cwd } = {}) {
  if (!base || /^0+$/.test(base)) return null
  const r = spawnSync('git', ['diff', '--name-only', '--no-renames', base, head], {
    cwd,
    encoding: 'utf8',
  })
  if (r.status !== 0) return null
  return r.stdout.split('\n').filter(Boolean)
}
