#!/usr/bin/env node
/**
 * The ledger: one row per export of every kit package's entries — name, kind, tier, a hash of its
 * shape, the kit types it names, and `deprecated` — written to `packages/kit-tools/ledger/<package>.json`
 * (`CONTRIBUTING.md`, "The ledger"). Kit repository only (`kitOnly`): a copy publishes no
 * ledger, so its gate never checks one.
 *
 *     node scripts/kit-ledger.mjs                 write the twelve files
 *     node scripts/kit-ledger.mjs --check         exit 2 when a committed file differs from a fresh one
 *     node scripts/kit-ledger.mjs --registries    exit 2 when a row's hash differs between the app's
 *                                                 registry and the fixture registry
 *     node scripts/kit-ledger.mjs --stats         rows per package and tier, deprecated rows, timings
 *     node scripts/kit-ledger.mjs --shapes <text> print the shape behind every row whose key has <text>
 *     node scripts/kit-ledger.mjs --actors [--uses <plugin.json>…] [--json]
 *                                                 the actor rule's measure: exported server functions
 *                                                 that touch a tenant's rows without an actor, by
 *                                                 package, tier and reach (`./lib/kit-actor-rule.mjs`)
 *     node scripts/kit-ledger.mjs --diff [<ref>] [--json]
 *                                                 this tree against the ledger at a git ref (default:
 *                                                 the last release, the newest `docs/upgrades/X.Y.Z.md`):
 *                                                 rows added, removed, changed, moved between tiers,
 *                                                 newly deprecated (`./lib/ledger-diff.mjs`)
 *
 * **Which exports are rows** is `packageEntries` (`./lib/ledger-entries.mjs`): every module the
 * boundary map lists for a package (`PACKAGE_ENTRIES` public, `INTERNAL_ENTRIES` kit-internal).
 * **What a hash is over** is `./lib/ledger-hash.mjs`. Each package is read in ONE program: the
 * web app's for the server, UI, SDK, test kit and the web scripts, the shared package's for
 * kit-contracts, the CLI's for kit-cli, the eval app's for kit-evals; a script's `.mjs` entry is
 * read through the `.d.mts` beside it.
 *
 * **A failure in CI means a file is stale or a row leaks the registry, not that the gate is
 * broken.** Stale: run this script and commit what it writes (never edit a ledger file by hand).
 * A leak: a row's shape reaches the app's own types where it should name a kit type; write the
 * kit type the value has (a return type annotation), or, if the row is the registry itself, add
 * it to `REGISTRY_EXEMPT` with its reason.
 *
 * Exit codes: 0 ok · 1 error · 2 out of date (`--check`) or a registry leak (`--registries`).
 * `--diff` reports and exits 0, also when the ref shipped no ledger (every release before 1.0.0:
 * "no baseline"); the rule itself is `release-check --unreleased`'s and `kit:release`'s.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { formatActorMeasure, measureActorRule, readUses } from './lib/kit-actor-rule.mjs'
import {
  deprecationHistory,
  diffJson,
  diffLedgers,
  formatDiff,
  lastReleasedVersion,
  readLedgerAt,
  releaseTags,
} from './lib/ledger-diff.mjs'
import { packageEntries } from './lib/ledger-entries.mjs'
import {
  createLedgerHasher,
  createProgram,
  LEDGER_DIR,
  ledgerRows,
  loadTypeScript,
  OLD_LEDGER_DIR,
  registryLeaks,
  renderLedger,
  staleOutputs,
} from './lib/ledger-hash.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The programs, and the packages each one reads. Every package is in exactly one. */
export const PROGRAMS = Object.freeze([
  {
    id: 'web',
    config: 'apps/web/tsconfig.json',
    packages: [
      'kit-core',
      'kit-ai',
      'kit-agents',
      'kit-integrations',
      'kit-mcp',
      'kit-platform-cloudflare',
      'kit-ui',
      'kit-sdk',
      'kit-tools',
      'kit-testkit',
    ],
  },
  { id: 'shared', config: 'packages/shared/tsconfig.json', packages: ['kit-contracts'] },
  { id: 'cli', config: 'apps/cli/tsconfig.json', packages: ['kit-cli'] },
  { id: 'evals', config: 'apps/evals/tsconfig.json', packages: ['kit-evals'] },
])

/**
 * Rows whose hash may differ between two registries, by key, each with its reason. Empty: the
 * augmentation points (`KitRegistry`, `DatabaseRegistry`, `ConfigRegistry`) are hashed from their
 * own declarations only, so the app's augmentation never reaches them.
 */
export const REGISTRY_EXEMPT = Object.freeze({})

/** The file a program reads for an entry: a script's `.mjs` through its `.d.mts`. */
function programFile(file) {
  if (!file.endsWith('.mjs')) return file
  const typed = file.replace(/\.mjs$/, '.d.mts')
  if (!existsSync(path.join(REPO_ROOT, typed))) {
    throw new Error(`${file}: a ledger entry with no ${path.basename(typed)} beside it`)
  }
  return typed
}

/**
 * Every row, and the time each program took: `{ rows, timings: [{ id, entries, rows, ms }] }`.
 * `registry` is `'app'` or `'fixture'`; `order: 'reverse'` reads the entries backwards (the
 * determinism check).
 */
export function generate({ registry = 'app', entries, order = 'forward', cache = new Map() } = {}) {
  const ts = loadTypeScript()
  const byPackage = entries ?? packageEntries(REPO_ROOT)
  const rows = []
  const timings = []
  for (const program of PROGRAMS) {
    let list = program.packages.flatMap(pkg =>
      (byPackage.get(pkg) ?? []).map(e => ({ ...e, pkg, file: programFile(e.file) }))
    )
    if (order === 'reverse') list = list.reverse()
    if (list.length === 0) {
      timings.push({ id: program.id, entries: 0, rows: 0, ms: 0, skipped: true })
      continue
    }
    const start = performance.now()
    const tsProgram = createProgram(ts, {
      configPath: path.join(REPO_ROOT, program.config),
      repoRoot: REPO_ROOT,
      roots: list.map(e => path.join(REPO_ROOT, e.file)),
      registry,
      cache,
    })
    const hasher = createLedgerHasher(ts, tsProgram, { repoRoot: REPO_ROOT })
    const got = ledgerRows(hasher, list, REPO_ROOT)
    rows.push(...got)
    timings.push({
      id: program.id,
      entries: list.length,
      rows: got.length,
      ms: Math.round(performance.now() - start),
    })
  }
  return { rows, timings, packages: [...byPackage.keys()] }
}

/** `[[file, text]]` for every package, in map order. */
export function render({ rows, packages }) {
  return packages.map(pkg => [
    path.join(LEDGER_DIR, `${pkg}.json`),
    renderLedger(
      pkg,
      rows.filter(r => r.pkg === pkg)
    ),
  ])
}

// ---------------------------------------------------------------- reporting

function formatTimings(timings) {
  return timings
    .map(t =>
      t.skipped
        ? `${t.id}: no entries, not built`
        : `${t.id}: ${t.entries} entries, ${t.rows} rows, ${t.ms} ms`
    )
    .join(' · ')
}

function stats({ rows, packages }) {
  const lines = []
  let total = 0
  for (const pkg of packages) {
    const own = rows.filter(r => r.pkg === pkg)
    const pub = own.filter(r => r.tier === 'public').length
    const dep = own.filter(r => r.deprecated).length
    const modules = new Set(own.map(r => r.key.slice(0, r.key.lastIndexOf('#')))).size
    total += own.length
    lines.push(
      `${pkg.padEnd(24)} ${String(own.length).padStart(5)} rows  ${String(pub).padStart(5)} public  ${String(own.length - pub).padStart(5)} kit-internal  ${String(dep).padStart(3)} deprecated  (${modules} entries)`
    )
  }
  const fallbacks = rows.filter(r => r.fallbacks.length > 0)
  lines.push(`${'total'.padEnd(24)} ${String(total).padStart(5)} rows`)
  lines.push(`rows whose shape fell back to the printer: ${fallbacks.length}`)
  for (const r of fallbacks) lines.push(`  ${r.key}: ${r.fallbacks.join(', ')}`)
  return lines.join('\n')
}

/** `--diff [<ref>] [--json]`: this tree against the ledger at `ref`. */
function diffMain(argv) {
  const at = argv.indexOf('--diff')
  const named = argv[at + 1]
  const ref = named && !named.startsWith('-') ? named : lastReleasedVersion(REPO_ROOT)
  const json = argv.includes('--json')
  if (!ref) throw new Error('--diff needs a ref: there is no release note to default to')
  const before = readLedgerAt(REPO_ROOT, ref)
  if (!before) {
    const message = `${ref} shipped no ledger (no ${LEDGER_DIR}/ or ${OLD_LEDGER_DIR}/ in its tree): nothing to compare. The export rule starts with the first release that ships one, whose ledger is the baseline.`
    if (json) console.log(JSON.stringify({ ref, baseline: false, message }, null, 2))
    else console.log(`✔ ${message}`)
    return 0
  }
  const result = generate()
  const diff = diffLedgers(before, result.rows)
  const sinceOf = /^\d+\.\d+\.\d+$/.test(ref)
    ? deprecationHistory({
        refVersion: ref,
        tags: releaseTags(REPO_ROOT),
        readAt: tag => readLedgerAt(REPO_ROOT, tag),
      })
    : () => null
  if (json) {
    console.log(JSON.stringify({ baseline: true, ...diffJson(diff, { ref, sinceOf }) }, null, 2))
  } else {
    console.log(`the ledger against ${ref}`)
    console.log(formatDiff(diff, { ref, sinceOf }))
  }
  return 0
}

/**
 * `--actors [--uses <plugin.json>…] [--json]`: the actor rule's measure (`./lib/kit-actor-rule.mjs`).
 * Reports; exits 2 only on a stale or invalid exemption (`pnpm kit:boundaries` is the check).
 */
function actorsMain(argv) {
  const at = argv.indexOf('--uses')
  const files = at >= 0 ? argv.slice(at + 1).filter(a => !a.startsWith('--')) : []
  const measure = measureActorRule({ repoRoot: REPO_ROOT, uses: readUses(files) })
  if (argv.includes('--json')) console.log(JSON.stringify(measure, null, 2))
  else console.log(formatActorMeasure(measure).join('\n'))
  return measure.stale.length > 0 || measure.problems.length > 0 ? 2 : 0
}

function main(argv) {
  if (argv.includes('--diff')) return diffMain(argv)
  if (argv.includes('--actors')) return actorsMain(argv)
  const check = argv.includes('--check')
  const registries = argv.includes('--registries')
  const shapesAt = argv.indexOf('--shapes')

  if (registries) {
    const cache = new Map()
    const entries = packageEntries(REPO_ROOT)
    const app = generate({ registry: 'app', entries, cache })
    const fixture = generate({ registry: 'fixture', entries, cache })
    const { differ: leaks, fixtureOnly: missing } = registryLeaks(
      app.rows,
      fixture.rows,
      REGISTRY_EXEMPT
    )
    const times = `app: ${formatTimings(app.timings)}\nfixture: ${formatTimings(fixture.timings)}`
    if (leaks.length === 0 && missing.length === 0) {
      console.log(
        `✔ the ledger is the same under two registries (${app.rows.length} rows, ${Object.keys(REGISTRY_EXEMPT).length} exempt)\n${times}`
      )
      return 0
    }
    for (const r of leaks) console.error(`✖ ${r.key} differs between the two registries`)
    for (const r of missing) console.error(`✖ ${r.key} exists under the fixture registry only`)
    console.error(times)
    return 2
  }

  const cache = new Map()
  const result = generate({ cache })
  if (shapesAt >= 0) {
    const needle = argv[shapesAt + 1] ?? ''
    for (const r of result.rows.filter(x => x.key.includes(needle))) {
      console.log(`${r.key}  ${r.hash}\n  ${r.shape}`)
    }
    return 0
  }
  if (argv.includes('--stats')) {
    console.log(stats(result))
    console.log(formatTimings(result.timings))
    return 0
  }

  // A shape the walk could not write canonically (an unresolved name, an error type, a node kind
  // it does not know) hashes text that is not a contract: refuse the whole ledger.
  const fallbacks = result.rows.filter(r => r.fallbacks.length > 0)
  if (fallbacks.length > 0) {
    for (const r of fallbacks) console.error(`✖ ${r.key}: ${r.fallbacks.join(', ')}`)
    console.error(
      'The walk could not write these shapes; fix the walk or the source before writing.'
    )
    return 2
  }

  const outputs = render(result)
  const stale = staleOutputs(outputs, file => {
    const abs = path.join(REPO_ROOT, file)
    return existsSync(abs) ? readFileSync(abs, 'utf8') : null
  })
  const timing = formatTimings(result.timings)
  if (check) {
    if (stale.length === 0) {
      console.log(`✔ the ledger is up to date (${result.rows.length} rows)\n${timing}`)
      return 0
    }
    for (const [file, text] of stale) {
      const abs = path.join(REPO_ROOT, file)
      const before = existsSync(abs) ? readFileSync(abs, 'utf8').split('\n') : []
      const after = new Set(text.split('\n'))
      const was = new Set(before)
      const changed = [
        ...before.filter(l => !after.has(l)).map(l => `- ${l.trim()}`),
        ...text
          .split('\n')
          .filter(l => !was.has(l))
          .map(l => `+ ${l.trim()}`),
      ]
      console.error(`✖ ${file} is out of date`)
      for (const l of changed.slice(0, 10)) console.error(`    ${l}`)
      if (changed.length > 10) console.error(`    … ${changed.length - 10} more lines`)
    }
    console.error('Run `node scripts/kit-ledger.mjs` and commit what it writes.')
    return 2
  }
  mkdirSync(path.join(REPO_ROOT, LEDGER_DIR), { recursive: true })
  for (const [file, text] of stale) writeFileSync(path.join(REPO_ROOT, file), text)
  console.log(
    `${stale.length > 0 ? `✔ wrote ${stale.length} ledger file(s)` : '✔ the ledger is up to date'} (${result.rows.length} rows)\n${timing}`
  )
  return 0
}

if (isEntry(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(`✖ ${error.message}`)
    process.exitCode = 1
  }
}
