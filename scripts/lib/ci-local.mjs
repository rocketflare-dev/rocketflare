/**
 * The plan behind `pnpm ci:local` (scripts/ci-local.mjs): every job a pull request runs in CI,
 * read from the workflow files themselves, so the local run cannot drift from them. Kit-only.
 *
 * A job's steps are taken as written. The few things a laptop cannot run as written are mapped in
 * the tables below, and ONLY there; anything else the runner would have to guess at (an unknown
 * `${{ }}` expression, `$GITHUB_*` / `$RUNNER_*` variable, workflow command, action, shell or
 * job key) is refused by `planWorkflows`, naming it, so a new CI job or step cannot be added without
 * this file saying how it runs locally. `apps/web/tests/kit-only/ci-local.test.ts` holds that
 * over the committed workflows.
 *
 * Pure: no git, Docker or process. The CLI supplies the context (`JobContext`) per job.
 */
import { GATE_STEPS } from '../../packages/kit-tools/src/gate/gate-lib.mjs'
import { parseYaml } from '../../packages/kit-tools/src/repository/yaml-lite.mjs'

/** The workflows a pull request runs are the ones with a `pull_request` trigger. */
export function triggersOnPullRequest(doc) {
  const on = doc?.on
  if (typeof on === 'string') return on === 'pull_request'
  if (Array.isArray(on)) return on.includes('pull_request')
  return Boolean(on && typeof on === 'object' && 'pull_request' in on)
}

/** Jobs a pull request triggers that the local runner does not run, keyed `<workflow file>#<job id>`. */
export const SKIPPED_JOBS = {
  'evals.yml#evals':
    'real-model evals: CI runs them only on a pull request labelled for it, with model keys, at a ' +
    'cost per run. Locally: `pnpm eval` (.claude/skills/rf-evals/reference.md).',
  'kit.yml#copy-jobs':
    'this runner applies the same path rules itself, and the job only passes them on (scripts/lib/job-paths.mjs).',
}

/** The actions a job's setup uses, each with what stands in for it locally. Any other action is refused. */
export const SETUP_ACTIONS = {
  'actions/checkout': 'the job runs in its own scratch worktree of this repository (full history)',
  'pnpm/action-setup': 'pnpm on PATH (the root package.json pins its version)',
  'actions/setup-node': 'Node 26 on PATH, checked before any job starts',
}

/**
 * Run steps that are replaced or skipped locally, keyed `<workflow file>#<job id>#<step name>`.
 * `skip` gives the reason; `run` replaces the script, `requires` names the binary it needs on PATH
 * (missing → the step is skipped with that said).
 */
export const STEP_OVERRIDES = {
  'ci.yml#gate#Pre-pull the test database image': {
    skip: 'the local runner starts the shared test servers before any job',
  },
  'ci.yml#gate#gitleaks': {
    run: 'gitleaks git --redact --exit-code 1 --verbose --log-opts="--full-history HEAD" .',
    requires: 'gitleaks',
    why: 'CI downloads and checksums the Linux binary; locally the gitleaks on PATH',
  },
  'ci.yml#gate#Have these files passed already?': {
    skip: "it reads the records of earlier CI runs; locally the gate's own record is used (`--no-reuse`)",
  },
  'ci.yml#gate#Record that these files passed': {
    skip: 'the record is for the push to main',
  },
}

/** The `if:` a step may have: each holds locally, so the step runs. */
export const STEP_CONDITIONS = {
  "steps.tree.outputs.gated != 'true'": 'no earlier CI run stands in for the gate here',
}

/**
 * A copy job's path verdict in `ctx`: `ctx.jobPaths[job]` (every copy job's, from
 * `scripts/lib/job-paths.mjs`). Absent = the job runs: a runner that computed no verdict runs
 * every copy job, as CI does with no base.
 */
function copyJobPaths(ctx, job) {
  return ctx.jobPaths?.[job]
}

/** The `if:` of a copy job gated on its path rule alone (`needs.copy-jobs.outputs.<job>`). */
function copyJobCondition(job) {
  return {
    why: `whether the change versus the base reaches the ${job} job's paths (scripts/lib/job-paths.mjs)`,
    value: ctx => copyJobPaths(ctx, job)?.run !== false,
    reason: ctx =>
      `${copyJobPaths(ctx, job)?.reason ?? 'its paths did not change'}; naming the job (or \`--all-jobs\`) runs it anyway`,
  }
}

/**
 * Every `${{ }}` expression a run step, an env value or an `if:` may hold, and its local value.
 * `ctx` is the job's `JobContext`.
 */
export const EXPRESSIONS = {
  'github.event.pull_request.base.sha': {
    why: 'the merge base with the branch a pull request targets (`--base`, default origin/main)',
    value: ctx => ctx.base,
  },
  "!cancelled() && needs.copy-jobs.outputs.renamed != 'false'": copyJobCondition('renamed'),
  "!cancelled() && needs.copy-jobs.outputs.exit != 'false'": copyJobCondition('exit'),
  "!cancelled() && (needs.copy-jobs.result != 'success' || needs.copy-jobs.outputs.count != '0' && needs.copy-jobs.outputs.plugins != 'false')":
    {
      why:
        'the CI plugin count, read up front with `default-plugins.mjs --ci --tsv`, and whether the ' +
        'change versus the base reaches a plugin path (scripts/lib/job-paths.mjs; `--plugins` forces it)',
      value: ctx => ctx.ciPluginCount !== 0 && copyJobPaths(ctx, 'plugins')?.run !== false,
      reason: ctx =>
        ctx.ciPluginCount === 0
          ? 'there are no CI plugins to install'
          : `${copyJobPaths(ctx, 'plugins')?.reason ?? 'no plugin path changed'}; \`--plugins\` runs it anyway`,
    },
  "github.event.pull_request.head.repo.fork && 'ubuntu-latest' || vars.RF_RUNNER || 'ubuntu-latest'":
    { why: 'runs-on: this machine', value: () => 'local' },
}

/**
 * `$NAME` runner variables a step may read, and what each is locally. Every job gets all of them
 * (a script may read one from its environment without naming it: `default-plugins.mjs
 * --github-output` reads `GITHUB_OUTPUT`).
 */
export const RUNNER_VARIABLES = {
  RUNNER_TEMP: { why: "a temporary folder of the job's own", value: ctx => ctx.tempDir },
  GITHUB_OUTPUT: {
    why: "a file in the job's temporary folder (outputs are not passed between jobs)",
    value: ctx => ctx.outputFile,
  },
}

/** Workflow commands (`::name::`) a step may print. Outside Actions they are plain output. */
export const WORKFLOW_COMMANDS = ['group', 'endgroup', 'error', 'warning', 'notice']

/**
 * Text rewritten in every run script and env value, so a job reaches what the local runner
 * provides instead of what a CI runner has.
 */
export const REWRITES = [
  {
    id: 'test-database',
    why:
      "CI's test database (`localhost:5433/<db>`, the compose default) is this worktree's own, " +
      '`<db>_<hash>` on the shared test server: the default database is every checkout’s',
    pattern: /postgresql:\/\/test:test@localhost:5433\/([A-Za-z0-9_]+)/g,
    replace: (ctx, _match, db) => {
      const name = ctx.databaseName(db)
      ctx.databases?.add(name)
      return `postgresql://test:test@localhost:${ctx.testPort}/${name}`
    },
  },
  {
    id: 'test-servers',
    why: 'the shared test server is already up (the local runner starts it first)',
    pattern: /^(\s*)pnpm test:db:up\s*$/gm,
    replace: (_ctx, _match, indent) => `${indent}: # ci:local: the test server is already up`,
  },
]

const JOB_KEYS = new Set([
  'name',
  'runs-on',
  'timeout-minutes',
  'steps',
  'needs',
  'if',
  'outputs',
  'permissions',
  'env',
])
const STEP_KEYS = new Set(['name', 'id', 'uses', 'with', 'run', 'env', 'shell', 'if'])

/** Every `${{ … }}` in `text`, trimmed. */
function expressionsIn(text) {
  return [...String(text ?? '').matchAll(/\$\{\{\s*([\s\S]*?)\s*\}\}/g)].map(m => m[1])
}

/** `$GITHUB_*` / `$RUNNER_*` (and `${…}`) variables `text` reads. */
function runnerVariablesIn(text) {
  return [...String(text ?? '').matchAll(/\$\{?((?:GITHUB|RUNNER)_[A-Z0-9_]+)\}?/g)].map(m => m[1])
}

/** `::name::` / `::name ` workflow commands `text` prints. */
function workflowCommandsIn(text) {
  return [...String(text ?? '').matchAll(/::([a-z-]+)(?:::| )/g)].map(m => m[1])
}

function actionOf(uses) {
  return String(uses).split('@')[0]
}

/**
 * Every pull-request job of the given workflows: `{ runnable, skipped, problems }`. A problem is
 * something the local runner does not know how to run; `ci-local` refuses to start while there is
 * one, and the kit-only test fails.
 * @param {{ file: string, text: string }[]} workflows  file is the base name (`kit.yml`)
 */
export function planWorkflows(workflows) {
  const runnable = []
  const skipped = []
  const problems = []
  const used = new Set()
  const ids = new Map()
  for (const { file, text } of workflows) {
    const doc = parseYaml(text)
    if (!triggersOnPullRequest(doc)) continue
    if (doc.env || doc.defaults) {
      problems.push(`${file}: a workflow-level env/defaults block is not mapped`)
    }
    for (const [id, job] of Object.entries(doc.jobs ?? {})) {
      const key = `${file}#${id}`
      const where = `${file} job ${id}`
      if (key in SKIPPED_JOBS) {
        used.add(`job:${key}`)
        skipped.push({ key, id, file, name: job.name ?? id, reason: SKIPPED_JOBS[key] })
        continue
      }
      if (ids.has(id)) problems.push(`${where}: job id also in ${ids.get(id)}; ids must be unique`)
      ids.set(id, file)
      for (const k of Object.keys(job)) {
        if (!JOB_KEYS.has(k)) problems.push(`${where}: job key \`${k}\` is not mapped`)
      }
      const exprs = [job['runs-on'], job.if ? `\${{ ${bareCondition(job.if)} }}` : null].flatMap(
        expressionsIn
      )
      const steps = []
      for (const [index, step] of (job.steps ?? []).entries()) {
        const label =
          step.name ??
          step.run?.split('\n')[0] ??
          (step.uses ? actionOf(step.uses) : `step ${index + 1}`)
        const stepWhere = `${where}, step "${label}"`
        const override = STEP_OVERRIDES[`${file}#${id}#${step.name}`]
        if (override) used.add(`step:${file}#${id}#${step.name}`)
        if (override?.skip) {
          steps.push({ label, kind: 'skip', why: override.skip })
          continue
        }
        for (const k of Object.keys(step)) {
          if (!STEP_KEYS.has(k)) problems.push(`${stepWhere}: step key \`${k}\` is not mapped`)
        }
        if (step.if !== undefined) {
          if (step.if in STEP_CONDITIONS) used.add(`if:${step.if}`)
          else problems.push(`${stepWhere}: \`if: ${step.if}\` is not mapped (STEP_CONDITIONS)`)
        }
        if (step.shell && step.shell !== 'bash') {
          problems.push(`${stepWhere}: shell \`${step.shell}\` is not mapped`)
        }
        if (step.uses) {
          const action = actionOf(step.uses)
          if (action in SETUP_ACTIONS) {
            used.add(`action:${action}`)
            steps.push({ label, kind: 'setup', why: SETUP_ACTIONS[action] })
          } else {
            problems.push(`${stepWhere}: action \`${action}\` is not mapped (SETUP_ACTIONS)`)
          }
          continue
        }
        const run = override?.run ?? step.run
        const env = step.env ?? {}
        const texts = [run, ...Object.values(env)]
        exprs.push(...texts.flatMap(expressionsIn))
        for (const v of texts.flatMap(runnerVariablesIn)) {
          if (v in RUNNER_VARIABLES) used.add(`var:${v}`)
          else problems.push(`${stepWhere}: \`$${v}\` is not mapped (RUNNER_VARIABLES)`)
        }
        for (const c of texts.flatMap(workflowCommandsIn)) {
          if (!WORKFLOW_COMMANDS.includes(c)) {
            problems.push(`${stepWhere}: workflow command \`::${c}::\` is not mapped`)
          }
        }
        steps.push({
          label,
          kind: 'run',
          run,
          env,
          shell: step.shell ?? null,
          requires: override?.requires ?? null,
          why: override?.why ?? null,
        })
      }
      for (const e of exprs) {
        if (e in EXPRESSIONS) used.add(`expr:${e}`)
        else problems.push(`${where}: expression \`\${{ ${e} }}\` is not mapped (EXPRESSIONS)`)
      }
      runnable.push({
        key,
        id,
        file,
        workflowName: doc.name ?? file,
        name: job.name ?? id,
        if: job.if ?? null,
        needs: [job.needs ?? []].flat(),
        timeoutMinutes: Number(job['timeout-minutes'] ?? 360),
        steps,
      })
    }
  }
  return { runnable, skipped, problems, used }
}

/**
 * Table entries no committed workflow uses any more: each is a mapping that would silently apply
 * to a step nobody wrote, so the kit-only test fails on one.
 * @param {Set<string>} used  `planWorkflows(...).used`
 */
export function unusedEntries(used) {
  const all = [
    ...Object.keys(SKIPPED_JOBS).map(k => `job:${k}`),
    ...Object.keys(STEP_OVERRIDES).map(k => `step:${k}`),
    ...Object.keys(STEP_CONDITIONS).map(k => `if:${k}`),
    ...Object.keys(SETUP_ACTIONS).map(k => `action:${k}`),
    ...Object.keys(EXPRESSIONS).map(k => `expr:${k}`),
  ]
  return all.filter(k => !used.has(k))
}

/** `${{ expr }}` → its local value, for a string (env value, run text). */
function substitute(text, ctx) {
  return String(text).replace(/\$\{\{\s*([\s\S]*?)\s*\}\}/g, (_m, e) => {
    const entry = EXPRESSIONS[e]
    if (!entry) throw new Error(`expression \`\${{ ${e} }}\` is not mapped`)
    return String(entry.value(ctx))
  })
}

/** Apply `REWRITES` to `text`; returns `{ text, applied }` (the ids that changed something). */
export function rewrite(text, ctx) {
  let out = String(text)
  const applied = []
  for (const r of REWRITES) {
    const next = out.replace(r.pattern, (match, ...groups) => r.replace(ctx, match, ...groups))
    if (next !== out) applied.push(r.id)
    out = next
  }
  return { text: out, applied }
}

/** An `if:` without the `${{ }}` a condition that starts with `!` has to be written in. */
const bareCondition = text => text.replace(/^\$\{\{\s*|\s*\}\}$/g, '')

function conditionEntry(job) {
  const entry = EXPRESSIONS[bareCondition(job.if)]
  if (!entry) throw new Error(`${job.key}: \`if: ${job.if}\` is not mapped`)
  return entry
}

/** Whether a job runs, by its `if:` (true when it has none). */
export function jobCondition(job, ctx) {
  if (!job.if) return true
  return Boolean(conditionEntry(job).value(ctx))
}

/** Why a job whose `if:` is false here does not run, in words. */
export function jobSkipReason(job, ctx) {
  const entry = job.if ? conditionEntry(job) : null
  return entry?.reason?.(ctx) ?? `if: ${job.if} is false here`
}

/**
 * A run step as the local runner executes it: the script with every expression substituted and
 * every rewrite applied, its env likewise, and the runner variables set.
 * @param {{ run: string, env: Record<string, string> }} step
 */
export function materializeStep(step, ctx) {
  const applied = new Set()
  const script = rewrite(substitute(step.run, ctx), ctx)
  for (const id of script.applied) applied.add(id)
  const env = {}
  for (const [k, v] of Object.entries(step.env ?? {})) {
    const r = rewrite(substitute(v, ctx), ctx)
    for (const id of r.applied) applied.add(id)
    env[k] = r.text
  }
  for (const [k, { value }] of Object.entries(RUNNER_VARIABLES)) env[k] = value(ctx)
  return { script: script.text, env, applied: [...applied] }
}

/** Jobs `selected` names (ids), or every runnable job; unknown ids are an error. */
export function selectJobs(runnable, selected) {
  if (!selected.length) return { jobs: runnable }
  const byId = new Map(runnable.map(j => [j.id, j]))
  const unknown = selected.filter(s => !byId.has(s))
  if (unknown.length) return { error: `unknown job(s): ${unknown.join(', ')}` }
  return { jobs: selected.map(s => byId.get(s)) }
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/** The lines worth showing from a failed step's output: the first error-looking ones, else the tail. */
export function failingLines(output, max = 6) {
  const lines = String(output ?? '')
    .split('\n')
    .map(l => l.replace(ANSI, '').trimEnd())
    .filter(Boolean)
  const marked = lines.filter(l =>
    /(✖|✗|×|FAIL\b|::error::|\bError\b|error TS\d+|ERR_|AssertionError|failed)/.test(l)
  )
  return (marked.length ? marked : lines.slice(-max)).slice(0, max)
}

/** `1m 23s` / `45s`. */
export function formatDuration(ms) {
  const s = Math.round(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

// ---------------------------------------------------------------------------------------------
// `--failed`: the record of the last run, and what a re-run runs

/** Where `pnpm ci:local` keeps the last run's result per job, relative to the checkout (ignored). */
export const CI_RECORD_FILE = '.test-results/ci-local.json'

/** The gate's steps, in order (`packages/kit-tools/src/gate/gate-lib.mjs`). */
const GATE_ORDER = GATE_STEPS.map(s => s.id)

/**
 * A step that runs the gate as its last command: `pnpm gate`, `TEST_KIT_PACKAGES=all pnpm gate`,
 * or the gate over some of its steps (`pnpm gate verify test`). Group 1 is the steps named, if any.
 */
const GATE_RUN = new RegExp(
  `\\bpnpm gate(?: --pull-request)?((?:\\s+(?:${GATE_ORDER.join('|')}))*)\\s*$`
)

/** Whether a planned step runs the gate. */
export function runsGate(step) {
  return step?.kind === 'run' && GATE_RUN.test(String(step.run ?? '').trim())
}

/** The gate steps a gate's output says failed (`✖ pnpm gate failed: test`), or null. */
export function gateFailedSteps(output) {
  const all = [...String(output ?? '').matchAll(/✖ pnpm gate failed: ([a-z, ]+)/g)]
  if (!all.length) return null
  return all
    .at(-1)[1]
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * The record after a run: the previous one with each job this run ran replaced.
 * @param {{ jobs?: Record<string, unknown> } | null} previous
 * @param {{ id: string, status: string, failedStep: string | null, gateFailed: string[] | null, testRecord: unknown, log: string }[]} results
 * @param {{ head: string, tree: string, at?: string }} meta
 */
export function mergeCiRecord(previous, results, { head, tree, at = new Date().toISOString() }) {
  const jobs = { ...(previous?.jobs ?? {}) }
  for (const r of results) {
    jobs[r.id] = {
      status: r.status,
      failedStep: r.failedStep,
      gateFailed: r.gateFailed,
      testRecord: r.testRecord,
      log: r.log,
      recordedAt: at,
    }
  }
  return { version: 1, recordedAt: at, head, tree, jobs }
}

/**
 * What `pnpm ci:local --failed` re-runs: each job that failed last time, either `tests` (its
 * gate failed in the test step alone and `pnpm test` left a record: the job's setup, then
 * `pnpm gate --failed test build` over that record) or `whole` (it failed anywhere else).
 * @param {{ jobs?: Record<string, { status: string, failedStep: string | null, gateFailed: string[] | null, testRecord: { steps?: { files: string[] }[] } | null }> } | null} record
 * @param {import('./ci-local.mjs').PlannedJob[]} runnable
 */
export function planRerun(record, runnable) {
  if (!record?.jobs) {
    return { error: `no recorded run in ${CI_RECORD_FILE}: run \`pnpm ci:local\` first` }
  }
  const reruns = []
  const passed = []
  for (const job of runnable) {
    const entry = record.jobs[job.id]
    if (!entry) continue
    if (entry.status === 'passed' || entry.status === 'skipped') {
      passed.push(job.id)
      continue
    }
    const step = job.steps.find(s => s.label === entry.failedStep)
    const testSteps = entry.testRecord?.steps ?? []
    const onlyTests = entry.gateFailed?.length === 1 && entry.gateFailed[0] === 'test'
    if (runsGate(step) && onlyTests && testSteps.length > 0) {
      const files = testSteps.reduce((n, s) => n + s.files.length, 0)
      const whole = testSteps.filter(s => s.files.length === 0).length
      reruns.push({
        job,
        mode: 'tests',
        reason: `its tests: ${files} failed file(s)${whole ? `, ${whole} whole step(s)` : ''}, after its setup`,
        testRecord: entry.testRecord,
      })
    } else {
      const where = entry.failedStep
        ? `failed at "${entry.failedStep}"${entry.gateFailed ? ` (gate: ${entry.gateFailed.join(', ')})` : ''}`
        : 'failed before its steps'
      reruns.push({ job, mode: 'whole', reason: `whole: ${where}`, testRecord: null })
    }
  }
  return { reruns, passed }
}

/**
 * A job's steps for a `tests` re-run: the same steps, the gate step running
 * `pnpm gate --failed` from the test step on (lint and typecheck passed last time), and marked
 * `seedRecord` so the runner first puts the job's test record in its worktree.
 * @param {import('./ci-local.mjs').PlannedJob} job
 */
export function rerunSteps(job) {
  return job.steps.map(s => {
    if (!runsGate(s)) return s
    const run = String(s.run)
    // The steps the job's gate ran (all of them when it names none), from the test step on.
    const named = (run.match(GATE_RUN)?.[1] ?? '').trim().split(/\s+/).filter(Boolean)
    const from = GATE_ORDER.slice(GATE_ORDER.indexOf('test'))
      .filter(id => named.length === 0 || named.includes(id))
      .join(' ')
    return { ...s, run: run.replace(GATE_RUN, `pnpm gate --failed ${from}`), seedRecord: true }
  })
}
