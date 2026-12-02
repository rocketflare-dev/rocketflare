/**
 * The conformance rule (plan §8.11; step 8 §6), kit repository only: a contract a sealed caller
 * depends on has a marked conformance suite, or is on the baseline of missing suites, which may
 * only shrink.
 *
 * Three inputs, each read from the tree:
 *
 * - **The declaration** (`./kit-conformance-contracts.mjs`): per package, each contract it offers
 *   or consumes across a seam, keyed by package and contract id: what it is, how its callers are
 *   found (`offers`: modules and export names; `routes`: path prefixes a sealed client calls), who
 *   implements it, the packages its callers live in, and its status.
 * - **The markers**: `conformance('<id>', …)` calls (`@testkit/conformance`), found by parsing,
 *   so a comment or a string never counts, and each must be run by a test file.
 * - **The callers**, derived, never trusted: for `offers`, every file of a kit package that imports
 *   one of the names from one of the modules (the boundary lint's import edges, read by name);
 *   for `routes`, every file of a sealed client package (`ROUTE_CALLER_PACKAGES`) holding a path
 *   literal under one of the prefixes. The declared caller packages must equal the derived ones.
 *
 * The rule fails when a contract has callers and no marked suite and is not on the baseline; when
 * a marker names an undeclared id or is never run; when a baseline line's contract has a suite now,
 * has no callers, or is gone (stale: `pnpm kit:boundaries --update` removes it); when the baseline
 * holds a line its committed version did not (it only shrinks); when a status or a caller list
 * disagrees with the tree; and when a sealed client calls a path no route contract declares.
 *
 * Pure but for `readConformanceInputs` and `committedBaselines`, which read the checkout;
 * `apps/web/tests/kit-only/kit-conformance.test.ts` drives the rest with fixtures.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { createResolver, readDependencies } from './kit-boundaries.mjs'
import {
  CONFORMANCE_CONTRACTS,
  CONTRACT_ONLY_CALLER_PACKAGES,
  ROUTE_CALLER_PACKAGES,
} from './kit-conformance-contracts.mjs'
import { PACKAGE_ROOTS, subpathOf } from './kit-packages.mjs'

export const CONFORMANCE_BASELINE_FILE = 'scripts/kit-conformance-baseline.txt'
export const COVERED = 'covered'
export const MISSING = 'declared, suite missing'

export const CONFORMANCE_BASELINE_HEADER = Object.freeze([
  '# Contracts with sealed callers and no conformance suite yet (pnpm kit:boundaries --update).',
  '# One contract id per line. It only shrinks: a suite for the contract, or its last caller gone,',
  '# removes a line; nothing adds one (scripts/lib/kit-conformance.mjs).',
])

/** Where a marker may sit: the workspace's source, tests included. */
const MARKER_ROOTS = Object.freeze(['apps', 'packages'])
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.wrangler', 'coverage', '.turbo'])
const SOURCE_FILE = /\.(?:tsx?|mts|cts)$/
const TEST_FILE = /\.(?:test|spec)\.tsx?$/
/** A template literal's hole, as a route literal is written: `/api/runs/${}`. */
const HOLE = ['$', '{}'].join('')

/** Ids the marker's own tests use: a fixture of the marker, never a contract. */
export const PROBE_PREFIX = 'probe:'
const ROUTE_LITERAL = /^\/(?:api|auth)(?:\/|$|\$\{\})/

// ---------------------------------------------------------------- the declaration

/**
 * The declaration as one list: `{ package, id, what, offers, routes, implementedBy, callers,
 * status }`, in declaration order. Problems: a duplicated id, an unknown status.
 */
export function declaredContracts(declaration = CONFORMANCE_CONTRACTS) {
  const contracts = []
  const problems = []
  const seen = new Set()
  for (const [pkg, list] of Object.entries(declaration)) {
    for (const c of list) {
      if (seen.has(c.id)) problems.push(`contract ${c.id} is declared twice`)
      seen.add(c.id)
      if (c.status !== COVERED && c.status !== MISSING) {
        problems.push(`contract ${c.id}: status must be '${COVERED}' or '${MISSING}'`)
      }
      if (!c.offers && !c.routes) problems.push(`contract ${c.id} names neither offers nor routes`)
      contracts.push({
        package: pkg,
        offers: [],
        routes: [],
        implementedBy: [],
        ...c,
        callers: [...(c.callers ?? [])].sort(),
      })
    }
  }
  return { contracts, problems }
}

// ---------------------------------------------------------------- the markers

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit)
    return
  }
  if (typeof node.type === 'string') visit(node)
  for (const key of Object.keys(node)) {
    if (key !== 'parent') walk(node[key], visit)
  }
}

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length

/** A string literal's value, a template literal with no substitution's, or null. */
function literalString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null
  }
  return null
}

/**
 * The `conformance(…)` calls in one file: `{ id, line }`, or `{ id: null, line, problem }` when the
 * id is not a literal (a scan cannot read it, so it is refused). The marker is found by its import
 * name (`conformance`, under any local alias) or a `x.conformance(…)` call; parsed, so a comment
 * or a string never counts.
 */
export function findMarkers(file, text) {
  if (!text.includes('conformance')) return []
  const { program } = parseSync(file, text)
  const callees = new Set(['conformance'])
  walk(program, n => {
    if (n.type === 'ImportSpecifier' && (n.imported?.name ?? n.imported?.value) === 'conformance') {
      callees.add(n.local.name)
    }
  })
  // The binding a suite is held in (`export const describeX = conformance(…)`): what a test runs.
  const bound = new Map()
  walk(program, n => {
    if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init) {
      bound.set(n.init.start, n.id.name)
    }
  })
  const found = []
  walk(program, n => {
    if (n.type !== 'CallExpression') return
    const callee = n.callee
    const named =
      (callee.type === 'Identifier' && callees.has(callee.name)) ||
      (callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property?.name === 'conformance')
    if (!named) return
    const line = lineAt(text, n.start)
    const id = literalString(n.arguments[0])
    const name = bound.get(n.start) ? { name: bound.get(n.start) } : {}
    if (id === null) {
      found.push({ id: null, line, ...name, problem: 'the contract id is not a string literal' })
    } else found.push({ id, line, ...name })
  })
  return found
}

function sourceFilesUnder(repoRoot, rel) {
  const abs = path.join(repoRoot, rel)
  if (!fs.existsSync(abs)) return []
  const out = []
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue
    const child = path.posix.join(rel, entry.name)
    if (entry.isDirectory()) out.push(...sourceFilesUnder(repoRoot, child))
    else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(child)
  }
  return out
}

/**
 * Every marker in `files` (repo-relative), each with the test files that run it: itself when it is
 * a test file, else every test file importing the suite by the name it is bound to (or, for a suite
 * bound to no name, importing its module). `read(file)` gives a file's text, `resolve` is the
 * boundary lint's resolver.
 */
export function scanMarkers({ files, read, resolve }) {
  const markers = []
  const texts = new Map()
  const text = file => {
    if (!texts.has(file)) texts.set(file, read(file))
    return texts.get(file)
  }
  for (const file of files) {
    for (const m of findMarkers(file, text(file))) markers.push({ ...m, file })
  }
  const modules = new Set(markers.filter(m => !TEST_FILE.test(m.file)).map(m => m.file))
  // `<module>` → importing test files; `<module>#<name>` → test files importing that name.
  const runners = new Map()
  const ran = (key, file) => runners.set(key, [...(runners.get(key) ?? []), file])
  if (modules.size > 0) {
    for (const file of files) {
      if (!TEST_FILE.test(file) || !text(file).includes('conformance')) continue
      const deps = readDependencies(file, text(file))
      for (const imp of deps.imports) {
        const target = resolve(file, imp.specifier).file
        if (!target || !modules.has(target)) continue
        ran(target, file)
        for (const n of deps.types.named) {
          if (n.specifier === imp.specifier) ran(`${target}#${n.imported}`, file)
        }
      }
    }
  }
  return markers.map(m => {
    if (TEST_FILE.test(m.file)) return { ...m, runBy: [m.file] }
    const key = m.name ? `${m.file}#${m.name}` : m.file
    return { ...m, runBy: [...new Set(runners.get(key) ?? [])].sort() }
  })
}

// ---------------------------------------------------------------- the callers

/** A route literal as a path: the query and a trailing appended query string dropped. */
export function routePath(literal) {
  return literal.replace(/\?.*$/, '').replace(/([^/])\$\{\}$/, '$1')
}

/** The route literals (`/api/…`, `/auth/…`) one file holds, template holes written `${}`. */
export function routeLiterals(file, text) {
  if (!/['"`]\/(?:api|auth)/.test(text)) return []
  const { program } = parseSync(file, text)
  const found = new Set()
  walk(program, n => {
    let value = null
    if (n.type === 'Literal' && typeof n.value === 'string') value = n.value
    else if (n.type === 'TemplateLiteral') value = n.quasis.map(q => q.value.cooked).join(HOLE)
    if (value !== null && ROUTE_LITERAL.test(value)) found.add(routePath(value))
  })
  return [...found].sort()
}

const underPrefix = (p, prefix) =>
  p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(`${prefix}${HOLE}`)

/** The route contract that owns a path: the longest declared prefix holding it, or null. */
export function routeOwner(contracts, p) {
  let best = null
  for (const c of contracts) {
    for (const prefix of c.routes) {
      if (underPrefix(p, prefix) && (!best || prefix.length > best.prefix.length)) {
        best = { id: c.id, prefix }
      }
    }
  }
  return best?.id ?? null
}

/** Where the conformance suites live: a suite tests a contract, it does not call it. */
export const SUITES = Object.freeze([{ package: 'kit-testkit', prefix: './conformance' }])

const isImplementer = (c, pkg, file, roots) =>
  [...SUITES, ...c.implementedBy].some(
    impl =>
      impl.package === pkg &&
      (!impl.prefix || (subpathOf(pkg, file, roots) ?? '').startsWith(impl.prefix))
  )

/**
 * Each contract's callers, derived: `Map<id, { file, package }[]>`, plus `routes` (every route
 * literal of a sealed client, with its owner or null) and `problems` (an `offers` module that names
 * no file of its package). `analysis` is `analyse()`'s `{ files, edges }`; `read` gives a file's
 * text; `resolve` (the boundary lint's resolver) ties an import's specifier to the module.
 */
export function deriveCallers(
  contracts,
  { files, edges },
  {
    read,
    resolve = null,
    roots = PACKAGE_ROOTS,
    routeCallerPackages = ROUTE_CALLER_PACKAGES,
    contractOnlyPackages = CONTRACT_ONLY_CALLER_PACKAGES,
  } = {}
) {
  const groupOf = new Map(files.map(f => [f.file, f]))
  const isKitFile = file => groupOf.get(file)?.kind === 'package'
  const bySubpath = new Map()
  for (const f of files) {
    if (f.kind !== 'package') continue
    const sub = subpathOf(f.group, f.file, roots)
    if (sub) bySubpath.set(`${f.group}\0${sub}`, f.file)
  }
  const importers = new Map()
  for (const e of edges) {
    if (!importers.has(e.to)) importers.set(e.to, new Set())
    importers.get(e.to).add(e.from)
  }
  const deps = new Map()
  const depsOf = file => {
    if (!deps.has(file)) deps.set(file, readDependencies(file, read(file)))
    return deps.get(file)
  }
  const callers = new Map(contracts.map(c => [c.id, new Map()]))
  // Per contract, the names each importer takes from its modules (`*`: the whole module): a
  // caller's and a suite's apart, so a route contract can say which routes no suite holds.
  const callerNames = new Map(contracts.map(c => [c.id, new Map()]))
  const suiteNames = new Map(contracts.map(c => [c.id, new Map()]))
  const problems = []
  const add = (c, file, names = []) => {
    const pkg = groupOf.get(file).group
    const suite = SUITES.some(
      s => s.package === pkg && (subpathOf(pkg, file, roots) ?? '').startsWith(s.prefix ?? '')
    )
    const into = suite ? suiteNames : isImplementer(c, pkg, file, roots) ? null : callerNames
    if (into) {
      const held = into.get(c.id)
      held.set(file, new Set([...(held.get(file) ?? []), ...names]))
    }
    if (!isImplementer(c, pkg, file, roots)) callers.get(c.id).set(file, pkg)
  }

  for (const c of contracts) {
    for (const offer of c.offers) {
      const anchor = bySubpath.get(`${offer.package ?? c.package}\0${offer.module}`)
      if (!anchor) {
        problems.push(
          `contract ${c.id}: ${offer.package ?? c.package} has no module ${offer.module}`
        )
        continue
      }
      for (const from of importers.get(anchor) ?? []) {
        if (!isKitFile(from) || from === anchor) continue
        const { imports, types } = depsOf(from)
        // Without a resolver (a fixture), every specifier of an importer of the anchor may be it.
        const toAnchor = spec => (resolve ? resolve(from, spec).file === anchor : true)
        const specs = new Set(imports.map(i => i.specifier).filter(toAnchor))
        const named = [...types.named, ...types.reexports].filter(n => specs.has(n.specifier))
        const offered = named.filter(n => !offer.names || offer.names.includes(n.imported))
        // A namespace import or `export *` of the module reaches every name.
        const whole =
          types.stars.some(s => specs.has(s)) ||
          [...specs].some(s => !named.some(n => n.specifier === s))
        if (offered.length > 0 || whole) {
          add(c, from, [...offered.map(n => n.imported), ...(whole ? ['*'] : [])])
        }
      }
    }
  }

  const routeContracts = contracts.filter(c => c.routes.length > 0)
  const routes = []
  for (const f of files) {
    if (f.kind !== 'package' || !routeCallerPackages.includes(f.group)) continue
    if (!SOURCE_FILE.test(f.file)) continue
    for (const p of routeLiterals(f.file, read(f.file))) {
      const owner = routeOwner(routeContracts, p)
      const viaContract = contractOnlyPackages.includes(f.group)
      routes.push({
        file: f.file,
        package: f.group,
        path: p,
        owner,
        ...(viaContract && { viaContract }),
      })
      if (owner)
        add(
          contracts.find(c => c.id === owner),
          f.file
        )
    }
  }

  const named = held =>
    new Map(
      [...held].map(([id, byFile]) => [
        id,
        [...byFile].map(([file, n]) => ({ file, names: [...n].sort() })),
      ])
    )
  const result = new Map()
  for (const [id, found] of callers) {
    result.set(
      id,
      [...found]
        .map(([file, pkg]) => ({ file, package: pkg }))
        .sort((a, b) => a.file.localeCompare(b.file))
    )
  }
  return {
    callers: result,
    routes,
    problems,
    callerNames: named(callerNames),
    suiteNames: named(suiteNames),
  }
}

// ---------------------------------------------------------------- the check

/** The baseline's lines: contract ids, comments and blanks dropped. */
export function parseConformanceBaseline(text) {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
}

export function formatConformanceBaseline(ids) {
  return `${[...CONFORMANCE_BASELINE_HEADER, ...[...ids].sort()].join('\n')}\n`
}

/**
 * How far a route contract's suites reach (`route:<area>`): every route contract a sealed caller
 * imports from the area's module must be imported by a suite marked with the id (`uncovered`
 * lists the ones that are not, each a failure once the area has a suite), and no sealed caller may
 * still call the area by a path literal (`literals`: a caller the suites cannot see). The contract
 * is covered only when both hold, so an area a suite covers for one client never reads covered
 * while another client's calls in it are untested. Any other contract is complete with a suite.
 */
export function routeCoverage(
  c,
  { suites, routes = [], callerNames = new Map(), suiteNames = new Map() }
) {
  if (!c.id.startsWith('route:')) return { complete: true, uncovered: [], literals: 0 }
  const suiteFiles = new Set(suites.map(s => s.file))
  const taken = new Set(
    (suiteNames.get(c.id) ?? []).filter(s => suiteFiles.has(s.file)).flatMap(s => s.names)
  )
  const uncovered =
    suites.length === 0 || taken.has('*')
      ? []
      : (callerNames.get(c.id) ?? []).flatMap(({ file, names }) =>
          names.filter(n => !taken.has(n)).map(name => ({ file, name }))
        )
  const literals = routes.filter(r => r.owner === c.id).length
  return { complete: uncovered.length === 0 && literals === 0, uncovered, literals }
}

/**
 * The rule. `baseline` is the working tree's lines; `committed` the same file at each ref it is
 * held to (`[{ ref, lines }]`; a ref without the file is not listed). Returns `rows` (one per
 * contract: id, package, status found, callers by package, suites), `failing` (ids with callers
 * and no suite: what the baseline may hold), and `problems` (each a line saying what to do).
 */
export function checkConformance({
  contracts,
  markers,
  callers,
  routes = [],
  callerNames = new Map(),
  suiteNames = new Map(),
  baseline,
  committed = [],
}) {
  const problems = []
  const ids = new Set(contracts.map(c => c.id))
  for (const m of markers) {
    const at = `${m.file}:${m.line}`
    if (m.id?.startsWith(PROBE_PREFIX)) continue
    if (m.id === null) problems.push(`${at}: conformance(): ${m.problem}`)
    else if (!ids.has(m.id)) {
      problems.push(
        `${at}: conformance('${m.id}') names no declared contract — declare it in scripts/lib/kit-conformance-contracts.mjs`
      )
    } else if (m.runBy.length === 0) {
      problems.push(
        `${at}: conformance('${m.id}') is never run — no test file imports ${m.name ? `${m.name} from ` : ''}${m.file}`
      )
    }
  }
  const rows = []
  const failing = []
  for (const c of contracts) {
    const suites = markers.filter(m => m.id === c.id && m.runBy.length > 0)
    const found = callers.get(c.id) ?? []
    const packages = [...new Set(found.map(f => f.package))].sort()
    const coverage = routeCoverage(c, { suites, routes, callerNames, suiteNames })
    for (const u of coverage.uncovered) {
      problems.push(
        `contract ${c.id}: ${u.file} calls ${u.name}, which no suite of ${c.id} takes — add its rule to the suite`
      )
    }
    const status = suites.length > 0 && coverage.complete ? COVERED : MISSING
    if (c.status !== status) {
      problems.push(
        `contract ${c.id}: declared '${c.status}', the scan finds '${status}' — correct its status`
      )
    }
    if (packages.join(',') !== c.callers.join(',')) {
      problems.push(
        `contract ${c.id}: declared callers [${c.callers.join(', ')}], imports show [${packages.join(', ')}] — correct its callers`
      )
    }
    const byPackage = Object.fromEntries(
      packages.map(p => [p, found.filter(f => f.package === p).length])
    )
    rows.push({
      id: c.id,
      package: c.package,
      status,
      callers: byPackage,
      suites: suites.map(s => `${s.file}:${s.line}`),
      ...(suites.length > 0 && !coverage.complete && { partial: coverage.literals }),
    })
    if (found.length > 0 && status !== COVERED) failing.push(c.id)
  }
  const held = new Set(baseline)
  for (const id of failing) {
    if (held.has(id)) continue
    if (rows.find(r => r.id === id).suites.length > 0) {
      problems.push(
        `contract ${id} has a suite that does not reach every sealed caller yet: cover them, or keep it on the baseline`
      )
    } else {
      problems.push(
        `contract ${id} has sealed callers and no conformance suite: write one (conformance('${id}', …)), or remove its callers`
      )
    }
  }
  const failingSet = new Set(failing)
  for (const id of baseline) {
    if (failingSet.has(id)) continue
    const why = !ids.has(id)
      ? 'is no longer declared'
      : rows.find(r => r.id === id).status === COVERED
        ? 'has a conformance suite now'
        : 'has no sealed callers now'
    problems.push(`baseline line ${id} ${why}: run \`pnpm kit:boundaries --update\``)
  }
  for (const { ref, lines } of committed) {
    const before = new Set(lines)
    for (const id of baseline) {
      if (!before.has(id)) {
        problems.push(
          `baseline line ${id} is not in ${CONFORMANCE_BASELINE_FILE} at ${ref}: the baseline only shrinks`
        )
      }
    }
  }
  for (const r of routes) {
    if (r.viaContract) {
      problems.push(
        `${r.file}: calls ${r.path} by its path; ${r.package} calls a route only through its contract (packages/shared/src/routes)`
      )
    } else if (!r.owner) {
      problems.push(
        `${r.file}: calls ${r.path}, which no route contract declares — add it to a route contract's routes`
      )
    }
  }
  return { rows, failing, problems }
}

/**
 * What `--update` writes: the failing contracts the baseline already holds, in the working tree
 * and at every committed ref it is held to. Nothing new is ever added.
 */
export function updatedBaseline(failing, baseline, committed = []) {
  return failing.filter(id => baseline.includes(id) && committed.every(c => c.lines.includes(id)))
}

// ---------------------------------------------------------------- the checkout

/** The baseline at each ref it is held to: HEAD, and the merge base with `origin/main`. */
export function committedBaselines(repoRoot) {
  const git = args => {
    try {
      return execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch {
      return null
    }
  }
  const refs = ['HEAD']
  const base = git(['merge-base', 'HEAD', 'origin/main'])?.trim()
  if (base) refs.push(base)
  const out = []
  for (const ref of refs) {
    const text = git(['show', `${ref}:${CONFORMANCE_BASELINE_FILE}`])
    if (text !== null)
      out.push({
        ref: ref === 'HEAD' ? 'HEAD' : `the merge base ${ref.slice(0, 8)}`,
        lines: parseConformanceBaseline(text),
      })
  }
  return out
}

/**
 * The rule over a checkout: `analysis` is `analyse(repoRoot)`'s. Returns `checkConformance`'s
 * result plus `markers`, `callers` and `routes`.
 */
export function runConformance(
  repoRoot,
  analysis,
  { committed = committedBaselines(repoRoot) } = {}
) {
  const read = file => fs.readFileSync(path.join(repoRoot, file), 'utf8')
  const resolve = createResolver(repoRoot)
  const declared = declaredContracts()
  const files = MARKER_ROOTS.flatMap(r => sourceFilesUnder(repoRoot, r))
  const markers = scanMarkers({ files, read, resolve })
  const derived = deriveCallers(declared.contracts, analysis, { read, resolve })
  const baselinePath = path.join(repoRoot, CONFORMANCE_BASELINE_FILE)
  const baseline = fs.existsSync(baselinePath)
    ? parseConformanceBaseline(fs.readFileSync(baselinePath, 'utf8'))
    : []
  const result = checkConformance({
    contracts: declared.contracts,
    markers,
    callers: derived.callers,
    routes: derived.routes,
    callerNames: derived.callerNames,
    suiteNames: derived.suiteNames,
    baseline,
    committed,
  })
  return {
    ...result,
    problems: [...declared.problems, ...derived.problems, ...result.problems],
    baseline,
    committed,
    markers,
    callers: derived.callers,
    routes: derived.routes,
    callerNames: derived.callerNames,
    suiteNames: derived.suiteNames,
  }
}
