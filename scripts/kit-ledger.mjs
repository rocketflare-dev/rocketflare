#!/usr/bin/env node
/**
 * The ledger: one row per export of every kit package's entries — name, kind, tier, a hash of its
 * shape, the kit types it names, and `deprecated` — written to `docs/ledger/<package>.json`
 * (docs/plans/hybrid-kit-1-0-step-8.md §1). Kit repository only (`kitOnly`): a copy publishes no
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
 * **The API table** (`packages/kit-tools/api.json`) is written by the same run, from the same rows:
 * every member a plugin may import with its hash, the kit-internal types those reach, and what the
 * last release's table had that this tree has not (`./lib/ledger-api-table.mjs`). It ships in
 * kit-tools, so every app has it; `--check` holds it like a ledger file. It reads the last release's
 * table at its tag, so the release tags must be fetched.
 *
 * Exit codes: 0 ok · 1 error · 2 out of date (`--check`) or a registry leak (`--registries`).
 * `--diff` reports and exits 0, also when the ref shipped no ledger (every release before 1.0.0:
 * "no baseline"); the rule itself is `release-check --unreleased`'s and `kit:release`'s.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  canonicalSpecifier,
  LEDGER_ENTRIES,
  PLUGIN_LEDGER_FILE,
  pluginIdOfPath,
} from '../packages/kit-tools/src/plugins/internal/surface.mjs'
import { isEntry } from '../packages/kit-tools/src/repository/repo-paths.mjs'
import { movedFiles } from './codemod/layout.mjs'
import { formatActorMeasure, measureActorRule, readUses } from './lib/kit-actor-rule.mjs'
import {
  API_TABLE_FILE,
  buildApiTable,
  composesTheApp,
  renderApiTable,
} from './lib/ledger-api-table.mjs'
import {
  deprecationHistory,
  diffJson,
  diffLedgers,
  formatDiff,
  gitRead,
  lastReleasedVersion,
  readLedgerAt,
  refExists,
  releaseTags,
} from './lib/ledger-diff.mjs'
import { packageEntries } from './lib/ledger-entries.mjs'
import {
  createLedgerHasher,
  createProgram,
  LEDGER_DIR,
  LEDGER_SCHEMA_VERSION,
  ledgerRows,
  loadTypeScript,
  registryLeaks,
  renderLedger,
  SHAPE_VERSION,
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

// ---------------------------------------------------------------- the plugin entries' ledger

/**
 * The plugin side of the ledger (step 8 L4): one row per export of every module a plugin may
 * import through a declared entry, keyed `<entry>#<name>` with the entry as a plugin's `uses`
 * spells it (`@/plugins/api#toolCtx`, `@rocketflare/shared/pagination#pageSchema`), written to
 * `PLUGIN_LEDGER_FILE`. It exists because the plugin barrel (`@/plugins/api`), `peers`, `ui` and
 * most of `packages/shared/src` are the APP's files: what a plugin compiles against is their
 * signature (a wrapper drops the host parameters the SDK function takes), and no package ledger
 * holds it. A re-export hashes as its declaration does, so where a package row exists the two
 * hashes are equal (a kit-only test holds that).
 *
 * The modules: the declared entries a plugin imports by name (`LEDGER_ENTRIES`), every contract
 * module (`packages/shared/src/**` outside a plugin's tree) and every test-kit module `@testkit`
 * named before the test kit became a package (`PLUGIN_ENTRY_ROOTS`). A row whose hash differs between the app's registry and the fixture
 * registry is shaped by the app (`allTables`, a composer's merged union): it is written with
 * `"hash": null`, so a plugin's recorded hash is never compared against what one app happens to
 * hold.
 */
const PLUGIN_ENTRY_ROOTS = Object.freeze([
  { dir: 'packages/shared/src', program: 'shared' },
  // `@testkit/*` names the test kit package's source; its rows are the modules it named before the
  // package (`apps/web/tests/kit/**`: the two entries, the database register, the conformance
  // suites), traced through the layout, so the plugin surface the ledger records is unchanged.
  { dir: 'packages/kit-testkit/src', program: 'web', from: 'apps/web/tests/kit/' },
])

/** `[{ entry, file, program }]`: every module a plugin may import by a declared entry, sorted. */
export function pluginEntryModules(repoRoot = REPO_ROOT) {
  const programOf = file =>
    file.startsWith('packages/shared/') ? 'shared' : file.startsWith('apps/cli/') ? 'cli' : 'web'
  const byFile = new Map()
  for (const e of LEDGER_ENTRIES) {
    byFile.set(e.file, { entry: e.import, file: e.file, program: programOf(e.file) })
  }
  const origins = new Map(
    movedFiles(repoRoot).map(f => [`packages/${f.pkg}/src/${f.dest}`, f.file ?? null])
  )
  for (const { dir, program, from } of PLUGIN_ENTRY_ROOTS) {
    const walk = rel => {
      for (const d of readdirSync(path.join(repoRoot, rel), { withFileTypes: true })) {
        const child = `${rel}/${d.name}`
        if (d.isDirectory()) {
          // A plugin's own tree (`packages/shared/src/plugins/<id>/`) is not the host's.
          if (pluginIdOfPath(child) !== null) continue
          walk(child)
        } else if (/\.tsx?$/.test(d.name) && !/\.(test|spec)\.tsx?$/.test(d.name)) {
          if (pluginIdOfPath(child) !== null || byFile.has(child)) continue
          if (from && !(origins.get(child) ?? '').startsWith(from)) continue
          const entry = canonicalSpecifier(child)
          if (entry) byFile.set(child, { entry, file: child, program })
        }
      }
    }
    walk(dir)
  }
  return [...byFile.values()].sort((a, b) => (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0))
}

/** The plugin entries' rows under one registry: `[{ key, entry, name, kind, hash, refs, … }]`. */
function pluginEntryRows({ registry, cache, modules }) {
  const ts = loadTypeScript()
  const rows = []
  for (const program of PROGRAMS) {
    const list = modules.filter(m => m.program === program.id)
    if (list.length === 0) continue
    const tsProgram = createProgram(ts, {
      configPath: path.join(REPO_ROOT, program.config),
      repoRoot: REPO_ROOT,
      roots: list.map(m => path.join(REPO_ROOT, m.file)),
      registry,
      cache,
    })
    const hasher = createLedgerHasher(ts, tsProgram, { repoRoot: REPO_ROOT })
    for (const m of list) {
      for (const r of hasher.exportsOf(path.join(REPO_ROOT, m.file))) {
        rows.push({ ...r, key: `${m.entry}#${r.name}`, entry: m.entry })
      }
    }
  }
  return rows
}

/**
 * The plugin entries' ledger: `{ rows, counts, disagree }`. Which row keeps a hash is decided by
 * where its export is DECLARED (`origin`):
 *
 * - in a kit package's entry (`packageRows`, the package ledger): hashed, and the hash must equal
 *   the package row's (`disagree` lists any that does not; the caller refuses to write);
 * - in one of the declared entry files themselves (`LEDGER_ENTRIES`: the barrel's wrappers,
 *   `peers`, the UI kit): hashed from that signature, unless it differs between the app's registry
 *   and the fixture's (a second pass);
 * - anywhere else (an app file: a composer in `packages/shared/src`, an app contract): no hash.
 *   Such a type is the APP's merged one — another plugin installed changes it — so a hash recorded
 *   in one host would read as a change in the next. Checked by name only;
 * - and wherever it is declared, a row whose shape reaches an app file (`composesTheApp`:
 *   `allTables`, every installed unit's tables) is the app's composition too: no hash
 *   (`counts.composed`).
 *
 * A row the walk could not write canonically keeps no hash either (`counts.fallback`).
 */
export function generatePluginEntries({ cache = new Map(), packageRows, repoRoot = REPO_ROOT }) {
  const modules = pluginEntryModules(repoRoot)
  const app = pluginEntryRows({ registry: 'app', cache, modules })
  const fixture = new Map(
    pluginEntryRows({ registry: 'fixture', cache, modules }).map(r => [r.key, r.hash])
  )
  const byOrigin = new Map()
  for (const r of packageRows) if (r.origin) byOrigin.set(r.origin, r.hash)
  const entryFiles = new Set(LEDGER_ENTRIES.map(e => e.file))
  const counts = { package: 0, entry: 0, registry: 0, other: 0, fallback: 0, composed: 0 }
  const disagree = []
  const rows = app.map(r => {
    let hash = null
    const originFile = r.origin ? r.origin.slice(0, r.origin.lastIndexOf('#')) : null
    const hashable =
      (r.origin && byOrigin.has(r.origin)) || (originFile && entryFiles.has(originFile))
    if (r.fallbacks.length > 0) counts.fallback += 1
    else if (hashable && composesTheApp(r, entryFiles)) counts.composed += 1
    else if (r.origin && byOrigin.has(r.origin)) {
      hash = r.hash
      counts.package += 1
      if (byOrigin.get(r.origin) !== r.hash) disagree.push(r.key)
    } else if (originFile && entryFiles.has(originFile)) {
      if (fixture.get(r.key) === r.hash) {
        hash = r.hash
        counts.entry += 1
      } else counts.registry += 1
    } else counts.other += 1
    return { ...r, hash }
  })
  return { rows, counts, disagree, modules: modules.length }
}

/** The JSON text of the plugin entries' ledger: one row per line, sorted by key. */
export function renderPluginEntries(rows) {
  const q = JSON.stringify
  const lines = [...rows]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(r => {
      const fields = [`"kind": ${q(r.kind)}`, `"hash": ${q(r.hash)}`, `"refs": ${q(r.refs)}`]
      if (r.deprecated) fields.push(`"deprecated": ${q(r.deprecated)}`)
      return `    ${q(r.key)}: { ${fields.join(', ')} }`
    })
  return `{
  "generatedBy": "node scripts/kit-ledger.mjs",
  "schemaVersion": ${LEDGER_SCHEMA_VERSION},
  "shapeVersion": ${SHAPE_VERSION},
  "package": "plugin-entries",
  "rows": {${lines.length ? `\n${lines.join(',\n')}\n  ` : ''}}
}
`
}

// ---------------------------------------------------------------- the API table

/**
 * The previous release's API table, `{ version, text }`, or null when that release shipped none
 * (every release before the table). The previous release is the newest `docs/upgrades/X.Y.Z.md`, as
 * `--diff` reads it. Throws when its tag does not resolve: a clone without tags would otherwise
 * write a table that forgot every removal.
 */
export function priorApiTable(repoRoot = REPO_ROOT, { git = gitRead } = {}) {
  const version = lastReleasedVersion(repoRoot)
  if (!version) return null
  if (!refExists(repoRoot, version, { git })) {
    throw new Error(
      `the last release, ${version}, does not resolve here — fetch the release tags (git fetch --tags): the API table carries its removals forward`
    )
  }
  const text = git(repoRoot, ['show', `${version}:${API_TABLE_FILE}`])
  return text === null ? null : { version, text }
}

/** The table's file and a one-line account of it. */
export function apiTableOutput({ pluginRows, packageRows, prior }) {
  const table = buildApiTable({ pluginRows, packageRows, prior })
  const text = renderApiTable(table)
  const c = table.counts
  const line = `api table: ${c.members} members (${c.fromPluginEntries} plugin-entry rows, ${c.fromPackages} public package rows; ${c.unhashedMembers} name only), ${c.through} kit-internal types reached, ${c.unhashedRefs} reached types no ledger row hashes, ${c.deprecated} deprecated, ${c.removed} removed${prior ? ` (since ${prior.version})` : ' (no earlier table)'}; ${Buffer.byteLength(text)} bytes`
  return { file: API_TABLE_FILE, text, line, table }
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
    const message = `${ref} shipped no ledger (no ${LEDGER_DIR}/ in its tree): nothing to compare. The export rule starts with the first release that ships one, whose ledger is the baseline.`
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
  // The plugin entries' ledger, beside the packages' (its own block above).
  const plugin = generatePluginEntries({ cache, packageRows: result.rows })
  if (plugin.disagree.length > 0) {
    for (const key of plugin.disagree) {
      console.error(`✖ ${key} hashes differently from its package row`)
    }
    return 2
  }
  outputs.push([PLUGIN_LEDGER_FILE, renderPluginEntries(plugin.rows)])
  const c = plugin.counts
  const pluginLine = `plugin entries: ${plugin.modules} modules, ${plugin.rows.length} rows — hashed ${c.package} as their package row, ${c.entry} from a declared entry's own signature; no hash: ${c.other} declared in an app file, ${c.composed} composing the app, ${c.registry} registry-shaped, ${c.fallback} unwritable`
  // The API table, from the same rows (its own block above).
  const api = apiTableOutput({
    pluginRows: plugin.rows,
    packageRows: result.rows,
    prior: priorApiTable(),
  })
  outputs.push([api.file, api.text])
  const stale = staleOutputs(outputs, file => {
    const abs = path.join(REPO_ROOT, file)
    return existsSync(abs) ? readFileSync(abs, 'utf8') : null
  })
  const timing = `${formatTimings(result.timings)}\n${pluginLine}\n${api.line}`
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
  if (stale.some(([file]) => file === API_TABLE_FILE)) {
    console.log(`  ${API_TABLE_FILE} changed: run \`pnpm kit:manifest\` next (it lists the file)`)
  }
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
