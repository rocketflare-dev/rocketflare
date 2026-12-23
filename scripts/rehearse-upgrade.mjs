#!/usr/bin/env node
/**
 * Rehearse the next kit release's upgrade over real app checkouts, without touching them.
 *
 *   node scripts/rehearse-upgrade.mjs --out <dir> [--to X.Y.Z] [--kit <release repo>]
 *                                     [--no-gate] [--plan-only] [--keep] [--env K=V]…
 *                                     <app checkout>[@<ref>]…
 *
 * 1. The release: unless `--kit` names one already built, this checkout's HEAD is cloned beside
 *    it (`rf-rehearse/<run>/kit`) and cut as `--to` (the next minor by default) by `kit:release`
 *    with its plugin check, matrix, plugins gate and divergent copy skipped (each said loudly:
 *    `--skip-plugins-gate`, `--skip-divergent`), committed, checked with `--verify-release` and
 *    tagged locally. Nothing is pushed.
 * 2. Each app: a detached worktree of its HEAD (or of `<ref>`, given as `<checkout>@<ref>`: a
 *    branch, tag or commit, the checkout never switched) beside the release (`rf-rehearse/<run>/apps/`),
 *    `pnpm install`, `pnpm kit:upgrade --to <v> --repo <release>` (the plan), `--apply`, then
 *    `pnpm gate` (unless `--no-gate`; `--plan-only` stops after the plan).
 * 3. The summary: `rehearsal.json` and `rehearsal.md` in `--out`, which may be neither inside the
 *    kit nor inside an app. Per app: porting-note items before the step gates (the conditions
 *    stripped) and after, the steps by state, conflicts, conflicts kept, merged scaffold, scaffold
 *    suggestions, files taken whole, items by kind, the gate's exit and failing steps, and each
 *    step's log.
 *
 * `--env K=V` (repeatable) sets a variable for every app step after the shell's own are dropped
 * (`cleanEnv`): `--env TEST_DB_PORT=5433` points an app whose test port another server holds at a
 * shared test server, as a person would.
 *
 * An app checkout is only read: its worktree is removed at the end (never `git worktree prune`,
 * never a commit, a push or a branch in it), with the containers a compose project in the
 * worktree started and the test databases its gate made (on the app's own test server, which
 * stays). `--keep` leaves the worktrees and the release for a look.
 *
 * Kit repository only (`scripts/**` is `kitOnly`). Exit 0 every app planned (and applied and
 * gated, as asked) · 1 a failure · 2 usage.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { checkoutPath } from '../packages/kit-tools/src/gate/test-db.mjs'
import { KIT_ROOT, nextVersion } from './lib/note-gates.mjs'
import {
  addWorktree,
  appSpec,
  buildScratchRelease,
  checkoutState,
  envPairs,
  gateFailures,
  givenRelease,
  outRefusal,
  readReport,
  refCommit,
  removeWorktree,
  reportMetrics,
  summaryMarkdown,
} from './lib/rehearse-upgrade.mjs'
import {
  cleanEnv,
  dropDatabasesUnder,
  removeContainersUnder,
  runLogged,
  testServers,
} from './lib/scratch-checkout.mjs'

const USAGE =
  'usage: node scripts/rehearse-upgrade.mjs --out <dir> [--to X.Y.Z] [--kit <release repo>] [--no-gate] [--plan-only] [--keep] [--env K=V]… <app checkout>[@<ref>]…'

/** Beside the kit checkout, never inside it, on no hidden path (Colima mounts the home folder). */
const SCRATCH_BASE = path.join(path.dirname(KIT_ROOT), 'rf-rehearse')

function die(message, code = 2) {
  console.error(`✖ rehearse-upgrade: ${message}`)
  process.exit(code)
}

function options(argv) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        to: { type: 'string' },
        kit: { type: 'string' },
        'no-gate': { type: 'boolean', default: false },
        'plan-only': { type: 'boolean', default: false },
        env: { type: 'string', multiple: true, default: [] },
        keep: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
  } catch (err) {
    die(`${err.message}\n${USAGE}`)
  }
  const { values, positionals } = parsed
  if (values.help) {
    console.log(USAGE)
    process.exit(0)
  }
  if (!values.out) die(`--out <dir> is required\n${USAGE}`)
  if (positionals.length === 0) die(`name at least one app checkout\n${USAGE}`)
  if (values.to && !/^\d+\.\d+\.\d+$/.test(values.to)) die(`--to takes X.Y.Z: ${values.to}`)
  let env
  try {
    env = envPairs(values.env)
  } catch (err) {
    die(`${err.message}\n${USAGE}`)
  }
  return {
    out: path.resolve(values.out),
    to: values.to ?? null,
    kit: values.kit ? path.resolve(values.kit) : null,
    gate: !values['no-gate'] && !values['plan-only'],
    apply: !values['plan-only'],
    keep: values.keep,
    env,
    apps: positionals.map(p => appSpec(p)),
  }
}

/** The worktrees made and not yet removed (`app` by worktree), removed on an interrupt too. */
const ACTIVE = new Map()

/** One app: worktree, install, plan, apply, gate; its figures, whatever failed. */
async function rehearseApp({ app, ref }, { index, run, kitDir, version, opts, logs }) {
  const name = `${String(index + 1).padStart(2, '0')}-${path.basename(app)}`
  const result = {
    name,
    app,
    ref,
    head: null,
    plan: null,
    applied: null,
    gate: null,
    error: null,
    logs: {},
  }
  const before = checkoutState(app)
  const wt = path.join(run, 'apps', name)
  const env = { ...cleanEnv(KIT_ROOT), ...opts.env }
  const step = async (id, cmd, args) => {
    const log = path.join(logs, `${name}.${id}.log`)
    result.logs[id] = log
    writeFileSync(log, `$ ${cmd} ${args.join(' ')}\n`)
    const t = Date.now()
    process.stdout.write(`  ▶ ${id} … `)
    const r = await runLogged(cmd, args, { cwd: wt, env, log })
    console.log(`exit ${r.code} (${Math.round((Date.now() - t) / 1000)}s)`)
    return r
  }
  try {
    result.head = refCommit(app, ref)
    ACTIVE.set(wt, app)
    addWorktree(app, wt, ref)
    const install = await step('install', 'pnpm', ['install', '--frozen-lockfile'])
    if (install.code !== 0) throw new Error(`pnpm install exited ${install.code}`)
    const upgrade = ['kit:upgrade', '--to', version, '--repo', kitDir]
    const plan = await step('plan', 'pnpm', upgrade)
    const planned = readReport(wt, version)
    if (planned) result.plan = reportMetrics(planned)
    if (plan.code !== 0) throw new Error(`the plan exited ${plan.code}`)
    if (!planned) throw new Error(`the plan wrote no .upgrade/${version}/report.json`)
    if (opts.apply && planned.status !== 'refused') {
      const apply = await step('apply', 'pnpm', [...upgrade, '--apply'])
      const applied = readReport(wt, version)
      if (applied) result.applied = reportMetrics(applied)
      if (apply.code !== 0) throw new Error(`--apply exited ${apply.code}`)
    }
    if (opts.gate && result.applied) {
      const gate = await step('gate', 'pnpm', ['gate'])
      result.gate = { code: gate.code, failures: gateFailures(gate.text) }
    }
  } catch (err) {
    result.error = String(err?.message ?? err).split('\n')[0]
  } finally {
    if (!opts.keep) cleanupWorktree(app, wt)
    const after = checkoutState(app)
    for (const key of Object.keys(before)) {
      if (before[key] !== after[key]) {
        result.error = `${result.error ? `${result.error}; ` : ''}the app checkout's ${key} changed during the rehearsal`
      }
    }
  }
  return result
}

/** The worktree, its containers and its test databases (on the app's own test server) removed. */
function cleanupWorktree(app, wt) {
  ACTIVE.delete(wt)
  const { ports, sharedNames } = testServers(wt)
  const realWt = checkoutPath(wt)
  for (const prefix of new Set([wt, realWt])) removeContainersUnder(prefix, { keep: sharedNames })
  if (ports?.postgres) dropDatabasesUnder(realWt, { port: ports.postgres })
  removeWorktree(app, wt)
  rmSync(wt, { recursive: true, force: true })
}

async function main() {
  const opts = options(process.argv.slice(2))
  if (Number(process.versions.node.split('.')[0]) < 26) {
    die(`Node ${process.versions.node} is on PATH; the kit needs Node 26 (.nvmrc).`)
  }
  const refusal = outRefusal(opts.out, { kitRoot: KIT_ROOT, apps: opts.apps.map(a => a.app) })
  if (refusal) die(refusal)
  const runId = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}-${process.pid}`
  const run = path.join(SCRATCH_BASE, runId)
  const logs = path.join(opts.out, 'logs')
  mkdirSync(path.join(run, 'apps'), { recursive: true })
  mkdirSync(logs, { recursive: true })
  const startedAt = new Date().toISOString()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      console.error(`\n✖ rehearse-upgrade interrupted (${signal})`)
      if (!opts.keep) {
        for (const [wt, app] of [...ACTIVE]) cleanupWorktree(app, wt)
        rmSync(run, { recursive: true, force: true })
      }
      process.exit(130)
    })
  }
  const kitVersion = JSON.parse(readFileSync(path.join(KIT_ROOT, 'package.json'), 'utf8')).version
  let given = null
  if (opts.kit) {
    try {
      given = givenRelease(opts.kit, opts.to ?? nextVersion(kitVersion))
    } catch (err) {
      die(`--kit ${opts.kit} is not a release repository: ${err.message}`, 1)
    }
  }
  // A given release's own version, unless `--to` names another.
  const version = opts.to ?? given?.version ?? nextVersion(kitVersion)
  console.log(
    `· rehearsal ${version} · scratch ${run} · out ${opts.out} · load ${loadavg()[0].toFixed(1)}`
  )

  let kit
  if (opts.kit) {
    kit = given
  } else {
    console.log(`▶ scratch release ${version} from this checkout's HEAD`)
    try {
      kit = {
        ...buildScratchRelease({
          kitRoot: KIT_ROOT,
          dir: path.join(run, 'kit'),
          version,
          date: startedAt.slice(0, 10),
          env: cleanEnv(KIT_ROOT),
          say: line => console.log(`  │ ${line}`),
        }),
        built: true,
      }
    } catch (err) {
      if (!opts.keep) rmSync(run, { recursive: true, force: true })
      die(`the scratch release failed: ${err.message}`, 1)
    }
  }

  const apps = []
  for (const [index, app] of opts.apps.entries()) {
    console.log(
      `▶ ${app.app}${app.ref === 'HEAD' ? '' : `@${app.ref}`} (load ${loadavg()[0].toFixed(1)})`
    )
    apps.push(await rehearseApp(app, { index, run, kitDir: kit.dir, version, opts, logs }))
    const a = apps.at(-1)
    if (a.error) console.log(`  ✖ ${a.error}`)
  }

  const summary = {
    version,
    from: apps.find(a => a.plan?.from)?.plan.from ?? null,
    startedAt,
    finishedAt: new Date().toISOString(),
    kit,
    options: { gate: opts.gate, apply: opts.apply, keep: opts.keep },
    apps,
  }
  writeFileSync(path.join(opts.out, 'rehearsal.json'), `${JSON.stringify(summary, null, 2)}\n`)
  writeFileSync(path.join(opts.out, 'rehearsal.md'), summaryMarkdown(summary))
  if (opts.keep) console.log(`· kept: ${run}`)
  else rmSync(run, { recursive: true, force: true })
  console.log(`· summary: ${path.join(opts.out, 'rehearsal.md')}`)
  const failed = apps.filter(a => a.error || (a.gate && a.gate.code !== 0))
  if (failed.length > 0) {
    console.log(
      `✖ ${failed.length} of ${apps.length} app(s) failed: ${failed.map(a => a.name).join(', ')}`
    )
    process.exit(1)
  }
  console.log(`✔ ${apps.length} app(s) rehearsed`)
}

await main()
