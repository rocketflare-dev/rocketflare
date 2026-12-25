/**
 * The boundary check over every UNIT of an app — its installed plugins and its own domains — read
 * from source with a parser and no type checker (docs/CONCEPTS.md §20).
 *
 * In the spirit of Shopify's Packwerk: a unit is a directory tree with an id, a declared set of
 * edges and a public door, and the check is a walk over the imports that says which edge each one
 * is. It runs in two places — `packages/kit-testkit/checks/config/units.test.ts` (so the gate enforces it in
 * every copy) and `pnpm plugin check` / `plugin add` (so an install is refused before anything is
 * copied) — and both read the findings this module returns, so the two cannot disagree.
 *
 * What it reports, each finding `fail` or `warn`:
 *
 * - ids: a legal id, not reserved (`core`, `kit`, `app`, or a name the kit's own modules use in a
 *   unit root), and no plugin and domain sharing one;
 * - edges: `dependsOn` names domains or installed plugins that exist, never itself, and has no
 *   cycle; a domain importing a plugin it does not list is a `warn` (a `fail` for a domain);
 * - imports: a domain reaches the kit only through the declared entries, another domain only
 *   through its `public.ts` (or its shared contracts; from the importer's own `ui/` files, its UI
 *   door `ui/public.ts`) and only along a declared edge, and a plugin
 *   only through its published entries; a plugin never imports a domain, except in the part of it
 *   that is the app's own code, its `app/` folder (`mayImportDomain`); kit core never imports a
 *   domain except through the app's unit lists;
 * - the browser's half: what a plugin's pages and a domain's blocks entry load statically never
 *   reaches a domain's server code (`browserImportFindings`);
 * - tables: every table a domain defines is in its namespace, no two units (nor a unit and the kit)
 *   define one name, and no unit defines a table inside a domain's namespace — except between two
 *   of the kit's examples, which share `example_` on purpose;
 * - direct use of ANOTHER unit's table objects: allowed, and a `warn` naming the file and the table
 *   and pointing at the owner's public functions, so the owner's rules apply and the edge shows;
 * - public functions: every function a domain's `public.ts` or a plugin's server entry exports is
 *   `definePublic(...)`, so it refuses while the unit is off — a `fail` for both (a plugin's
 *   objects are not read: its `ServerPlugin` object is one);
 * - page slots (`UiPlugin.sections`, `<UnitSections slot>`): a unit renders only its own slots and
 *   fills its own or one of a unit it `dependsOn`; a plugin never fills a domain's;
 * - a kit-internal module (a path with `internal/` in a `packages/kit-*` package) imported by the
 *   app's own code, a domain or a plugin: a `warn`, since an upgrade may change or remove it
 *   without notice (`docs/CONCEPTS.md` §21); the kit's own white-box tests are not read;
 * - inside a plugin that declares a scaffold assembly (`scaffold.assembly` in its manifest): an
 *   engine file importing a scaffold file of the same plugin — a `fail`. The assembly files are
 *   the one place allowed to import both halves; the scaffold's other files reach the engine
 *   through its entries (`pnpm plugin check`'s sort warnings say so);
 * - each outside mount a unit declares (`outsideMounts`, an exact path below `/api` outside its own
 *   prefix, with a reason): a `warn` naming the unit, the path and the reason, never a `fail`.
 *
 * Job, event, route and query-key namespaces need the evaluated modules, so they are checked by
 * the config test, which has them; everything here works on files alone.
 */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { mergeKitLists, readKitLists } from '../../repository/internal/kit-lists.mjs'
import { formatJson } from '../../repository/json-format.mjs'
import { listPackages, sourceRoots } from '../../repository/source-roots.mjs'
import { EXAMPLES_DIR } from '../examples-copy.mjs'
import { assemblyFiles, classify, hasAssembly, isTestFile, mountClaims } from '../plugin-sort.mjs'
import {
  isDeclaredEntry,
  moduleImports,
  normaliseModulePath,
  PLUGIN_ROOTS,
  pluginEntriesUnder,
  pluginIdOfPath,
  RESERVED_PLUGIN_IDS,
  resolveSpecifier,
  suggestionFor,
} from './surface.mjs'

// ---------------------------------------------------------------- vocabulary

/** Ids no unit may take: the kit itself (`core`), its event namespace (`kit`), the app's lists. */
export const RESERVED_UNIT_IDS = Object.freeze(['core', 'kit', 'app'])

export const UNIT_ID_RE = /^[a-z][a-z0-9-]*$/

/** The app's unit lists, by package. App-owned; the boundary check reads `web` to find domains. */
export const APP_LISTS = Object.freeze({
  web: 'apps/web/src/app.ts',
  ui: 'apps/web/src/app-ui.ts',
  schema: 'apps/web/src/app-schema.ts',
  shared: 'packages/shared/src/app.ts',
  cli: 'apps/cli/src/app.ts',
})

/** Where a domain's trees live: `<root><id>/`. Its tests are `apps/web/tests/<id>/`. */
export const DOMAIN_ROOTS = Object.freeze([
  'apps/web/src/',
  'packages/shared/src/',
  'apps/cli/src/',
  'apps/web/tests/',
])

/**
 * Top-level names the kit's own modules use in a domain root. A domain named after one would put
 * `apps/web/src/<id>/` beside — or on top of — a kit module of the same stem, and `@/<id>` would
 * name two things. `tests/kit-only/units.test.ts` keeps this in step with the kit's tree.
 */
export const KIT_ROOT_NAMES = Object.freeze([
  // apps/web/src
  'api',
  // `src/app-prompts.ts`, the app's own prompt text handed to kit-ai's unit
  'app-prompts',
  'app-schema',
  'app-ui',
  'brand',
  'config',
  'db',
  'env',
  // `src/host/<id>/`, the files a plugin seeds (`@/host/<id>/*`); `src/kit.ts` is `kit`, below
  'host',
  // `src/kit-config/`, the config builder and kit-core's slice
  'kit-config',
  // `src/kit-checks.ts`, the app's inputs to the kit checks
  'kit-checks',
  // `src/own/<package>/`, where an app made on a 1.0 pre-release kept its copies of kit modules
  'own',
  'permissions',
  'platform',
  'plugins',
  'shared',
  'ui',
  'units',
  'worker',
  // packages/shared/src
  'access-requests',
  'activity',
  'admin',
  'ai',
  'api-keys',
  'auth',
  'branding',
  'budgets',
  'contracts',
  'domain-grants',
  'errors',
  'features',
  'files',
  'gate',
  'groups',
  'home',
  'idp',
  'index',
  'jobs',
  'linked-providers',
  'mcp',
  'notifications',
  'oauth',
  'pagination',
  'paths',
  'realtime',
  'routes',
  'tenant-settings',
  'tenants',
  'uploads',
  'user-settings',
  // apps/cli/src
  'cli',
  'cli-names',
  'commands',
  'context',
  'utils',
  // apps/web/tests
  'agent-recordings',
  'api-fixtures-setup',
  'api-setup',
  'driver',
  'helpers',
  'kit',
  'kit-only',
  'mocks',
  'setup',
  'shared-setup',
  'test-app',
])

// The parser is loaded at the point of use, as `surface.mjs` loads its own: `pnpm plugin list`
// and friends import this module and never parse, and must run before `pnpm install` has.
const require = createRequire(import.meta.url)
let parser = null
const parseSync = (file, source, options) => {
  parser ??= require('oxc-parser')
  return parser.parseSync(file, source, options)
}
const createExportReader = options =>
  require('../../repository/module-exports.mjs').createExportReader(options)

const SOURCE_FILE = /\.(tsx?|jsx?|mts|mjs)$/

// ---------------------------------------------------------------- small readers

function exists(repoRoot, rel) {
  return fs.existsSync(path.join(repoRoot, rel))
}

function read(repoRoot, rel) {
  return fs.readFileSync(path.join(repoRoot, rel), 'utf8')
}

/** Every source file under `dir`, repo-relative and sorted. */
export function sourceFilesUnder(repoRoot, dir) {
  const base = dir.replace(/\/$/, '')
  if (!exists(repoRoot, base)) return []
  const out = []
  const walk = current => {
    for (const entry of fs.readdirSync(path.join(repoRoot, current), { withFileTypes: true })) {
      const rel = `${current}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue
        walk(rel)
      } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(rel)
    }
  }
  walk(base)
  return out.sort()
}

function parse(file, source) {
  const result = parseSync(file, source, { sourceType: 'module' })
  if (result.errors.length > 0) {
    throw new Error(`${file}: ${result.errors.map(e => e.message).join('; ')}`)
  }
  return result.program
}

/** 1-based line of a character offset. */
function lineAt(source, offset) {
  let line = 1
  for (let i = 0; i < offset && i < source.length; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

/** Visit every node of an oxc AST. */
function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkAst(child, visit)
    return
  }
  if (typeof node.type === 'string') visit(node)
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const value = node[key]
    if (value && typeof value === 'object') walkAst(value, visit)
  }
}

const stringOf = node =>
  node?.type === 'Literal' && typeof node.value === 'string'
    ? node.value
    : node?.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis.map(q => q.value.cooked).join('')
      : null

// ---------------------------------------------------------------- discovering units

/**
 * The domain ids `apps/web/src/app.ts` imports, in source order — each import of `./<id>` (or
 * `./<id>/index`). A missing file is no domains, not an error: a copy older than domains has none.
 */
export function appDomainIds(repoRoot, listFile = APP_LISTS.web) {
  if (!exists(repoRoot, listFile)) return []
  const dir = path.posix.dirname(listFile)
  const ids = []
  for (const imported of moduleImports(read(repoRoot, listFile), listFile)) {
    if (imported.typeOnly) continue
    const target = resolveSpecifier(listFile, imported.specifier)
    if (!target) continue
    const rel = normaliseModulePath(target)
    if (!rel.startsWith(`${dir}/`)) continue
    const id = rel.slice(dir.length + 1).split('/')[0]
    if (id && id !== 'plugins' && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/** The installed plugins' ids: the directories under `apps/web/src/plugins/` that are not barrels. */
export function pluginIds(repoRoot) {
  const dir = path.join(repoRoot, 'apps/web/src/plugins')
  const inApp = fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isDirectory() && !RESERVED_PLUGIN_IDS.has(e.name))
        .map(e => e.name)
    : []
  // And a plugin built as a workspace package (`packages/plugin-<id>/`).
  const asPackages = listPackages(repoRoot, { kinds: ['plugin'] }).map(p => p.id)
  return [...new Set([...inApp, ...asPackages])].sort()
}

/**
 * `{ dependsOn, tablePrefix, tables, publicSites, problems }` read from the object literal handed to
 * `defineDomain(...)` in a domain's `index.ts`. The first three are read from SOURCE, so they must be
 * literals; anything else is a problem naming the property, never a silently empty edge list.
 */
export function readDomainDefinition(source, file = 'index.ts') {
  const program = parse(file, source)
  let literal = null
  walkAst(program, node => {
    if (literal) return
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'defineDomain' &&
      node.arguments?.[0]?.type === 'ObjectExpression'
    ) {
      literal = node.arguments[0]
    }
  })
  const out = {
    found: Boolean(literal),
    dependsOn: [],
    tablePrefix: null,
    tables: null,
    publicSites: null,
    problems: [],
  }
  if (!literal) return out
  for (const prop of literal.properties) {
    if (prop.type !== 'Property' || prop.computed) continue
    const key = prop.key.type === 'Identifier' ? prop.key.name : stringOf(prop.key)
    const at = lineAt(source, prop.start)
    if (key === 'dependsOn' || key === 'tables') {
      const value = prop.value
      const items = value.type === 'ArrayExpression' ? value.elements.map(e => stringOf(e)) : [null]
      if (items.some(i => i === null)) {
        out.problems.push({
          property: key,
          line: at,
          problem: `${key} must be an array of string literals`,
        })
        continue
      }
      if (key === 'dependsOn') out.dependsOn = items
      else out.tables = items
    }
    if (key === 'tablePrefix') {
      const value = stringOf(prop.value)
      if (value === null) {
        out.problems.push({
          property: key,
          line: at,
          problem: 'tablePrefix must be a string literal',
        })
      } else out.tablePrefix = value
    }
    if (key === 'publicSites') {
      const named = (prop.value.type === 'ObjectExpression' ? prop.value.properties : []).find(
        p => p.type === 'Property' && !p.computed && p.key.name === 'hostsVar'
      )
      out.publicSites = { hostsVar: named ? stringOf(named.value) : null }
    }
  }
  return out
}

/**
 * The domains that serve public sites, as provisioning needs them: a domain has no `plugin.json`,
 * so its `publicSites` is read from `defineDomain`. `hostsVar` is null when it is not written there
 * as a literal; the tomls still send the site's paths to the Worker, and its hosts get no route.
 */
export function domainPublicSites(repoRoot) {
  return appDomainIds(repoRoot).flatMap(id => {
    const entry = `apps/web/src/${id}/index.ts`
    if (!exists(repoRoot, entry)) return []
    const { publicSites } = readDomainDefinition(read(repoRoot, entry), entry)
    return publicSites ? [{ id, entry, hostsVar: publicSites.hostsVar }] : []
  })
}

/**
 * Every `pgTable('<name>', …)` in `files`: `{ name, exportName, file, line }`. `exportName` is the
 * binding it is exported as (`export const exampleLeads = pgTable(...)`), or null.
 */
export function tableDefinitions(repoRoot, files) {
  const out = []
  for (const file of files) {
    const source = read(repoRoot, file)
    if (!source.includes('pgTable')) continue
    const program = parse(file, source)
    const exportedAs = new Map()
    for (const node of program.body) {
      const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : null
      if (decl?.type !== 'VariableDeclaration') continue
      for (const d of decl.declarations) {
        if (d.id?.type === 'Identifier' && d.init) exportedAs.set(d.init, d.id.name)
      }
    }
    walkAst(program, node => {
      if (
        node.type === 'CallExpression' &&
        node.callee?.type === 'Identifier' &&
        node.callee.name === 'pgTable'
      ) {
        const name = stringOf(node.arguments?.[0])
        if (name === null) return
        out.push({
          name,
          exportName: exportedAs.get(node) ?? null,
          file,
          line: lineAt(source, node.start),
        })
      }
    })
  }
  return out
}

/** The trees a unit owns, by kind. */
export function unitTrees(kind, id) {
  if (kind === 'plugin') return PLUGIN_ROOTS.map(root => `${root}${id}`)
  return DOMAIN_ROOTS.map(root => `${root}${id}`)
}

/** The unit (`{ kind, id }`) a repo path belongs to, or null for kit core. */
export function unitOfPath(repoPath, units) {
  const p = normaliseModulePath(repoPath)
  for (const unit of units) {
    for (const tree of unit.trees) if (p === tree || p.startsWith(`${tree}/`)) return unit
  }
  return null
}

/** The default table namespace: the first hyphen-separated segment of the id, then `_`. */
export const defaultTablePrefix = id => `${id.split('-')[0].replace(/-/g, '_')}_`

/** Whether `table` is inside `unit`'s namespace (its allow-list, else its prefix). */
export function inNamespace(unit, table) {
  if (unit.tables) return unit.tables.includes(table)
  return table.startsWith(unit.tablePrefix)
}

/**
 * Whether a unit is one of the kit's own examples: recorded in `.rocketflare.json` as a
 * `kind: "example"` surface, or as the plugin the kit vendors as its reference (no repository of
 * its own). Examples alone may share a table namespace — `example_` — because an example is copied
 * or deleted, never extended in place.
 */
const normRepo = repo =>
  typeof repo === 'string' ? repo.replace(/\.git$/, '').replace(/\/$/, '') : null
/** A repository URL's last path segment: `https://github.com/o/rocketflare.git` → `rocketflare`. */
const repoName = repo => normRepo(repo)?.split(/[/:]/).filter(Boolean).at(-1) ?? null

export function exampleIdsOf(manifest) {
  const kitRepo = manifest?.kit?.repo ?? null
  const kitName = manifest?.kit?.name ?? null
  const norm = normRepo
  const ids = new Set()
  for (const s of manifest?.surfaces ?? []) {
    if (s.kind === 'example') ids.add(s.id)
    // The kit's vendored plugin names the kit's repository with no subfolder. An app may point
    // `kit.repo` at a mirror of the kit afterwards, so the repository's name (the kit's, which the
    // rename never changes) counts as well as the URL.
    if (
      s.kind === 'plugin' &&
      s.source &&
      !s.source.subdir &&
      (norm(s.source.repo) === norm(kitRepo) || (kitName && repoName(s.source.repo) === kitName))
    ) {
      ids.add(s.id)
    }
  }
  return ids
}

/**
 * Every unit of the checkout at `repoRoot`:
 * `{ kind, id, trees, files, dependsOn, tablePrefix, tables, definedTables, example, problems }`.
 * `manifest` is the parsed `.rocketflare.json` (for which units are examples), optional; the
 * kit's lists of the checkout (`packages/kit-tools/kit.json`, its example surfaces) are folded
 * into it, so a raw read and `readManifest()`'s view answer alike.
 */
export function readUnits(repoRoot, { manifest = null } = {}) {
  let lists = null
  try {
    lists = manifest ? readKitLists(repoRoot) : null
  } catch {}
  const examples = exampleIdsOf(lists ? mergeKitLists(manifest, lists) : manifest)
  const units = []
  for (const id of pluginIds(repoRoot)) {
    const trees = unitTrees('plugin', id)
    // A plugin package's `skills/` (the agent skills it ships, their helper scripts included) is
    // not unit source: nothing imports it and it never runs in the app.
    const files = trees
      .flatMap(t => sourceFilesUnder(repoRoot, t))
      .filter(f => !f.startsWith(`packages/plugin-${id}/skills/`))
    // Every table the plugin defines, wherever it is: a plugin package keeps its schema in
    // `src/schema/` (the shape before 1.0 used `db/`), and reading one folder left a package's
    // tables out of every check below. A test's fixture table is never migrated.
    const tableFiles = files.filter(f => !isTestFile(f))
    units.push({
      kind: 'plugin',
      id,
      trees,
      files,
      assembly: pluginAssembly(repoRoot, id, files),
      dependsOn: [],
      tablePrefix: defaultTablePrefix(id),
      tables: null,
      definedTables: tableDefinitions(repoRoot, tableFiles),
      example: examples.has(id),
      problems: [],
    })
  }
  for (const id of appDomainIds(repoRoot)) {
    const trees = unitTrees('domain', id)
    const files = trees.flatMap(t => sourceFilesUnder(repoRoot, t))
    const entry = `apps/web/src/${id}/index.ts`
    const problems = []
    let definition = {
      found: false,
      dependsOn: [],
      tablePrefix: null,
      tables: null,
      publicSites: null,
      problems: [],
    }
    if (exists(repoRoot, entry)) {
      definition = readDomainDefinition(read(repoRoot, entry), entry)
      for (const p of definition.problems) {
        problems.push({
          file: entry,
          line: p.line,
          problem: p.problem,
          fix: `write ${p.property} inline as a literal — the boundary check reads it from source`,
        })
      }
    }
    if (!definition.found) {
      problems.push({
        file: entry,
        line: null,
        problem: `is listed in ${APP_LISTS.web} but has no defineDomain({ … }) in ${entry}`,
        fix: `export const <name> = defineDomain({ id: '${id}', shared, … }) from ${entry}`,
      })
    }
    const dbFiles = files.filter(f => f.startsWith(`apps/web/src/${id}/db/`))
    units.push({
      kind: 'domain',
      id,
      trees,
      files,
      dependsOn: definition.dependsOn,
      tablePrefix: definition.tablePrefix ?? defaultTablePrefix(id),
      tables: definition.tables,
      definedTables: tableDefinitions(repoRoot, dbFiles),
      example: examples.has(id),
      problems,
    })
  }
  return units
}

// ---------------------------------------------------------------- the checks

const finding = (severity, unit, kind, d) => ({ severity, unit, kind, ...d, line: d.line ?? null })

/** `null` when `id` may name a unit of `kind`, else why not. */
export function unitIdProblem(id, kind = 'domain') {
  if (typeof id !== 'string' || !UNIT_ID_RE.test(id)) {
    return `'${id}' must match ${UNIT_ID_RE.source}`
  }
  if (RESERVED_UNIT_IDS.includes(id)) return `'${id}' is a reserved unit id (core, kit, app)`
  if (kind === 'domain' && KIT_ROOT_NAMES.includes(id)) {
    return `'${id}' is the name of a kit module in a domain root (apps/web/src/${id}…)`
  }
  if (kind === 'domain' && RESERVED_PLUGIN_IDS.has(id)) return `'${id}' is a barrel filename`
  return null
}

/** Ids, edges and the app lists. */
export function identityFindings(repoRoot, units) {
  const out = []
  const byId = new Map()
  for (const u of units) {
    for (const p of u.problems) out.push(finding('fail', u.id, 'definition', p))
    const problem = unitIdProblem(u.id, u.kind)
    if (problem) {
      out.push(
        finding('fail', u.id, 'id', {
          file: u.kind === 'domain' ? APP_LISTS.web : `apps/web/src/plugins/${u.id}`,
          problem,
          fix: 'rename the unit — its id keys its tables, jobs, events, routes and query keys',
        })
      )
    }
    if (u.kind === 'domain') {
      for (const root of ['apps/web/src/', 'packages/shared/src/', 'apps/cli/src/']) {
        for (const ext of ['.ts', '.tsx']) {
          if (exists(repoRoot, `${root}${u.id}${ext}`)) {
            out.push(
              finding('fail', u.id, 'id', {
                file: `${root}${u.id}${ext}`,
                problem: `shares its stem with the domain '${u.id}', so '${root}${u.id}' names two modules`,
                fix: 'rename the domain or the module',
              })
            )
          }
        }
      }
    }
    const holders = byId.get(u.id) ?? []
    holders.push(u)
    byId.set(u.id, holders)
  }
  for (const [id, holders] of byId) {
    if (holders.length < 2) continue
    out.push(
      finding('fail', id, 'id-collision', {
        file: APP_LISTS.web,
        problem: `'${id}' is both ${holders.map(h => `a ${h.kind}`).join(' and ')}`,
        fix:
          'one id per unit: every namespace (tables, jobs, events, /api/<id>, query keys) is keyed ' +
          'by it — rename the domain, or remove one of them',
      })
    )
  }
  // The app lists agree with app.ts: a domain's UI, tables, contracts or commands listed without
  // its server half is a domain the registries cannot see.
  const domainIds = new Set(units.filter(u => u.kind === 'domain').map(u => u.id))
  for (const [half, file] of Object.entries(APP_LISTS)) {
    if (half === 'web') continue
    for (const id of appDomainIds(repoRoot, file)) {
      if (domainIds.has(id)) continue
      out.push(
        finding('fail', id, 'app-list', {
          file,
          problem: `lists '${id}', which ${APP_LISTS.web} does not`,
          fix: `add the domain's server half to ${APP_LISTS.web}, or drop the line here`,
        })
      )
    }
  }
  // Edges. A domain may depend on another domain or on an installed plugin; a plugin declares none
  // (it never imports a domain, so no edge can close a cycle through one).
  const domains = units.filter(u => u.kind === 'domain')
  for (const u of domains) {
    for (const dep of u.dependsOn) {
      const target = units.find(x => x.id === dep)
      if (dep !== u.id && target) continue
      out.push(
        finding('fail', u.id, 'depends-on', {
          file: `apps/web/src/${u.id}/index.ts`,
          problem:
            dep === u.id
              ? `lists itself in dependsOn`
              : `dependsOn names '${dep}', which is neither a domain of this app nor an installed plugin`,
          fix: 'dependsOn lists the other domains and plugins this one reads from or writes through',
        })
      )
    }
  }
  for (const cycle of dependencyCycles(domains)) {
    out.push(
      finding('fail', cycle[0], 'cycle', {
        file: `apps/web/src/${cycle[0]}/index.ts`,
        problem: `dependsOn has a cycle: ${[...cycle, cycle[0]].join(' → ')}`,
        fix:
          'break it: the domain that only needs to hear that something happened should subscribe ' +
          "to the other's event instead of calling its public.ts",
      })
    )
  }
  return out
}

/** Every elementary cycle in the `dependsOn` graph, each once, starting at its smallest id. */
export function dependencyCycles(domains) {
  const edges = new Map(domains.map(d => [d.id, d.dependsOn.filter(x => x !== d.id)]))
  const seen = new Set()
  const cycles = []
  const visit = (start, node, trail) => {
    for (const next of edges.get(node) ?? []) {
      if (next === start) {
        const cycle = [...trail]
        const min = [...cycle].sort()[0]
        const rotated = [...cycle.slice(cycle.indexOf(min)), ...cycle.slice(0, cycle.indexOf(min))]
        const key = rotated.join('>')
        if (!seen.has(key)) {
          seen.add(key)
          cycles.push(rotated)
        }
      } else if (!trail.includes(next) && edges.has(next)) visit(start, next, [...trail, next])
    }
  }
  for (const id of [...edges.keys()].sort()) visit(id, id, [id])
  return cycles
}

/**
 * The kit's own tables: every `pgTable('<name>', …)` in a kit package's source, tests left out.
 * `{ name, exportName, file, line }`, as `tableDefinitions`. Not kit-examples': no app's schema
 * holds them, and an example an app copied defines them again as its own domain's.
 */
export function kitTableDefinitions(repoRoot) {
  const files = listPackages(repoRoot, { kinds: ['kit'] })
    .filter(p => p.dir !== EXAMPLES_DIR)
    .flatMap(p => sourceFilesUnder(repoRoot, `${p.dir}/src`))
    .filter(f => /\.tsx?$/.test(f) && !isTestFile(f))
  return tableDefinitions(repoRoot, files)
}

/**
 * Table names: inside the owner's namespace (a domain's; a plugin's prefix is a convention, D22),
 * unique across every unit and the kit, and never inside a domain's namespace.
 *
 * Unique by SQL name, read from the `pgTable` calls rather than from a manifest: drizzle-kit keys
 * its snapshot by the name, so two objects with one name become one table — the next
 * `pnpm db:generate` writes a `DROP TABLE` for the name that went missing and one unit's code then
 * reads the other's rows. TypeScript sees nothing (TS2308 is about export NAMES).
 */
export function tableFindings(units, { kitTables = [] } = {}) {
  const out = []
  for (const u of units.filter(x => x.kind === 'domain')) {
    for (const t of u.definedTables) {
      if (inNamespace(u, t.name)) continue
      out.push(
        finding('fail', u.id, 'table-namespace', {
          file: t.file,
          line: t.line,
          problem: u.tables
            ? `defines the table ${t.name}, which its tables: [...] does not list`
            : `defines the table ${t.name}, outside its namespace '${u.tablePrefix}'`,
          fix: u.tables
            ? `add '${t.name}' to tables in apps/web/src/${u.id}/index.ts`
            : `name it '${u.tablePrefix}…', or declare tablePrefix / tables in defineDomain for a table that already exists`,
        })
      )
    }
  }
  const kitOwner = new Map()
  for (const t of kitTables) if (!kitOwner.has(t.name)) kitOwner.set(t.name, t.file)
  const holders = new Map()
  for (const u of units) {
    for (const t of u.definedTables) {
      const list = holders.get(t.name) ?? []
      list.push({ unit: u, table: t })
      holders.set(t.name, list)
    }
  }
  for (const [name, list] of holders) {
    const owners = [...new Set(list.map(l => l.unit.id))]
    const kitFile = kitOwner.get(name)
    if (owners.length < 2 && !kitFile) continue
    for (const { unit, table } of list) {
      const others = owners.filter(o => o !== unit.id).map(o => `'${o}'`)
      if (kitFile) others.unshift(`the kit (${kitFile})`)
      out.push(
        finding('fail', unit.id, kitFile ? 'table-kit-collision' : 'table-collision', {
          file: table.file,
          line: table.line,
          table: name,
          others: owners.filter(o => o !== unit.id),
          problem: `defines the table ${name}, which ${others.join(', ')} also defines`,
          fix:
            `${kitFile ? `rename the ${unit.kind}'s table` : 'rename one of them'} — drizzle-kit ` +
            'keeps one table per name, so `pnpm db:generate` would drop the other one and its data',
        })
      )
    }
  }
  for (const owner of units.filter(x => x.kind === 'domain')) {
    for (const other of units) {
      if (other === owner || (owner.example && other.example)) continue
      for (const t of other.definedTables) {
        if (!inNamespace(owner, t.name)) continue
        out.push(
          finding('fail', other.id, 'table-namespace-collision', {
            file: t.file,
            line: t.line,
            problem: `defines the table ${t.name}, inside the domain '${owner.id}'s namespace (${owner.tables ? 'its tables list' : `'${owner.tablePrefix}'`})`,
            fix:
              `give '${owner.id}' an exact tables: [...] list in defineDomain, or rename the table — ` +
              'two units in one namespace cannot be told apart by a table name',
          })
        )
      }
    }
  }
  return out
}

/** The public door of a domain: its `public.ts`, or the entry of its shared contracts. */
export function isDomainPublicEntry(target, id) {
  const p = normaliseModulePath(target)
  return p === `apps/web/src/${id}/public` || p === `packages/shared/src/${id}`
}

/**
 * A domain's UI door: `ui/public.ts(x)`, the components and hooks it lends other domains' pages
 * (a plugin's is `@/plugins/<id>/ui`). Another domain's UI imports it along a `dependsOn` edge,
 * as it would the server door; the server half never does.
 */
export function isDomainUiDoor(target, id) {
  return normaliseModulePath(target) === `apps/web/src/${id}/ui/public`
}

/** May this file of `unit` import a UI door: one of its UI files, or a test. */
function mayImportUiDoor(unit, file) {
  return file.startsWith(`apps/web/src/${unit.id}/ui/`) || file.startsWith('apps/web/tests/')
}

/**
 * A domain's blocks entry, `blocks/index.ts` (or `blocks.tsx`): what it puts on a public site, in
 * the plugin that serves the site. Server and browser both load it, so it reaches the domain's
 * server code only through a dynamic `import()` ({@link browserImportFindings}).
 */
export function isDomainBlocksEntry(target, id) {
  return normaliseModulePath(target) === `apps/web/src/${id}/blocks`
}

/**
 * The part of an installed plugin that is the app's own code, or null: `'app'` for its
 * `apps/web/src/plugins/<id>/app/` folder, where the app hands the plugin its own things, and
 * `'support'` for a `support/` folder of the scaffold's tests, where it hands its cases to the
 * plugin's suites. The rest of the plugin, its package included, is installable in any app.
 */
export function appOwnedPartOf(file) {
  const id = pluginIdOfPath(file)
  const root = `apps/web/src/plugins/${id}/`
  if (id === null || !file.startsWith(root)) return null
  const rest = file.slice(root.length)
  if (rest.startsWith('app/')) return 'app'
  return /^tests\/(?:[^/]+\/)*support\//.test(rest) ? 'support' : null
}

/**
 * THE rule for what {@link appOwnedPartOf} may import of the app's domain `id`, which every checker
 * reads (`pnpm plugin check`, the plugins and the units checks): its `public.ts`, its contracts and
 * its blocks entry, and from a test's `support/` the domain's own test support
 * (`apps/web/tests/<id>/support/`). Nothing deeper, and nothing at all for the plugin's own code.
 */
export function mayImportDomain(file, target, id) {
  const part = appOwnedPartOf(file)
  if (part === null) return false
  if (isDomainPublicEntry(target, id) || isDomainBlocksEntry(target, id)) return true
  return (
    part === 'support' && normaliseModulePath(target).startsWith(`apps/web/tests/${id}/support/`)
  )
}

/** The unit id a path under a domain root names (`apps/web/src/<id>/…`), or null for a kit folder. */
export function domainIdOfPath(target) {
  const m = /^apps\/web\/(?:src|tests)\/([^/]+)\//.exec(target)
  return m && unitIdProblem(m[1]) === null ? m[1] : null
}

/** What to do about an app-owned plugin file's import past a domain's entries. */
export const appFolderFix = id =>
  `a plugin's app/ folder reaches the domain '${id}' only through '@/${id}/public' and ` +
  `'@/${id}/blocks' (and '@rocketflare/shared/${id}/index'): export what you need from one of them`

/** Where a plugin's manifest sits: its web tree's anchor, or its package's root. */
const PLUGIN_MANIFESTS = id => [
  `apps/web/src/plugins/${id}/plugin.json`,
  `packages/plugin-${id}/plugin.json`,
]

/**
 * A plugin's assembly, when its manifest declares one: `{ files, classOf }` (the assembly files,
 * and every file of the plugin sorted engine or scaffold). `null` for a plugin of the older shape,
 * whose engine still imports its mounts, and for one with no readable manifest.
 */
function pluginAssembly(repoRoot, id, files) {
  const file = PLUGIN_MANIFESTS(id).find(f => exists(repoRoot, f))
  if (!file) return null
  let manifest
  try {
    manifest = JSON.parse(read(repoRoot, file))
  } catch {
    return null
  }
  if (!hasAssembly(manifest)) return null
  return { files: new Set(assemblyFiles(manifest)), classOf: classify(manifest, files) }
}

/** A module path → the file of `files` it names, probed in the order TypeScript resolves. */
function fileOfModule(target, files) {
  for (const ext of ['', '.ts', '.tsx', '.mts', '.js', '/index.ts', '/index.tsx']) {
    if (files.has(`${target}${ext}`)) return `${target}${ext}`
  }
  return null
}

/**
 * The finding for one import inside a plugin with an assembly: an engine file (not a test, not an
 * assembly file) importing one of the plugin's scaffold files. `null` when the import is allowed.
 */
function engineImportsScaffold(unit, file, imported, target, fileSet) {
  const sorted = unit.assembly
  if (!sorted || isTestFile(file) || sorted.files.has(file)) return null
  if (sorted.classOf.get(file) !== 'engine') return null
  const into = fileOfModule(target, fileSet)
  if (!into || sorted.classOf.get(into) !== 'scaffold') return null
  return finding('fail', unit.id, 'engine-imports-scaffold', {
    file,
    line: imported.line,
    problem: `is the plugin's engine, and imports its scaffold file ${into} ('${imported.specifier}')`,
    fix: `the engine imports no scaffold file: the assembly (${[...sorted.files].join(', ')}) attaches routes and pages to it. Move what this file needs into the engine, or attach it in the assembly`,
  })
}

/** A plugin's published entries: server, UI, shared contracts, CLI commands. */
export function isPluginPublishedEntry(target, id) {
  const p = normaliseModulePath(target)
  return PLUGIN_ROOTS.some(root => pluginEntriesUnder(root, id).includes(p))
}

const HOST_ROOTS = [
  'apps/web/src/',
  'apps/web/tests/',
  'apps/cli/src/',
  'apps/cli/tests/',
  'packages/shared/src/',
  // The kit's workspace packages: reached only through a declared one (`DECLARED_PACKAGE_ENTRIES`).
  'packages/kit-',
]

const isDeclared = target => isDeclaredEntry(target)

const appListFiles = new Set(Object.values(APP_LISTS).map(normaliseModulePath))

/**
 * The import walk. One finding per import that crosses a boundary it may not, and a `warn` per
 * imported table object of another unit (directly, or re-exported through its door).
 */
export function importFindings(repoRoot, units, { coreFiles = null } = {}) {
  const out = []
  const reader = createExportReader({ repoRoot, resolve: resolveSpecifier })
  const tableExports = new Map()
  for (const u of units) {
    for (const t of u.definedTables) {
      if (!t.exportName) continue
      const key = normaliseModulePath(t.file)
      const names = tableExports.get(key) ?? new Map()
      names.set(t.exportName, t.name)
      tableExports.set(key, names)
    }
  }
  /** The table a name imported from `target` resolves to, when it is one of `owner`'s. */
  const tableOf = (target, name, owner) => {
    let file = null
    try {
      const resolved = reader.resolveExport(fileFor(repoRoot, target) ?? target, name)
      file = resolved?.file ?? null
    } catch {
      return null
    }
    if (!file || unitOfPath(file, units) !== owner) return null
    return tableExports.get(normaliseModulePath(file))?.get(name) ?? null
  }
  const where = (file, line) => ({ file, line })
  for (const unit of units) {
    const fileSet = unit.assembly ? new Set(unit.files) : null
    for (const file of unit.files) {
      const source = read(repoRoot, file)
      for (const imported of moduleImports(source, file)) {
        const target = resolveSpecifier(file, imported.specifier)
        if (!target) continue
        const normalised = normaliseModulePath(target)
        const owner = unitOfPath(normalised, units)
        if (owner === unit) {
          const inside = fileSet && engineImportsScaffold(unit, file, imported, target, fileSet)
          if (inside) out.push(inside)
          continue
        }
        if (owner) {
          if (unit.kind === 'plugin' && owner.kind === 'domain') {
            if (mayImportDomain(file, normalised, owner.id)) continue
            out.push(
              finding('fail', unit.id, 'plugin-imports-domain', {
                ...where(file, imported.line),
                problem: `imports '${imported.specifier}' from the app's domain '${owner.id}'`,
                fix: appOwnedPartOf(file)
                  ? appFolderFix(owner.id)
                  : 'a plugin is installable in any app, so it cannot know this one’s domains — ' +
                    'offer an extension point (ServerPlugin.extensions) or an event the domain ' +
                    `handles. The app's own wiring goes in apps/web/src/plugins/${unit.id}/app/`,
              })
            )
            continue
          }
          if (unit.kind === 'domain' && owner.kind === 'domain') {
            if (!unit.dependsOn.includes(owner.id)) {
              out.push(
                finding('fail', unit.id, 'undeclared-dependency', {
                  ...where(file, imported.line),
                  problem: `imports '${imported.specifier}' from the domain '${owner.id}', which its dependsOn does not list`,
                  fix: `add '${owner.id}' to dependsOn in apps/web/src/${unit.id}/index.ts — or, to react to something that happened there, handle its event instead`,
                })
              )
            }
            const schemaModule = normalised.startsWith(`apps/web/src/${owner.id}/db`)
            const uiDoor = isDomainUiDoor(normalised, owner.id)
            if (uiDoor && !mayImportUiDoor(unit, file)) {
              out.push(
                finding('fail', unit.id, 'ui-door-from-server', {
                  ...where(file, imported.line),
                  problem: `imports '${imported.specifier}', the domain '${owner.id}'s UI door, outside its own ui/ folder`,
                  fix: `only a page or component under apps/web/src/${unit.id}/ui/ imports another domain's UI door; the server half reaches '${owner.id}' through '@/${owner.id}/public'`,
                })
              )
              continue
            }
            if (!isDomainPublicEntry(normalised, owner.id) && !uiDoor && !schemaModule) {
              out.push(
                finding('fail', unit.id, 'internal-import', {
                  ...where(file, imported.line),
                  problem: `imports '${imported.specifier}', inside the domain '${owner.id}'`,
                  fix: `reach '${owner.id}' through '@/${owner.id}/public' (or its contracts, '@rocketflare/shared/${owner.id}/index'; from a page, its UI door '@/${owner.id}/ui/public'); add what you need to its public.ts or ui/public.ts`,
                })
              )
              continue
            }
          } else if (
            unit.kind === 'domain' &&
            owner.kind === 'plugin' &&
            !unit.dependsOn.includes(owner.id) &&
            !file.startsWith('apps/web/tests/')
          ) {
            // A warning, not the domain rule's failure: copies made before a domain could name a
            // plugin already import plugins from their domains, and an upgrade must not turn their
            // gate red. Undeclared, the flow is missing from Settings → Domains, and turning the
            // plugin off gives no warning about the domains that stop with it. A test importing a
            // plugin is no data flow, so the domain's tests are exempt.
            out.push(
              finding('warn', unit.id, 'undeclared-plugin-dependency', {
                ...where(file, imported.line),
                problem: `imports '${imported.specifier}' from the plugin '${owner.id}', which its dependsOn does not list`,
                fix: `add '${owner.id}' to dependsOn in apps/web/src/${unit.id}/index.ts, so the data flow shows in Settings → Domains and turning '${owner.id}' off names this domain (a warning for now; it will fail later)`,
              })
            )
          }
          if (owner.kind === 'plugin' && !isPluginPublishedEntry(normalised, owner.id)) {
            // Plugin → plugin internals are `packages/kit-testkit/checks/config/plugins.test.ts`'s finding; a domain
            // reaching into a plugin is this one's.
            if (unit.kind === 'domain') {
              out.push(
                finding('fail', unit.id, 'internal-import', {
                  ...where(file, imported.line),
                  problem: `imports '${imported.specifier}', inside the plugin '${owner.id}'`,
                  fix: `reach a plugin only through its published entries ('@/plugins/${owner.id}', '@/plugins/${owner.id}/ui', its shared contracts)`,
                })
              )
              continue
            }
          }
          for (const name of imported.names) {
            const table = tableOf(normalised, name, owner)
            if (!table) continue
            out.push(
              finding('warn', unit.id, 'table-use', {
                ...where(file, imported.line),
                problem: `uses ${owner.kind === 'domain' ? 'the domain' : 'the plugin'} '${owner.id}'s table ${table} (${name}) directly`,
                fix:
                  `read and write it through '${owner.id}'s public functions` +
                  (owner.kind === 'domain' ? ` ('@/${owner.id}/public')` : '') +
                  ', so its own rules apply (access checks, row limits, invariants) and the edge ' +
                  "shows in the dependency graph. Direct writes are invisible to the owner's " +
                  'kill switch and to "exposes data from"',
              })
            )
          }
          continue
        }
        // Kit core. A domain reaches it only through the declared entries — the plugin rule.
        if (unit.kind !== 'domain') {
          // `appOwnedPartOf` may name a DOMAIN's entry; a folder the app never listed is none.
          const id = domainIdOfPath(normalised)
          if (id !== null && mayImportDomain(file, normalised, id)) {
            out.push(
              finding('fail', unit.id, 'plugin-imports-domain', {
                ...where(file, imported.line),
                problem: `imports '${imported.specifier}', and '${id}' is no domain of this app`,
                fix: `add the domain to ${APP_LISTS.web}, or move the code into apps/web/src/plugins/${unit.id}/app/`,
              })
            )
          }
          continue
        }
        if (appListFiles.has(normalised)) {
          out.push(
            finding('fail', unit.id, 'kit-import', {
              ...where(file, imported.line),
              problem: `imports the app's unit list '${imported.specifier}'`,
              fix: 'a domain reaches another through its public.ts, never through the app lists',
            })
          )
          continue
        }
        if (isDeclared(normalised)) continue
        if (!HOST_ROOTS.some(root => normalised.startsWith(root))) continue
        out.push(
          finding('fail', unit.id, 'kit-import', {
            ...where(file, imported.line),
            problem: `imports '${imported.specifier}', a kit module that is not a declared entry`,
            fix: testKitHint(file, imported) ?? `replace with: ${suggestionFor(normalised)}`,
          })
        )
      }
    }
  }
  // Kit core never imports a domain except through the app's unit lists.
  const domainUnits = units.filter(u => u.kind === 'domain')
  if (domainUnits.length > 0) {
    const core = coreFiles ?? coreSourceFiles(repoRoot, units)
    for (const file of core) {
      if (appListFiles.has(normaliseModulePath(file))) continue
      for (const imported of moduleImports(read(repoRoot, file), file)) {
        const target = resolveSpecifier(file, imported.specifier)
        if (!target) continue
        const owner = unitOfPath(normaliseModulePath(target), domainUnits)
        if (!owner) continue
        out.push(
          finding('fail', owner.id, 'core-imports-domain', {
            ...where(file, imported.line),
            problem: `kit core imports '${imported.specifier}' from the domain '${owner.id}'`,
            fix: `wire the domain in ${APP_LISTS.web} (and its twins); core reads every domain through the unit list`,
          })
        )
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- the browser's half

/** A domain's server half: its door, its services, its tables and its `defineDomain`. */
const isDomainServerModule = (target, id) =>
  new RegExp(`^apps/web/src/${id}(?:/(?:public|server|db)(?:/|$)|$)`).test(target)

/**
 * The client/server split across a plugin's `app/` folder. What the browser loads (a plugin's
 * `ui.ts` and `ui/`, and every blocks entry its `app/` names) is followed through its static value
 * imports, inside the plugin's web tree and the domains; reaching a domain's server half that way
 * is a `fail`, because the bundle would hold it. A type, and a dynamic `import()` inside a loader,
 * are not followed.
 */
export function browserImportFindings(repoRoot, units) {
  const domains = units.filter(u => u.kind === 'domain')
  const plugins = units.filter(u => u.kind === 'plugin')
  const out = []
  const seen = new Set()
  const importsOf = file =>
    moduleImports(read(repoRoot, file), file)
      .filter(i => !i.typeOnly)
      .map(i => ({ ...i, target: resolveSpecifier(file, i.specifier) }))
      .filter(i => i.target !== null)
  const follow = (plugin, file) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const { specifier, target, line } of importsOf(file)) {
      const normalised = normaliseModulePath(target)
      const domain = unitOfPath(normalised, domains)
      if (domain && isDomainServerModule(normalised, domain.id)) {
        out.push(
          finding('fail', unitOfPath(file, domains)?.id ?? plugin.id, 'browser-imports-server', {
            file,
            line,
            problem: `imports '${specifier}', server code of the domain '${domain.id}', and the browser loads this file`,
            fix: 'use `import type`, or import it inside the function that runs on the server: `await import(…)`',
          })
        )
        continue
      }
      const next = fileFor(repoRoot, normalised)
      if (next && (domain || next.startsWith(`apps/web/src/plugins/${plugin.id}/`))) {
        follow(plugin, next)
      }
    }
  }
  for (const plugin of plugins) {
    const web = `apps/web/src/plugins/${plugin.id}/`
    for (const file of plugin.files) {
      if (!file.startsWith(web) || isTestFile(file)) continue
      if (/^ui(?:\.tsx?$|\/)/.test(file.slice(web.length))) follow(plugin, file)
      if (appOwnedPartOf(file) !== 'app') continue
      for (const { target } of importsOf(file)) {
        const domain = domains.find(d => isDomainBlocksEntry(target, d.id))
        const entry = domain && fileFor(repoRoot, normaliseModulePath(target))
        if (entry) follow(plugin, entry)
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- kit-internal imports

/** A resolved module path inside a kit package's `internal/` (kit-internal by its path). */
export const isKitInternalPath = target =>
  /^packages\/kit-[a-z0-9-]+\/src\/(?:.+\/)?internal(?:\/|$)/.test(normaliseModulePath(target))

/**
 * The app's own folders whose files are read for kit-internal imports beside the units' files:
 * its source, scripts and tests, its CLI and its shared contracts. The kit repository's own
 * white-box tests (`apps/web/tests/kit-only/`) are skipped: a copy never has them.
 */
export const APP_CODE_DIRS = Object.freeze([
  'apps/web/src',
  'apps/web/scripts',
  'apps/web/tests',
  'apps/cli/src',
  'apps/cli/tests',
  'apps/evals',
  'packages/shared/src',
])
const KIT_ONLY_TESTS = 'apps/web/tests/kit-only/'

/**
 * One `warn` per import of a kit-internal module from the app's own code, a domain or a plugin
 *. Kit-internal modules carry no promise: every package ships
 * together, so an upgrade changes them freely, and the import may stop compiling. A domain's
 * import of a kit module outside the declared entries is already `importFindings`' failure, so it
 * is not warned twice.
 */
export function kitInternalFindings(repoRoot, units) {
  const owners = new Map()
  for (const u of units) for (const f of u.files) owners.set(f, u)
  const files = new Set(owners.keys())
  for (const dir of APP_CODE_DIRS)
    for (const f of sourceFilesUnder(repoRoot, dir)) if (!f.startsWith(KIT_ONLY_TESTS)) files.add(f)
  const out = []
  for (const file of [...files].sort()) {
    const unit = owners.get(file) ?? null
    let imports
    try {
      imports = moduleImports(read(repoRoot, file), file)
    } catch {
      continue
    }
    for (const imported of imports) {
      const target = resolveSpecifier(file, imported.specifier)
      if (!target || !isKitInternalPath(target)) continue
      if (unit?.kind === 'domain' && !isDeclared(normaliseModulePath(target))) continue
      out.push(
        finding('warn', unit?.id ?? 'app', 'kit-internal-import', {
          file,
          line: imported.line,
          problem: `imports '${imported.specifier}', a kit-internal module: an upgrade may change or remove it without notice`,
          fix:
            'import a public entry instead (docs/CONCEPTS.md §21, docs/plugin-api.md for a plugin); ' +
            'if none carries what you need, copy the helper into your own code, or ask for the ' +
            'module to be made public',
        })
      )
    }
  }
  return out
}

// ---------------------------------------------------------------- public functions

/**
 * The file whose exported FUNCTIONS other units call: a domain's `public.ts`, a plugin's server
 * entry. `null` when the unit has none.
 */
export function publicDoorOf(repoRoot, unit) {
  const bases =
    unit.kind === 'domain'
      ? [`apps/web/src/${unit.id}/public`]
      : [`apps/web/src/plugins/${unit.id}/index`, `packages/plugin-${unit.id}/src/index`]
  const candidates = bases.flatMap(base => ['.ts', '.tsx'].map(ext => `${base}${ext}`))
  return candidates.find(f => exists(repoRoot, f)) ?? null
}

const unwrapExpression = node => {
  let n = node
  while (
    n &&
    (n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'ParenthesizedExpression')
  ) {
    n = n.expression
  }
  return n
}

/**
 * A pure SQL builder: a function that is not `async`, not a generator, and whose DECLARED return
 * type is Drizzle's `SQL` (`SQL`, `SQL<T>`, or a qualified `x.SQL`). It runs nothing — it returns
 * a query fragment over the unit's own tables for the caller to put in a query it runs in its own
 * tenant-scoped transaction — so there is nothing for the kill switch to refuse, and wrapping it
 * in `definePublic` (which is async) would make it unusable inside a query. The annotation is the
 * declaration: an inferred return type is not read, so the exemption is always written down.
 */
function isSqlBuilder(fn) {
  if (fn.async || fn.generator) return false
  const type = fn.returnType?.typeAnnotation
  if (type?.type !== 'TSTypeReference') return false
  const name = type.typeName
  const last =
    name?.type === 'Identifier'
      ? name.name
      : name?.type === 'TSQualifiedName'
        ? name.right?.name
        : null
  return last === 'SQL'
}

/**
 * Every exported FUNCTION of a unit's public door that is not `definePublic(...)`: `[{ name, line,
 * what }]`, `what` one of `function`, `object of functions`, `export *`.
 *
 * Exempt: types and interfaces, constants (anything that is not a function or — in a domain — an
 * object holding functions), pure SQL builders (`isSqlBuilder`: sync, declared to return Drizzle's
 * `SQL`), classes (an error a caller tests with `instanceof`; a constructor
 * cannot be wrapped, so a class that reaches a tenant is a review matter), and whatever comes from
 * the shared contracts or a
 * package (pure code that never touches a tenant). A name re-exported from a sibling module is
 * followed to its declaration, so `export { x } from './x'` is wrapped where it is declared or not
 * at all. A plugin's server entry exports its `ServerPlugin` object, so objects are not read there.
 */
export function unwrappedPublicExports(repoRoot, file, options = {}) {
  return publicDoorExports(repoRoot, file, options).filter(e => e.what !== 'public')
}

/**
 * Every exported function of a public door, read as {@link unwrappedPublicExports} reads it, with
 * the ones that ARE `definePublic(...)` included as `what: 'public'`.
 */
export function publicDoorExports(repoRoot, file, { objects = true } = {}) {
  const reader = createExportReader({ repoRoot, resolve: resolveSpecifier })
  const modules = new Map()
  const moduleOf = rel => {
    const cached = modules.get(rel)
    if (cached) return cached
    const source = read(repoRoot, rel)
    const program = parse(rel, source)
    const locals = new Map()
    const imports = new Map()
    const note = (name, node) => {
      if (name && !locals.has(name)) locals.set(name, node)
    }
    for (const node of program.body) {
      const decl = node.type === 'ExportNamedDeclaration' ? node.declaration : node
      if (node.type === 'ImportDeclaration') {
        if (node.importKind === 'type') continue
        for (const sp of node.specifiers ?? []) {
          if (sp.importKind === 'type') continue
          const imported =
            sp.type === 'ImportDefaultSpecifier'
              ? 'default'
              : sp.type === 'ImportNamespaceSpecifier'
                ? '*'
                : sp.imported.type === 'Identifier'
                  ? sp.imported.name
                  : String(sp.imported.value)
          imports.set(sp.local.name, { from: node.source.value, imported })
        }
        continue
      }
      if (!decl) continue
      if (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') {
        note(decl.id?.name, decl)
      } else if (decl.type === 'VariableDeclaration') {
        for (const d of decl.declarations) if (d.id?.type === 'Identifier') note(d.id.name, d.init)
      }
    }
    const module = { source, program, locals, imports }
    modules.set(rel, module)
    return module
  }

  /** What `node` (a declaration or an initialiser) is, in `rel`: null when it may be exported. */
  const kindOf = (rel, node, seen) => {
    const n = unwrapExpression(node)
    if (!n) return null
    switch (n.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return isSqlBuilder(n) ? null : 'function'
      case 'CallExpression':
        // `definePublic(...)` is the one call that makes a public function; any other call's
        // result is exempt (a constant, a schema, a class instance).
        return n.callee?.type === 'Identifier' && n.callee.name === 'definePublic' ? 'public' : null
      case 'Identifier':
        return localKind(rel, n.name, seen)
      case 'ObjectExpression':
        if (!objects) return null
        for (const prop of n.properties) {
          if (prop.type !== 'Property') continue
          if (prop.method || kindOf(rel, prop.value, seen) === 'function')
            return 'object of functions'
        }
        return null
      default:
        return null
    }
  }

  /** What the binding `name` of `rel` is. */
  const localKind = (rel, name, seen = new Set()) => {
    const key = `${rel}#${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const module = moduleOf(rel)
    if (module.locals.has(name)) return kindOf(rel, module.locals.get(name), seen)
    const imported = module.imports.get(name)
    if (imported) return importedKind(rel, imported.from, imported.imported, seen)
    return null
  }

  /** What `name` exported by `specifier` (imported from `rel`) is. */
  const importedKind = (rel, specifier, name, seen) => {
    const target = resolveSpecifier(rel, specifier)
    if (!target) return null // a package
    const normalised = normaliseModulePath(target)
    if (normalised.startsWith('packages/shared/')) return null // pure contracts
    const targetFile = fileFor(repoRoot, normalised)
    if (!targetFile) return null
    if (name === '*') return 'export *'
    let resolved = null
    try {
      resolved = reader.resolveExport(targetFile, name)
    } catch {
      return null
    }
    if (!resolved || resolved.kind === 'external') return null
    if (normaliseModulePath(resolved.file).startsWith('packages/shared/')) return null
    // Read where it is declared, so an exemption (a SQL builder) holds through a re-export.
    if (resolved.kind === 'function')
      return moduleOf(resolved.file).locals.has(name)
        ? localKind(resolved.file, name, seen)
        : 'function'
    if (resolved.kind !== 'const') return null
    return localKind(resolved.file, name, seen)
  }

  const out = []
  const { source, program } = moduleOf(file)
  const flag = (name, node, what) => {
    if (what) out.push({ name, line: lineAt(source, node.start), what })
  }
  for (const node of program.body) {
    if (node.type === 'ExportNamedDeclaration') {
      if (node.exportKind === 'type') continue
      const decl = node.declaration
      if (decl) {
        if (decl.type === 'FunctionDeclaration') {
          if (decl.declare) continue
          flag(decl.id?.name ?? 'default', decl, kindOf(file, decl, new Set()))
        } else if (decl.type === 'VariableDeclaration') {
          for (const d of decl.declarations) {
            for (const name of d.id?.type === 'Identifier' ? [d.id.name] : []) {
              flag(name, d, kindOf(file, d.init, new Set()))
            }
          }
        }
        continue
      }
      for (const sp of node.specifiers ?? []) {
        if (sp.exportKind === 'type') continue
        const exported =
          sp.exported.type === 'Identifier' ? sp.exported.name : String(sp.exported.value)
        const local = sp.local.type === 'Identifier' ? sp.local.name : String(sp.local.value)
        flag(
          exported,
          sp,
          node.source
            ? importedKind(file, node.source.value, local, new Set())
            : localKind(file, local)
        )
      }
      continue
    }
    if (node.type === 'ExportAllDeclaration') {
      if (node.exportKind === 'type') continue
      const what = importedKind(file, node.source.value, '*', new Set())
      flag(node.exported ? String(node.exported.name ?? node.exported.value) : '*', node, what)
      continue
    }
    if (node.type === 'ExportDefaultDeclaration') {
      flag('default', node, kindOf(file, node.declaration, new Set()))
    }
  }
  return out
}

/**
 * The kill switch on the doors other units call: every function a domain's `public.ts` exports
 * must be `definePublic('<id>', …)`, which refuses while the unit is off for the caller's
 * organisation — a `fail`. A plugin's server entry gets the same reading, also a `fail`, with its
 * objects left unread (the `ServerPlugin` object it exports is one): a published function that is
 * not wrapped would run while the plugin is turned off, which is what the switch promises not to.
 */
export function publicDoorFindings(repoRoot, units) {
  const out = []
  for (const unit of units) {
    const file = publicDoorOf(repoRoot, unit)
    if (!file) continue
    const domain = unit.kind === 'domain'
    for (const e of unwrappedPublicExports(repoRoot, file, { objects: domain })) {
      const whatText =
        e.what === 'export *'
          ? `re-exports a module with \`export *\`, whose functions cannot be checked`
          : `exports the ${e.what} '${e.name}' without definePublic`
      out.push(
        finding('fail', unit.id, 'public-unwrapped', {
          file,
          line: e.line,
          problem: `${whatText}, so it runs while '${unit.id}' is turned off for the caller's organisation`,
          fix:
            e.what === 'export *'
              ? 'export the names one by one, each function wrapped'
              : `export const ${e.name} = definePublic('${unit.id}', async (caller, …) => { … }) ` +
                "from '@rocketflare/kit-sdk/auth' — or, for a helper that needs no tenant, move it to the " +
                'shared contracts',
        })
      )
    }
  }
  return out
}

/**
 * The functions each unit publishes to the others — every `definePublic(...)` export of its public
 * door (a domain's `public.ts`, a plugin's server entry) — and, for each one, the units whose code
 * imports it (tests excluded: a test is no data flow). `[{ unit, kind, file, functions: [{ name,
 * callers }] }]`, units without a door or a wrapped function left out, everything sorted.
 *
 * A namespace import (`import * as hr from '@/example-hr/public'`) names nothing, so it counts as
 * a call of every function the door publishes. Read by `packages/kit-tools/bin/unit-doors.mjs`, which writes the
 * list the unit inventory serves (`apps/web/src/units/public-functions.ts`).
 */
export function publicFunctions(repoRoot, units) {
  const out = []
  for (const unit of units) {
    const file = publicDoorOf(repoRoot, unit)
    if (!file) continue
    const names = publicDoorExports(repoRoot, file, { objects: unit.kind === 'domain' })
      .filter(e => e.what === 'public')
      .map(e => e.name)
    if (names.length === 0) continue
    const door = normaliseModulePath(file)
    const callers = new Map(names.map(n => [n, new Set()]))
    for (const caller of units) {
      if (caller === unit) continue
      for (const f of caller.files) {
        if (f.startsWith('apps/web/tests/') || f.startsWith('apps/cli/')) continue
        for (const imp of moduleImports(read(repoRoot, f), f)) {
          if (imp.typeOnly) continue
          const target = resolveSpecifier(f, imp.specifier)
          if (!target || normaliseModulePath(target) !== door) continue
          const used = imp.namespace ? names : imp.names.filter(n => callers.has(n))
          for (const n of used) callers.get(n)?.add(caller.id)
        }
      }
    }
    out.push({
      unit: unit.id,
      kind: unit.kind,
      file,
      functions: [...names].sort().map(name => ({
        name,
        callers: [...(callers.get(name) ?? [])].sort(),
      })),
    })
  }
  return out.sort((a, b) => a.unit.localeCompare(b.unit))
}

/** Where `packages/kit-tools/bin/unit-doors.mjs` writes {@link publicFunctions} for the unit inventory. */
export const UNIT_DOORS_FILE = 'apps/web/src/units/public-functions.json'

/** The file's contents for the checkout at `repoRoot`: Biome's JSON formatting, one trailing newline. */
export function publicFunctionsJson(repoRoot, { manifest = null, units = null } = {}) {
  const all = units ?? readUnits(repoRoot, { manifest })
  const body = {
    generatedBy: 'node packages/kit-tools/bin/unit-doors.mjs',
    units: publicFunctions(repoRoot, all),
  }
  return formatJson(body)
}

/** The extension a module path has on disk, or null. */
function fileFor(repoRoot, modulePath) {
  for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = `${modulePath}${ext}`
    const abs = path.join(repoRoot, candidate)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return candidate
  }
  return null
}

/** The kit's own source files (no unit's, no tests): what must never import a domain. */
export function coreSourceFiles(repoRoot, units) {
  // The app's source and every kit package's (`./source-roots.mjs`), with shared and the CLI.
  return [...sourceRoots(repoRoot, { kinds: ['kit'] }), 'packages/shared/src', 'apps/cli/src']
    .flatMap(dir => sourceFilesUnder(repoRoot, dir))
    .filter(f => !unitOfPath(f, units))
}

/**
 * The page slots a unit fills and renders (`UiPlugin.sections`, `<UnitSections slot=…>`), read
 * from source. A slot is `<owner unit id>.<name>`; a unit renders only its own slots, and fills
 * its own or one of a unit it depends on: the section reads the host's record through the host's
 * public door, so the edge is the same one an import would need. A plugin never fills a domain's
 * slot (it cannot know this app's domains); a plugin filling another plugin's is a `warn`, as a
 * plugin import a domain's `dependsOn` does not list is. Both literals: anything else fails — a
 * `sections` that is not an array literal (a const, `.concat`), a spread or a non-object entry, a
 * slot that is not a string literal, `UnitSections` under an alias or a namespace rendered with
 * spread props or used other than as a JSX tag. `createKitUi` holds the same edge at run time.
 */
export function sectionFindings(repoRoot, units) {
  const out = []
  const byId = new Map(units.map(u => [u.id, u]))
  const SLOT = /^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*$/
  for (const unit of units) {
    for (const file of unit.files) {
      const source = read(repoRoot, file)
      if (!/\bsections\b|UnitSections/.test(source)) continue
      const program = parse(file, source)
      const at = node => ({ file, line: lineAt(source, node.start) })
      const fail = (node, problem, fix) =>
        out.push(finding('fail', unit.id, 'slot', { ...at(node), problem, fix }))
      const filled = []
      const rendered = []
      // The unit's UI entry, or a file naming the UI types: every `sections` key in it is the
      // page-slot list. Elsewhere only an object that looks like a UI unit, or a list holding a
      // `slot`, is — a plugin's own `sections` of something else is left alone.
      const strictFile =
        /(^|\/)ui(\/index)?\.[cm]?[jt]sx?$/.test(file) ||
        /\b(UiPlugin|defineDomainUi|DomainUi)\b/.test(source)
      // `UnitSections` under any local name: `import { UnitSections as S }`, `import * as K`.
      const sectionNames = new Set()
      const namespaces = new Set()
      const importIds = new Set()
      for (const stmt of program.body) {
        if (stmt.type !== 'ImportDeclaration') continue
        const from = stmt.source.value
        for (const spec of stmt.specifiers ?? []) {
          importIds.add(spec.local.start)
          if (spec.imported) importIds.add(spec.imported.start)
          const imported = spec.imported?.name ?? stringOf(spec.imported)
          if (spec.type === 'ImportSpecifier' && imported === 'UnitSections')
            sectionNames.add(spec.local.name)
          if (
            spec.type === 'ImportNamespaceSpecifier' &&
            /plugins\/api|@rocketflare\/kit-(ui|sdk)/.test(from)
          )
            namespaces.add(spec.local.name)
        }
      }
      const keyOf = p =>
        p.type === 'Property' && !p.computed
          ? p.key.type === 'Identifier'
            ? p.key.name
            : stringOf(p.key)
          : null
      const UI_KEYS = new Set(['routes', 'nav', 'notificationLinks', 'homeLinks', 'chatCards'])
      const holdsSlot = el =>
        el?.type === 'ObjectExpression' && el.properties.some(p => keyOf(p) === 'slot')
      walkAst(program, node => {
        if (node.type === 'JSXOpeningElement' || node.type === 'JSXClosingElement') {
          const name = node.name
          const isSections =
            (name?.type === 'JSXIdentifier' && sectionNames.has(name.name)) ||
            (name?.type === 'JSXMemberExpression' &&
              name.object?.type === 'JSXIdentifier' &&
              namespaces.has(name.object.name) &&
              name.property?.name === 'UnitSections')
          if (!isSections || node.type === 'JSXClosingElement') return
          const attrs = node.attributes ?? []
          if (attrs.some(a => a.type === 'JSXSpreadAttribute')) {
            fail(
              node,
              'renders <UnitSections> with spread props: the slot cannot be read from source',
              `write slot="${unit.id}.<name>" as a string literal, with no spread`
            )
            return
          }
          const attr = attrs.find(a => a.type === 'JSXAttribute' && a.name?.name === 'slot')
          const value =
            attr?.value?.type === 'JSXExpressionContainer' ? attr.value.expression : attr?.value
          rendered.push({ slot: stringOf(value), node })
          return
        }
        // `UnitSections` other than as a JSX tag (`createElement(UnitSections, …)`, a const
        // alias): the slot it renders cannot be read.
        if (
          (node.type === 'Identifier' &&
            sectionNames.has(node.name) &&
            !importIds.has(node.start)) ||
          (node.type === 'MemberExpression' &&
            !node.computed &&
            node.object?.type === 'Identifier' &&
            namespaces.has(node.object.name) &&
            node.property?.name === 'UnitSections')
        ) {
          fail(
            node,
            'uses UnitSections other than as a JSX element, so the slot it renders cannot be read from source',
            `render it as <UnitSections slot="${unit.id}.<name>" … />`
          )
          return
        }
        if (node.type !== 'ObjectExpression') return
        const keys = node.properties.map(keyOf)
        const prop = node.properties.find(p => keyOf(p) === 'sections')
        if (!prop) return
        const value = prop.value
        const looksUi = keys.some(k => UI_KEYS.has(k))
        const strict =
          strictFile ||
          looksUi ||
          (value?.type === 'ArrayExpression' && value.elements.some(holdsSlot))
        if (!strict) return
        const literalFix = `write sections: [{ id, slot: '${unit.id}.<name>', Component }] inline — the boundary check reads every slot from source`
        if (value?.type !== 'ArrayExpression') {
          fail(prop, '`sections` is not an array literal, so its slots cannot be read', literalFix)
          return
        }
        for (const el of value.elements) {
          if (el === null) continue
          if (el.type !== 'ObjectExpression') {
            fail(
              el,
              el.type === 'SpreadElement'
                ? '`sections` spreads a list in, so its slots cannot be read'
                : 'a `sections` entry is not an object literal, so its slot cannot be read',
              literalFix
            )
            continue
          }
          if (el.properties.some(p => p.type !== 'Property' || p.computed)) {
            fail(
              el,
              'a `sections` entry spreads or computes a key, so its slot cannot be read',
              literalFix
            )
            continue
          }
          const slotProp = el.properties.find(p => keyOf(p) === 'slot')
          filled.push({ slot: slotProp ? stringOf(slotProp.value) : null, node: el })
        }
      })
      for (const { slot, node } of rendered) {
        if (slot === null || !SLOT.test(slot)) {
          out.push(
            finding('fail', unit.id, 'slot', {
              ...at(node),
              problem: `renders <UnitSections> with a slot that is not a literal '<unit id>.<name>'`,
              fix: `write slot="${unit.id}.<name>" as a string literal — the boundary check reads it from source`,
            })
          )
        } else if (slot.slice(0, slot.indexOf('.')) !== unit.id) {
          out.push(
            finding('fail', unit.id, 'slot', {
              ...at(node),
              problem: `renders the slot '${slot}', which is not its own`,
              fix: `a unit renders only its own slots: name it '${unit.id}.<name>'`,
            })
          )
        }
      }
      for (const { slot, node } of filled) {
        if (slot === null || !SLOT.test(slot)) {
          out.push(
            finding('fail', unit.id, 'slot', {
              ...at(node),
              problem: "fills a section slot that is not a literal '<unit id>.<name>'",
              fix: 'write slot as a string literal — the boundary check reads it from source',
            })
          )
          continue
        }
        const ownerId = slot.slice(0, slot.indexOf('.'))
        if (ownerId === unit.id) continue
        const owner = byId.get(ownerId)
        if (!owner) {
          out.push(
            finding('fail', unit.id, 'slot', {
              ...at(node),
              problem: `fills the slot '${slot}' of '${ownerId}', which is no unit of this app`,
              fix: `drop the section, or install or add the unit '${ownerId}'`,
            })
          )
        } else if (unit.kind === 'plugin' && owner.kind === 'domain') {
          out.push(
            finding('fail', unit.id, 'plugin-imports-domain', {
              ...at(node),
              problem: `fills the slot '${slot}' of the app's domain '${ownerId}'`,
              fix: 'a plugin is installable in any app, so it cannot know this one’s domains — let the domain fill a slot of the plugin instead',
            })
          )
        } else if (unit.kind === 'domain' && !unit.dependsOn.includes(ownerId)) {
          out.push(
            finding('fail', unit.id, 'undeclared-dependency', {
              ...at(node),
              problem: `fills the slot '${slot}' of '${ownerId}', which its dependsOn does not list`,
              fix: `add '${ownerId}' to dependsOn in apps/web/src/${unit.id}/index.ts — a section reads the host's record through its public door, so it needs the edge`,
            })
          )
        } else if (unit.kind === 'plugin') {
          out.push(
            finding('warn', unit.id, 'undeclared-dependency', {
              ...at(node),
              problem: `fills the slot '${slot}' of the plugin '${ownerId}'`,
              fix: `say in the plugin's README that it needs '${ownerId}' installed: the slot is empty without it`,
            })
          )
        }
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- outside mounts

/**
 * Each OUTSIDE mount a unit declares (`outsideMounts`: an exact path below `/api` outside its own
 * prefix, with a reason) as a `warn` naming the unit, the path, its access and the reason, so the
 * exceptions to the namespace stay visible in every check. Never a `fail`: the app refuses a bad
 * or colliding path when it is built (`@rocketflare/kit-core/http/outside-mounts`). Read from the
 * unit's non-test sources; a plugin package's pristine `scaffold/` copy is not what runs.
 */
export function outsideMountFindings(repoRoot, units) {
  const out = []
  for (const unit of units) {
    const sources = unit.files
      .filter(
        f =>
          /\.[cm]?[jt]sx?$/.test(f) &&
          !isTestFile(f) &&
          !f.startsWith(`packages/plugin-${unit.id}/scaffold/`)
      )
      .map(f => ({ file: f, text: read(repoRoot, f) }))
    for (const m of mountClaims(sources)) {
      if (m.key !== 'outsideMounts') continue
      out.push(
        finding('warn', unit.id, 'outside-mount', {
          file: m.file,
          line: m.line,
          problem:
            typeof m.prefix === 'string'
              ? `mounts the ${m.access ?? '(unread access)'} route ${m.prefix} outside /api/${unit.id}: ${m.reason ?? '(no reason this check can read)'}`
              : 'declares an outside mount whose path this check cannot read (write it as a literal or a constant)',
          fix:
            "an outside mount is the declared exception to /api/<id>: keep its reason current, and move it under the unit's prefix once whoever fixed the path allows it. " +
            "The app refuses one on a kit route, another unit's prefix or another outside path when it is built",
        })
      )
    }
  }
  return out
}

/** Everything: ids, edges, tables, imports. Sorted so two runs print the same list. */
export function unitFindings(repoRoot, { manifest = null, units = null } = {}) {
  const all = units ?? readUnits(repoRoot, { manifest })
  const out = [
    ...identityFindings(repoRoot, all),
    ...tableFindings(all, { kitTables: kitTableDefinitions(repoRoot) }),
    ...importFindings(repoRoot, all),
    ...browserImportFindings(repoRoot, all),
    ...kitInternalFindings(repoRoot, all),
    ...publicDoorFindings(repoRoot, all),
    ...sectionFindings(repoRoot, all),
    ...outsideMountFindings(repoRoot, all),
  ]
  return out.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === 'fail' ? -1 : 1) ||
      (a.file ?? '').localeCompare(b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.problem.localeCompare(b.problem)
  )
}

/**
 * What `pnpm plugin add` checks before copying a byte: the incoming plugin's id against the app's
 * domains and the reserved ids, and its declared tables against every domain's namespace. The
 * plugin's own manifest is all there is at that point — its files are not here yet.
 */
export function incomingPluginFindings(repoRoot, manifest, { kitManifest = null } = {}) {
  const out = []
  const id = manifest?.id
  if (typeof id !== 'string') return out
  const problem = unitIdProblem(id, 'plugin')
  if (problem && RESERVED_UNIT_IDS.includes(id)) {
    out.push(
      finding('fail', id, 'id', {
        file: 'rocketflare-plugin.json',
        problem,
        fix: 'a plugin cannot take a reserved id',
      })
    )
  }
  const domains = readUnits(repoRoot, { manifest: kitManifest }).filter(u => u.kind === 'domain')
  // The kit's own reference plugin, re-added from the kit, is an example like the domains.
  const incomingExample =
    normRepo(manifest?.repo) !== null &&
    normRepo(manifest?.repo) === normRepo(kitManifest?.kit?.repo)
  for (const d of domains) {
    if (d.id === id) {
      out.push(
        finding('fail', id, 'id-collision', {
          file: APP_LISTS.web,
          problem: `'${id}' is already a domain of this app`,
          fix: 'one id per unit — every namespace is keyed by it; rename the domain or do not install this plugin',
        })
      )
    }
    for (const table of manifest?.schema?.tables ?? []) {
      if (typeof table !== 'string' || (incomingExample && d.example)) continue
      if (d.definedTables.some(t => t.name === table) || inNamespace(d, table)) {
        out.push(
          finding('fail', id, 'table-namespace-collision', {
            file: `apps/web/src/${d.id}/index.ts`,
            problem: `the plugin's table ${table} is inside the domain '${d.id}'s namespace (${d.tables ? 'its tables list' : `'${d.tablePrefix}'`})`,
            fix: `give '${d.id}' an exact tables: [...] list in defineDomain, then add the plugin`,
          })
        )
      }
    }
  }
  return out
}

/**
 * In a test, a kit module's helper is the test kit's to hand out: name the symbols and where to find
 * them, rather than the SDK. Null outside `tests/`.
 */
function testKitHint(file, imported) {
  if (!/(^|\/)tests\//.test(file)) return null
  const names = (imported.names ?? []).join(' ') || '<Name>'
  return (
    `in a test, take it from the test kit ('@testkit/integration', '@testkit/unit' or ` +
    `'@rocketflare/kit-testkit/<subpath>'): grep -w ${names} docs/kit-testkit/llms.txt`
  )
}
