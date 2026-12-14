#!/usr/bin/env node
/**
 * `pnpm kit:divergent [--only <id,…>] [--keep] [--no-gate] [--list]` — prove that a legitimately
 * divergent app's gate is GREEN. Kit-only (the rename deletes it, `kitOnly`); not a CI job:
 * `pnpm kit:release` runs it before every tag and refuses on a failure, and
 * `pnpm ci:local --divergent` runs it on demand.
 *
 * The kit proves the kit; an app's gate asserts only what the app's own choices can break
 * (`.claude/rules/kit-maintainer.md`, "What the kit may assert in an app"). This makes one copy
 * that takes every choice in the recipe (`scripts/lib/divergent-recipe.mjs`): a hyphenated slug,
 * single tenancy, its own roles, themes, nav, Home and domain, the examples and optional features
 * removed, edited kit packages, provisioned bindings, a larger tree… Then it runs the copy's own
 * `pnpm gate` (no `TEST_KIT_PACKAGES`) and requires exit 0, and requires every warn-classified kit
 * check a divergence triggers to have printed its `⚠ [kit-check] <id>` line; before the gate it runs
 * the recipe's `CHECKS` over the copy (the gated porting steps of its upgrade plan). A failure there over a
 * legitimate choice is a KIT defect: fix the kit (warn in an app, read the app's own value, move a
 * pin to kit-only), never the recipe.
 *
 * The copy is a git worktree of HEAD plus the working tree as it is (uncommitted fixes included),
 * beside the checkout under `rf-divergent/` (under the home folder, where Colima can mount it; on
 * no hidden path, where Biome behaves differently). Each divergence is committed in it, so a kept
 * copy's `git log` reads as the recipe. Every exit removes the worktree, the containers the copy
 * started and its test databases on the shared test server (never that server or its volume),
 * unless `--keep`.
 *
 *   --only <ids>  only these divergences (comma-separated), with what they need
 *   --keep        leave the copy (and its containers and databases) for a look
 *   --no-gate     apply the recipe and stop (implies --keep): for writing a divergence
 *   --list        the recipe, and run nothing
 *
 * Exit 0 the gate passed and every expected warning printed · 1 a failure · 2 usage.
 */
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkoutPath } from '../packages/kit-tools/src/gate/test-db.mjs'
import {
  CHECKS,
  DIVERGENCES,
  expectedWarnings,
  missingWarnings,
  recipeContext,
  selectDivergences,
  unexpectedWarnings,
} from './lib/divergent-recipe.mjs'
import {
  cleanEnv,
  dropDatabasesUnder,
  removeContainersUnder,
  runLogged,
  testServers,
} from './lib/scratch-checkout.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** Beside the checkout, never inside it (its lint and tests would scan the copy), on no hidden path. */
const SCRATCH_BASE = path.join(path.dirname(ROOT), 'rf-divergent')
const USAGE = 'usage: pnpm kit:divergent [--only <id,…>] [--keep] [--no-gate] [--list]'

function die(message, code = 2) {
  console.error(`✖ kit:divergent: ${message}`)
  process.exit(code)
}

function parseArgs(argv) {
  const opts = { only: [], keep: false, gate: true, list: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--keep') opts.keep = true
    else if (a === '--no-gate') {
      opts.gate = false
      opts.keep = true
    } else if (a === '--list') opts.list = true
    else if (a === '--only') opts.only.push(...String(argv[++i] ?? '').split(','))
    else if (a.startsWith('--only=')) opts.only.push(...a.slice(7).split(','))
    else if (a === '--help' || a === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else die(`unknown argument ${a}\n${USAGE}`)
  }
  opts.only = opts.only.map(s => s.trim()).filter(Boolean)
  return opts
}

function git(args, options = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', ...options })
  if (r.status !== 0) die(`git ${args.join(' ')} failed:\n${r.stderr}`, 1)
  return r.stdout.trim()
}

/** HEAD plus the working tree, as one throwaway commit (as `pnpm ci:local` snapshots it). */
function snapshot(runDir) {
  const head = git(['rev-parse', 'HEAD'])
  const index = path.join(runDir, 'snapshot.index')
  const realIndex = path.resolve(ROOT, git(['rev-parse', '--git-path', 'index']))
  copyFileSync(realIndex, index)
  const { atime, mtime } = statSync(realIndex)
  utimesSync(index, atime, mtime)
  const env = { ...process.env, GIT_INDEX_FILE: index }
  git(['add', '-A'], { env })
  const tree = git(['write-tree'], { env })
  rmSync(index, { force: true })
  if (tree === git(['rev-parse', 'HEAD^{tree}'])) return { sha: head, dirty: false }
  const who = { NAME: 'kit-divergent', EMAIL: 'kit-divergent@example.com' }
  const sha = git(['commit-tree', tree, '-p', head, '-m', 'kit:divergent snapshot'], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: who.NAME,
      GIT_AUTHOR_EMAIL: who.EMAIL,
      GIT_COMMITTER_NAME: who.NAME,
      GIT_COMMITTER_EMAIL: who.EMAIL,
    },
  })
  return { sha, dirty: true }
}

// ---------------------------------------------------------------------------------------------
// What the copy leaves on the machine

/** The kit's shared test containers and ports: never removed here. */
const { ports: PORTS, sharedNames: SHARED_NAMES } = testServers(ROOT)

function cleanup(dir) {
  const real = existsSync(dir) ? checkoutPath(dir) : dir
  const containers = new Set()
  for (const prefix of new Set([dir, real])) {
    for (const name of removeContainersUnder(prefix, { keep: SHARED_NAMES })) containers.add(name)
  }
  const databases = dropDatabasesUnder(real, { port: PORTS.postgres })
  spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT })
  rmSync(dir, { recursive: true, force: true })
  spawnSync('git', ['worktree', 'prune'], { cwd: ROOT })
  if (existsSync(SCRATCH_BASE) && readdirSync(SCRATCH_BASE).length === 0) {
    rmSync(SCRATCH_BASE, { recursive: true, force: true })
  }
  return { containers: [...containers], databases }
}

// ---------------------------------------------------------------------------------------------

const pad = (s, n) => String(s).padEnd(n)

function printRecipe(selected) {
  for (const d of DIVERGENCES) {
    const state = d.blocked ? `blocked: ${d.blocked}` : selected.has(d.id) ? 'selected' : '—'
    console.log(`${pad(d.id, 26)}${pad(d.source, 34)}  ${state}`)
    console.log(`${' '.repeat(26)}${d.reason}`)
  }
}

function printSummary(rows) {
  const w = Math.max(...rows.map(r => r.id.length)) + 2
  console.log(`\n${pad('divergence', w)}${pad('source', 36)}${pad('state', 10)}gate effect`)
  for (const r of rows) {
    console.log(`${pad(r.id, w)}${pad(r.source, 34)}  ${pad(r.state, 10)}${r.effect}`)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (Number(process.versions.node.split('.')[0]) < 26) {
    die(`Node ${process.versions.node} is on PATH; the kit needs Node 26 (.nvmrc).`)
  }
  const selection = selectDivergences(opts.only)
  if ('error' in selection) die(selection.error)
  const selected = new Set(selection.ids)
  if (opts.list) return printRecipe(selected)
  if (SCRATCH_BASE.split(path.sep).some(part => part.startsWith('.'))) {
    die(`${SCRATCH_BASE} is on a hidden path, where the lint does not behave as in a checkout`)
  }

  const runId = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}-${process.pid}`
  const dir = path.join(SCRATCH_BASE, runId)
  const logs = path.join(tmpdir(), `rf-divergent-${runId}`)
  mkdirSync(logs, { recursive: true })
  mkdirSync(SCRATCH_BASE, { recursive: true })
  const log = path.join(logs, 'divergent.log')
  closeSync(openSync(log, 'a'))
  const t0 = Date.now()
  const { sha, dirty } = snapshot(logs)
  console.log(
    `· tree: ${dirty ? `HEAD + the working tree (snapshot ${sha.slice(0, 9)})` : `HEAD ${sha.slice(0, 9)}`}` +
      ` · copy ${dir} · log ${log} · load ${loadavg()[0].toFixed(1)}`
  )

  let done = false
  const finish = () => {
    if (done) return
    done = true
    if (opts.keep) {
      console.log(`· kept: ${dir} (remove it with \`git worktree remove --force ${dir}\`)`)
      return
    }
    const { containers, databases } = cleanup(dir)
    console.log(
      `· removed the copy, ${containers.length} container(s) and ${databases.length} test database(s)`
    )
  }
  process.on('exit', finish)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      console.error(`\n✖ kit:divergent interrupted (${signal})`)
      process.exit(130)
    })
  }

  const add = spawnSync('git', ['worktree', 'add', '--detach', dir, sha], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (add.status !== 0) die(`git worktree add failed: ${add.stderr.trim()}`, 1)

  const env = cleanEnv(ROOT)
  const ctx = recipeContext(dir, { env, log })
  const rows = []
  let applyFailed = false
  for (const d of DIVERGENCES) {
    const row = {
      id: d.id,
      source: d.source,
      state: '',
      effect: '',
      expect: d.expect ?? [],
      absent: d.absent ?? [],
    }
    rows.push(row)
    if (d.blocked) {
      row.state = 'blocked'
      row.effect = d.blocked
      continue
    }
    if (!selected.has(d.id)) {
      row.state = 'skipped'
      row.effect = 'not in --only'
      continue
    }
    if (applyFailed) {
      row.state = 'not run'
      row.effect = 'an earlier divergence failed to apply'
      continue
    }
    const t = Date.now()
    process.stdout.write(`▶ ${d.id} … `)
    try {
      await d.apply(dir, ctx)
      ctx.commit(`kit:divergent: ${d.id}`)
      row.state = 'applied'
      console.log(`${Math.round((Date.now() - t) / 1000)}s`)
    } catch (err) {
      applyFailed = true
      row.state = 'FAILED'
      row.effect = `did not apply: ${String(err?.message ?? err).split('\n')[0]}`
      console.log('failed')
      console.error(String(err?.stack ?? err))
    }
  }

  let gate = null
  if (!applyFailed) {
    try {
      process.stdout.write('▶ finish (install, migrations, format, commit) … ')
      await ctx.finish()
      console.log('done')
    } catch (err) {
      applyFailed = true
      console.log('failed')
      console.error(String(err?.stack ?? err))
    }
  }
  // The checks over the finished copy (`CHECKS`): each a pass or its problems, before the gate.
  const checks = []
  if (!applyFailed) {
    for (const c of CHECKS) {
      process.stdout.write(`▶ check ${c.id} … `)
      const workDir = path.join(logs, `check-${c.id}`)
      try {
        const r = await c.run(dir, { workDir })
        checks.push({ id: c.id, ...r })
        console.log(r.problems.length === 0 ? 'passed' : `${r.problems.length} problem(s)`)
      } catch (err) {
        checks.push({ id: c.id, problems: [String(err?.message ?? err)], lines: [] })
        console.log('failed')
        console.error(String(err?.stack ?? err))
      } finally {
        rmSync(workDir, { recursive: true, force: true })
      }
      for (const line of checks.at(-1).lines) console.log(`  │ ${line}`)
      for (const line of checks.at(-1).problems) console.log(`  ✖ ${line}`)
    }
  }
  const checksFailed = checks.some(c => c.problems.length > 0)

  if (!applyFailed && opts.gate) {
    console.log(`▶ pnpm gate in the copy (load ${loadavg()[0].toFixed(1)})`)
    const gateLog = path.join(logs, 'gate.log')
    gate = await runLogged('pnpm', ['gate'], {
      cwd: dir,
      env,
      log: gateLog,
      echo: line =>
        /^(✔|✖|(· )?⚠ \[kit-check\]|▶ |package tests:|kit checks:|driver seam:)/.test(line) ||
        /\bFAIL\b/.test(line),
    })
    console.log(`· gate exit ${gate.code} · log ${gateLog}`)
  }

  const seen = gate ? expectedWarnings(gate.text) : new Set()
  for (const row of rows) {
    if (row.state !== 'applied') continue
    if (!gate) {
      row.effect = opts.gate ? 'gate not run' : '--no-gate'
      continue
    }
    const missing = missingWarnings(row.expect, seen)
    const unexpected = unexpectedWarnings(row.absent, seen)
    row.missing = [...missing, ...unexpected]
    row.effect = [
      row.expect.length
        ? `warns ${row.expect.map(id => `${id}${missing.includes(id) ? ' (MISSING)' : ' ✔'}`).join(', ')}`
        : 'no warning expected',
      ...(row.absent.length
        ? [
            `never warns ${row.absent.map(id => `${id}${unexpected.includes(id) ? ' (PRINTED)' : ' ✔'}`).join(', ')}`,
          ]
        : []),
    ].join('; ')
  }
  printSummary(rows)
  for (const c of checks) {
    console.log(
      `check ${c.id}: ${c.problems.length === 0 ? 'passed' : `FAILED (${c.problems.length})`}`
    )
  }
  const missingAny = rows.some(r => r.missing?.length)
  const minutes = ((Date.now() - t0) / 60_000).toFixed(1)
  if (applyFailed) {
    console.log(`\n✖ kit:divergent: the recipe did not apply (${minutes} min); log ${log}`)
    process.exit(1)
  }
  if (checksFailed) {
    console.log(
      `\n✖ kit:divergent: a check over the copy failed (${checks
        .filter(c => c.problems.length > 0)
        .map(c => c.id)
        .join(', ')}; ${minutes} min). A kit defect: fix the kit.`
    )
    process.exit(1)
  }
  if (!opts.gate) {
    console.log(`\n· kit:divergent --no-gate: applied in ${minutes} min; the copy is ${dir}`)
    return
  }
  if (gate.code !== 0 || missingAny) {
    console.log(
      `\n✖ kit:divergent: ${gate.code !== 0 ? `the copy's gate failed (exit ${gate.code})` : ''}` +
        `${gate.code !== 0 && missingAny ? ' and ' : ''}${missingAny ? 'an expected ⚠ [kit-check] line did not print, or one that must not did' : ''}` +
        ` (${minutes} min). A failure over a legitimate app choice is a kit defect: fix the kit.`
    )
    process.exit(1)
  }
  console.log(`\n✔ kit:divergent: the divergent copy's gate passed (${minutes} min)`)
}

await main()
