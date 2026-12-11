/**
 * The Worker startup budget (CONCEPTS §10, "Worker startup"),
 * measured on `dist/api`, the artefact that deploys, and the build report beside it
 * (`./worker-build-report.mjs`):
 *
 * - **The startup graph** is the chunks `worker.js` reaches by static imports and `export … from`
 *   alone, read from the emitted files with oxc: every isolate compiles and runs them before the
 *   first request. A chunk only an `import()` reaches is not in it.
 * - **Code bytes**: each module's rendered bytes less its string and template literals (the report
 *   counts those), attributed to a unit: a kit package, an installed plugin (`packages/plugin-<id>`,
 *   `src/plugins/<id>/`), the app (its domains, `packages/shared`, the rest of `apps/web/src`) or a
 *   library by package name. A plugin the app wrote itself (`appOwned` in `.rocketflare.json`,
 *   carried in the report as `appOwnedPlugins`) is the app's, a unit within it. A library belongs
 *   to whoever imports it: only one plugin, that plugin; the kit among its importers, the kit;
 *   else the app.
 * - **The rule**: a library on the never-at-startup list in the graph is named with the chain of
 *   static imports that brought it in, and fails under `banMode: 'fail'` (printed only under
 *   `report`, the default). No byte figure is a limit: the code bytes are information, and the limit
 *   that counts is Cloudflare's own startup limit, watched at deploy and by `pnpm startup --cloud`.
 *   A missing report, or one whose chunks are not the files on disk, fails closed.
 *
 * Node built-ins and oxc only; types in `worker-bundle.d.mts`.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { APP_SOURCE, packageOfPath } from '../repository/source-roots.mjs'
import { WORKER_BUILD_REPORT } from './worker-build-report.mjs'

/** The Worker's entry file in `dist/api` (named after the toml's `main`, `src/worker.ts`). */
export const WORKER_ENTRY = 'worker.js'

/** The owner of a library two or more plugins and nothing else import. */
export const SHARED_BY_PLUGINS = 'plugins (shared)'

/** `node_modules/.pnpm/a@1/node_modules/@s/b/x.js` → `{ name: '@s/b', root, file: 'x.js' }`. */
export function libraryOf(id) {
  const at = id.lastIndexOf('node_modules/')
  if (at < 0) return null
  const rest = id.slice(at + 'node_modules/'.length).split('/')
  const n = rest[0]?.startsWith('@') ? 2 : 1
  if (rest.length <= n) return null
  const name = rest.slice(0, n).join('/')
  return {
    name,
    root: id.slice(0, at + 'node_modules/'.length) + name,
    file: rest.slice(n).join('/'),
  }
}

/**
 * Who a module that is not a library belongs to: `{ owner, unit }`. `owner` is `kit`, `app` or
 * `plugin:<id>`; `unit` names it finer (`kit-core`, `app example-hr`, `plugin-sites`). The
 * bundler's runtime and the platform's virtual modules are the kit's.
 */
export function ownerOfSource(id) {
  if (id.startsWith('\0') || /^[a-z]+:/.test(id))
    return { owner: 'kit', unit: 'bundler and platform' }
  const pkg = packageOfPath(id)
  if (pkg?.kind === 'kit') return { owner: 'kit', unit: pkg.name }
  if (pkg?.kind === 'plugin') return { owner: `plugin:${pkg.id}`, unit: pkg.name }
  const tree = new RegExp(`^${APP_SOURCE}/plugins/(?!api/)([^/]+)/`).exec(id)
  if (tree) return { owner: `plugin:${tree[1]}`, unit: `plugin-${tree[1]}` }
  if (id.startsWith('packages/shared/')) return { owner: 'app', unit: 'app shared' }
  const app = new RegExp(`^${APP_SOURCE}/([^/]+)/`).exec(id)
  if (app) return { owner: 'app', unit: `app ${app[1]}` }
  return { owner: 'app', unit: 'app' }
}

/**
 * `ownerOfSource` for this report: a plugin the app wrote itself (`report.appOwnedPlugins`) is
 * owned by `app`, its unit `plugin <id>`.
 */
function sourceOwnerIn(report) {
  const own = new Set(report.appOwnedPlugins ?? [])
  return id => {
    const o = ownerOfSource(id)
    const plugin = o.owner.startsWith('plugin:') ? o.owner.slice('plugin:'.length) : null
    return plugin !== null && own.has(plugin) ? { owner: 'app', unit: `plugin ${plugin}` } : o
  }
}

/**
 * The owner of every module of the report: a source module by its path (`sourceOwnerIn`), a
 * library by its importers outside it, followed through other libraries. A library only one
 * plugin reaches is that plugin's; one the kit reaches is the kit's; any other the app's, or
 * `plugins (shared)` when only plugins reach it.
 */
export function owners(report) {
  const sourceOwner = sourceOwnerIn(report)
  const ids = new Set(report.chunks.flatMap(c => c.modules.map(m => m.id)))
  for (const id of Object.keys(report.modules ?? {})) ids.add(id)
  // A library is decided as a package: its modules' importers from outside it, together.
  const byPackage = new Map()
  for (const id of ids) {
    const lib = libraryOf(id)
    if (lib) byPackage.set(lib.root, [...(byPackage.get(lib.root) ?? []), id])
  }
  const memo = new Map()
  const reach = (root, visiting) => {
    if (memo.has(root)) return memo.get(root)
    if (visiting.has(root)) return new Set()
    visiting.add(root)
    const set = new Set()
    for (const id of byPackage.get(root) ?? []) {
      for (const importer of report.modules?.[id]?.importers ?? []) {
        const lib = libraryOf(importer)
        if (lib?.root === root) continue
        if (lib) for (const o of reach(lib.root, visiting)) set.add(o)
        else set.add(sourceOwner(importer).owner)
      }
    }
    visiting.delete(root)
    // A set found inside a cycle may lack what the cycle's other side brings: keep only the
    // top-level answer.
    if (visiting.size === 0) memo.set(root, set)
    return set
  }
  const result = new Map()
  for (const [root, members] of byPackage) {
    const set = reach(root, new Set())
    const plugins = [...set].filter(o => o.startsWith('plugin:'))
    const owner = set.has('kit')
      ? 'kit'
      : set.has('app')
        ? 'app'
        : plugins.length === 1
          ? plugins[0]
          : plugins.length > 1
            ? SHARED_BY_PLUGINS
            : 'kit'
    for (const id of members) result.set(id, owner)
  }
  for (const id of ids) if (!result.has(id)) result.set(id, sourceOwner(id).owner)
  return result
}

/** The relative module specifiers a chunk imports statically, `export … from` included. */
function staticSpecifiers(file, source) {
  const { module } = parseSync(file, source, { sourceType: 'module' })
  const out = module.staticImports.map(i => i.moduleRequest.value)
  for (const e of module.staticExports) {
    for (const entry of e.entries) if (entry.moduleRequest) out.push(entry.moduleRequest.value)
  }
  return out.filter(s => s.startsWith('.'))
}

/**
 * The startup graph of `apiDir`: `{ chunks, importer }`, the chunk files (relative to `apiDir`,
 * `assets/x.js`) the entry reaches by static imports alone, and for each the chunk that first
 * imported it. A specifier naming no file is a problem the check reports (`missing`).
 */
export function staticGraph(apiDir, entry = WORKER_ENTRY) {
  const chunks = new Set()
  const importer = new Map()
  const missing = []
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.shift()
    if (chunks.has(file)) continue
    const abs = path.join(apiDir, file)
    if (!existsSync(abs)) {
      missing.push(file)
      continue
    }
    chunks.add(file)
    for (const spec of staticSpecifiers(file, readFileSync(abs, 'utf8'))) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec))
      if (!chunks.has(next) && !importer.has(next)) importer.set(next, file)
      queue.push(next)
    }
  }
  return { chunks, importer, missing }
}

/** The JavaScript files of `apiDir`: the entry and `assets/*.js`. */
function emittedChunks(apiDir) {
  const assets = path.join(apiDir, 'assets')
  const list = existsSync(assets)
    ? readdirSync(assets)
        .filter(f => /\.[cm]?js$/.test(f))
        .map(f => `assets/${f}`)
    : []
  return existsSync(path.join(apiDir, WORKER_ENTRY)) ? [WORKER_ENTRY, ...list] : list
}

/** The report beside `apiDir` (`dist/worker-build.json`), or why it cannot be trusted. */
export function readWorkerReport(apiDir) {
  const file = path.join(path.dirname(apiDir), path.basename(WORKER_BUILD_REPORT))
  if (!existsSync(file)) {
    return {
      problem: `${file} does not exist — add workerBuildReport() (@rocketflare/kit-tools/deploy/worker-build-report) to vite.config.ts's plugins, then build`,
    }
  }
  let report
  try {
    report = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { problem: `${file} is not JSON — run the build again` }
  }
  if (!Array.isArray(report?.chunks) || !report.budget) {
    return { problem: `${file} is not a Worker build report — run the build again` }
  }
  const emitted = emittedChunks(apiDir)
  const listed = new Map(report.chunks.map(c => [c.file, c]))
  const stale = []
  for (const f of emitted) {
    const chunk = listed.get(f)
    if (!chunk) {
      stale.push(`${f} is not in it`)
      continue
    }
    const hash = createHash('sha256')
      .update(readFileSync(path.join(apiDir, f)))
      .digest('hex')
    if (hash !== chunk.sha256) stale.push(`${f} differs from it`)
  }
  for (const f of listed.keys())
    if (!emitted.includes(f)) stale.push(`${f} is missing from ${apiDir}`)
  if (stale.length > 0) {
    return {
      problem: `${file} is not the report of the build in ${apiDir} (${stale.slice(0, 3).join('; ')}${stale.length > 3 ? `; and ${stale.length - 3} more` : ''}) — run the build again`,
    }
  }
  return { report, file }
}

/** `drizzle-cube/mcp-app-html` → `{ name: 'drizzle-cube', sub: 'mcp-app-html' }`. */
export function parseBan(spec) {
  const parts = spec.split('/')
  const n = spec.startsWith('@') ? 2 : 1
  return { name: parts.slice(0, n).join('/'), sub: parts.slice(n).join('/') || null }
}

/** Every file a subpath export resolves to under any condition (`./server` → `server.edge.js`, …). */
function exportTargets(value, out = new Set()) {
  if (typeof value === 'string') out.add(value.replace(/^\.\//, ''))
  else if (Array.isArray(value)) for (const v of value) exportTargets(v, out)
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) exportTargets(v, out)
  return out
}

/**
 * Whether a library module is what a ban names: the package, or one of its subpath exports (read
 * from the installed package's `package.json` under `repoRoot`; a package without `exports`
 * matches a file under the subpath's folder or named after it).
 */
export function matchesBan(id, ban, repoRoot, readPackage = defaultReadPackage) {
  const lib = libraryOf(id)
  if (!lib || lib.name !== ban.name) return false
  if (!ban.sub) return true
  const pkg = readPackage(path.join(repoRoot, lib.root, 'package.json'))
  const exported = pkg?.exports?.[`./${ban.sub}`]
  if (exported !== undefined) return exportTargets(exported).has(lib.file)
  return (
    lib.file === ban.sub || lib.file.startsWith(`${ban.sub}/`) || lib.file.startsWith(`${ban.sub}.`)
  )
}

const packageCache = new Map()
function defaultReadPackage(file) {
  if (!packageCache.has(file)) {
    let pkg = null
    try {
      pkg = JSON.parse(readFileSync(file, 'utf8'))
    } catch {}
    packageCache.set(file, pkg)
  }
  return packageCache.get(file)
}

/** The shortest chain of static module imports from `from` to any of `targets`, or null. */
function moduleChain(report, from, targets) {
  const prev = new Map([[from, null]])
  const queue = [from]
  while (queue.length > 0) {
    const id = queue.shift()
    if (targets.has(id)) {
      const chain = []
      for (let at = id; at !== null; at = prev.get(at)) chain.unshift(at)
      return chain
    }
    for (const next of report.modules?.[id]?.imports ?? []) {
      if (!prev.has(next)) {
        prev.set(next, id)
        queue.push(next)
      }
    }
  }
  return null
}

/** A module id as a person reads it: a library by package and file, a source by its path. */
export function shortId(id) {
  const lib = libraryOf(id)
  if (lib) return `${lib.name}/${lib.file}`
  return id.replace(/^\0/, '')
}

/**
 * The measurements of `apiDir` (`dist/api`) and its report: the startup chunks, code bytes by
 * owner and by unit, the banned modules found at startup with the chain that brought each in, and
 * the budget. `{ problem }` when the report is missing or stale. `repoRoot` locates the installed
 * libraries for a subpath ban (default: two folders above the report's `webDir`).
 */
export function measureWorkerBundle(apiDir, { repoRoot, readPackage } = {}) {
  const read = readWorkerReport(apiDir)
  if (read.problem) return { problem: read.problem }
  const { report } = read
  const graph = staticGraph(apiDir)
  if (graph.missing.length > 0) {
    return {
      problem: `${apiDir}: the startup graph names ${graph.missing.join(', ')}, which is not there`,
    }
  }
  const root = repoRoot ?? path.resolve(apiDir, '../../../..')
  const ownerOf = owners(report)
  const sourceOwner = sourceOwnerIn(report)
  const byOwner = {}
  const byUnit = {}
  let code = 0
  let bytes = 0
  const startupModules = []
  for (const chunk of report.chunks) {
    if (!graph.chunks.has(chunk.file)) continue
    for (const m of chunk.modules) {
      const c = Math.max(0, m.size - (m.literals ?? 0))
      const owner = ownerOf.get(m.id) ?? 'app'
      const lib = libraryOf(m.id)
      const unit = lib ? lib.name : sourceOwner(m.id).unit
      code += c
      bytes += m.size
      byOwner[owner] = (byOwner[owner] ?? 0) + c
      const key = `${owner}\t${unit}`
      byUnit[key] = (byUnit[key] ?? 0) + c
      startupModules.push(m.id)
    }
  }
  const startupSet = new Set(startupModules)
  const entryChunk =
    report.chunks.find(c => c.file === WORKER_ENTRY) ?? report.chunks.find(c => c.isEntry)
  const banned = []
  for (const spec of report.budget.neverAtStartup ?? []) {
    const ban = parseBan(spec)
    const hits = startupModules.filter(id => matchesBan(id, ban, root, readPackage))
    if (hits.length === 0) continue
    const chain = entryChunk?.facade ? moduleChain(report, entryChunk.facade, new Set(hits)) : null
    if (chain) {
      banned.push({ spec, chain })
      continue
    }
    // The bundler placed it in a startup chunk though no static import reaches it: the chunks.
    const holder = report.chunks.find(
      c => graph.chunks.has(c.file) && c.modules.some(m => hits.includes(m.id))
    )
    const chunks = []
    for (let at = holder?.file; at; at = graph.importer.get(at)) chunks.unshift(at)
    banned.push({ spec, chain: [...chunks, shortId(hits[0])], placed: true })
  }
  return {
    chunks: { startup: graph.chunks.size, all: report.chunks.length },
    bytes,
    code,
    byOwner,
    byUnit: Object.entries(byUnit)
      .map(([key, c]) => {
        const [owner, unit] = key.split('\t')
        return { owner, unit, code: c }
      })
      .sort((a, b) => b.code - a.code),
    banned,
    budget: report.budget,
    modules: startupSet.size,
  }
}

const ownerLabel = owner => (owner.startsWith('plugin:') ? `plugin ${owner.slice(7)}` : owner)
const mb = n => `${(n / 1e6).toFixed(2)} MB`

/**
 * The check: `{ problems, warnings, measure }`. A problem fails the build; a warning is printed
 * (a banned library at startup under `banMode: 'report'`).
 */
export function checkWorkerBundle(apiDir, options = {}) {
  const m = measureWorkerBundle(apiDir, options)
  if (m.problem) return { problems: [m.problem], warnings: [], measure: null }
  const problems = []
  const warnings = []
  for (const b of m.banned) {
    const how = b.placed
      ? ' (the bundler put it in a startup chunk; no static import reaches it — the chain is of chunks)'
      : ''
    const line = `${b.spec} is loaded at Worker startup${how}: ${b.chain.map(shortId).join(' → ')} — load it with import() where it is used`
    if (m.budget.banMode === 'fail') problems.push(line)
    else warnings.push(`${line} (reported only: banMode 'report')`)
  }
  return { problems, warnings, measure: m }
}

/** The success message's lines: totals, each owner's code bytes with its largest units. */
export function describeWorkerBundle(m, { top = 8 } = {}) {
  const owners = Object.entries(m.byOwner).sort((a, b) => b[1] - a[1])
  const lines = [
    `startup graph: ${m.chunks.startup} of ${m.chunks.all} chunks, ${m.modules} modules, ${mb(m.code)} of code (${mb(m.bytes)} with literals)`,
  ]
  for (const [owner, code] of owners) {
    const units = m.byUnit
      .filter(u => u.owner === owner)
      .slice(0, top)
      .map(u => `${u.unit} ${(u.code / 1e3).toFixed(0)} kB`)
    lines.push(`${ownerLabel(owner)}: ${mb(code)} (${units.join(', ')})`)
  }
  const found = m.banned.map(b => b.spec)
  lines.push(
    `never at startup: ${(m.budget.neverAtStartup ?? []).join(', ')} — ${
      found.length === 0
        ? 'none found'
        : `found ${found.join(', ')} (${m.budget.banMode === 'fail' ? 'failed' : "reported only: banMode 'report'"})`
    }`
  )
  return lines
}
