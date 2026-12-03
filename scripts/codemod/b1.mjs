#!/usr/bin/env node
/**
 * Phase B1's codemod (docs/plans/hybrid-kit-1-0-phase-b1.md): moves the kit's files into
 * `packages/kit-*` by the package map, rewrites every module specifier that names a moved file,
 * and writes each package's `package.json`, `tsconfig.json` and the re-export stubs at the old
 * paths a published plugin imports.
 *
 *   node scripts/codemod/b1.mjs                      the move plan: files and lines per package
 *   node scripts/codemod/b1.mjs --graph              + the package graph after the move; exit 1 on a cycle
 *   node scripts/codemod/b1.mjs --imports            + every rewrite the full move makes, by kind
 *   node scripts/codemod/b1.mjs --strings            + text that names a moved file by path
 *   node scripts/codemod/b1.mjs --json               the whole plan as JSON
 *   node scripts/codemod/b1.mjs --layout [--graph…]  the same, placing the nine B1 packages by
 *                                                    `./layout.mjs` (the reviewed tree) instead of
 *                                                    `PACKAGE_ROOTS`
 *   node scripts/codemod/b1.mjs --apply --root <dir> --packages kit-contracts,kit-cli
 *     [--private-relative]   a test importing a module its package does not export: by relative path
 *
 * `--apply` refuses this script's own checkout: it runs on a scratch clone of the base branch,
 * is deterministic, and is re-run from a clean clone rather than resumed. Moving a subset is
 * allowed only when every package the subset imports is in it or already moved.
 *
 * Kit repository only (`kitOnly`).
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import {
  checkoutScope,
  classifyFile,
  compileMap,
  createResolver,
  scopeFiles,
} from '../lib/kit-boundaries.mjs'
import {
  EXTRA_EXPORTS,
  entryTier,
  KIT_PACKAGES,
  PACKAGE_ROOTS,
  subpathOf,
} from '../lib/kit-packages.mjs'
import { UI_SHARED_LIBRARIES } from '../lib/source-roots.mjs'
import { appDomainIds } from '../lib/units.mjs'
import {
  applyReplacements,
  COMPANIONS,
  companionOf,
  destinationClashes,
  destinationOf,
  exportsMap,
  externalName,
  findCycles,
  packageGraph,
  packageJson,
  programName,
  relativeSpecifier,
  requote,
  rewriteImport,
  stubSource,
  tsconfigFor,
  withoutPrograms,
} from './b1-lib.mjs'
import { layoutRoots } from './layout.mjs'

const SELF_ROOT = path.resolve(import.meta.dirname, '../..')
const CODE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/
const ORDER = KIT_PACKAGES.map(p => p.id)

/** Importers outside the map's scope whose specifiers the move must still rewrite. */
const EXTRA_ROOTS = [
  'apps/web/tests/',
  'apps/cli/tests/',
  'apps/evals/',
  'apps/web/vite.config.ts',
  'apps/web/vitest.config.ts',
  'apps/web/drizzle.config.ts',
  'apps/cli/vitest.config.ts',
  'apps/cli/build.mjs',
]

/** Call expressions whose first string argument is a module path. */
const PATH_CALLS = new Set([
  'vi.mock',
  'vi.doMock',
  'vi.unmock',
  'vi.doUnmock',
  'vi.importActual',
  'vi.importMock',
  'require',
  'require.resolve',
])

/** Declared plugin entries a published plugin imports by their old path (docs/plugin-api.md). */
const PLUGIN_STUB_FILES = new Set([
  'apps/web/src/plugins/types.ts',
  'apps/web/src/plugins/api/ui-wiring.ts',
  'apps/web/src/db/schema/kit.ts',
  'apps/cli/src/plugins/api.ts',
  'apps/cli/src/plugins/types.ts',
])

// ---------------------------------------------------------------- reading the checkout

function walkFiles(root, rel) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return []
  if (fs.statSync(abs).isFile()) return [rel]
  const out = []
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue
    const child = `${rel.replace(/\/$/, '')}/${e.name}`
    if (e.isDirectory()) out.push(...walkFiles(root, child))
    else out.push(child)
  }
  return out
}

const lineCount = text =>
  text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

const calleeName = c =>
  c.type === 'Identifier'
    ? c.name
    : c.type === 'MemberExpression' && !c.computed
      ? `${calleeName(c.object)}.${c.property.name}`
      : null

/** Every module-path string literal in a source: `{ value, start, end, how }`, spans with quotes. */
export function specifierLiterals(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const out = []
  const lit = (node, how) => {
    if (node?.type === 'Literal' && typeof node.value === 'string') {
      out.push({ value: node.value, start: node.start, end: node.end, how })
    } else if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
      out.push({ value: node.quasis[0].value.cooked, start: node.start, end: node.end, how })
    }
  }
  const visit = node => {
    if (!node || typeof node.type !== 'string') return
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
        lit(node.source, 'static')
        break
      case 'ImportExpression':
        lit(node.source, 'dynamic')
        break
      case 'TSImportType':
        lit(node.source ?? node.argument?.literal ?? node.argument, 'import-type')
        break
      case 'TSExternalModuleReference':
        lit(node.expression, 'import-equals')
        break
      case 'TSModuleDeclaration':
        lit(node.id, 'declare-module')
        break
      case 'CallExpression': {
        const name = calleeName(node.callee)
        if (name && PATH_CALLS.has(name)) lit(node.arguments[0], name)
        break
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue
      const v = node[key]
      if (Array.isArray(v)) for (const c of v) visit(c)
      else if (v && typeof v === 'object') visit(v)
    }
  }
  visit(program)
  return out
}

/**
 * The whole plan over one checkout. `only` limits the move to those packages. `layout` places the
 * nine B1 packages by `./layout.mjs` (new folders, `internal/` by tier, renames) rather than by
 * `PACKAGE_ROOTS`, through the map's one seam (`movedPathOf`), so each moved module is also named
 * by its new subpath. `placementOnly` stops after placing the files (no specifier is parsed).
 */
export function planMove(
  root,
  { only = ORDER, privateRelative = false, layout = false, placementOnly = false } = {}
) {
  // The checkout's own state: a package already moved there is its folder, and its old paths
  // hold only stubs (shell), so a re-run over a partly moved tree moves nothing twice.
  const map = compileMap({ repoRoot: root })
  const roots = layout ? layoutRoots() : PACKAGE_ROOTS
  const domains = appDomainIds(root)
  const scope = scopeFiles(root, checkoutScope(root))
  const where = new Map()
  const problems = []
  const readFile = f => fs.readFileSync(path.join(root, f), 'utf8')
  for (const file of scope) {
    const w = classifyFile(file, { map, domains, read: readFile })
    if (w.error) problems.push({ file, error: w.error })
    where.set(file, w)
  }
  const pkgOf = file => {
    const w = where.get(file)
    return w?.kind === 'package' ? w.group : null
  }

  // Where each package file goes.
  const moves = []
  const texts = new Map()
  const read = f => {
    if (!texts.has(f)) texts.set(f, fs.readFileSync(path.join(root, f), 'utf8'))
    return texts.get(f)
  }
  for (const file of scope) {
    const pkg = pkgOf(file)
    if (!pkg || file.startsWith('packages/kit-')) continue
    const dest = destinationOf(pkg, file, roots)
    if (!dest)
      problems.push({ file, error: `no ${layout ? 'layout rule' : 'root'} of ${pkg} places it` })
    else moves.push({ file, dest, pkg, lines: lineCount(read(file)) })
  }
  // Files outside the scope that move with a package, beside its `src/` (`COMPANIONS`).
  const companions = []
  for (const [, from] of COMPANIONS) {
    for (const file of walkFiles(root, from)) {
      const c = companionOf(file)
      where.set(file, { kind: 'package', group: c.pkg })
      moves.push({ file, dest: c.dest, pkg: c.pkg, lines: lineCount(read(file)) })
      companions.push(file)
    }
  }
  for (const [dest, list] of destinationClashes(moves)) {
    problems.push({ file: list.join(', '), error: `both move to ${dest}` })
  }
  const moving = new Map(moves.filter(m => only.includes(m.pkg)).map(m => [m.file, m]))
  const sub = (pkg, file) => subpathOf(pkg, file, roots)
  if (placementOnly) return { moves, moving, problems, subpath: sub }

  // Every importer: the map's scope plus the tests, configs and type tests around it.
  const importers = new Set([...scope, ...companions].filter(f => CODE.test(f)))
  for (const r of EXTRA_ROOTS)
    for (const f of walkFiles(root, r)) if (CODE.test(f)) importers.add(f)
  const resolve = createResolver(root)
  const tierOf = (pkg, file) => entryTier(pkg, file)
  const rewrites = []
  const pkgEdges = []
  const external = new Map()
  const fileEdges = []
  for (const file of [...importers].sort()) {
    let lits
    try {
      lits = specifierLiterals(file, read(file))
    } catch (e) {
      problems.push({ file, error: `parse: ${e.message.split('\n')[0]}` })
      continue
    }
    const fromPkg = pkgOf(file)
    for (const l of lits) {
      const r = resolve(file, l.value)
      if (r.external && fromPkg) {
        const name = externalName(r.external)
        if (name) {
          if (!external.has(fromPkg)) external.set(fromPkg, new Map())
          const m = external.get(fromPkg)
          m.set(name, (m.get(name) ?? 0) + 1)
        }
      }
      if (!r.file || r.file === file) continue
      const toPkg = pkgOf(r.file)
      fileEdges.push({ from: file, to: r.file, how: l.how })
      if (fromPkg && toPkg && fromPkg !== toPkg && l.how !== 'vi.mock') {
        pkgEdges.push({ from: fromPkg, to: toPkg, file, target: r.file, specifier: l.value })
      }
      const importer = { file, dest: moving.get(file)?.dest ?? file, pkg: fromPkg }
      const target = { file: r.file, dest: moving.get(r.file)?.dest ?? r.file, pkg: toPkg }
      if (importer.dest === file && target.dest === r.file) continue
      const out = rewriteImport({
        importer,
        target,
        specifier: l.value,
        tierOf,
        subpathOf: sub,
      })
      if (out.kind === 'unchanged') continue
      // A test outside every package reaching a module its package does not export: until the
      // test moves with its package, it imports the file by a relative path.
      if (
        out.kind === 'private' &&
        privateRelative &&
        !importer.pkg &&
        target.dest !== target.file
      ) {
        out.specifier = relativeSpecifier(importer.dest, target.dest, l.value)
        out.kind = 'private-relative'
      }
      rewrites.push({ file, ...l, to: out.specifier, kind: out.kind, target: r.file, toPkg })
    }
  }
  return { moves, moving, rewrites, pkgEdges, fileEdges, external, problems, read, subpath: sub }
}

// ---------------------------------------------------------------- reports

function printPlan(plan) {
  const byPkg = new Map(ORDER.map(id => [id, { files: 0, lines: 0, tests: 0 }]))
  for (const m of plan.moves) {
    const s = byPkg.get(m.pkg)
    s.files++
    s.lines += m.lines
    if (m.file.startsWith('apps/web/tests/')) s.tests++
  }
  console.log('The move, by package (lowest first):\n')
  console.log(`  ${'package'.padEnd(26)}${'files'.padStart(7)}${'lines'.padStart(9)}  from tests/`)
  let tf = 0
  let tl = 0
  for (const [id, s] of byPkg) {
    tf += s.files
    tl += s.lines
    console.log(
      `  ${id.padEnd(26)}${String(s.files).padStart(7)}${String(s.lines).padStart(9)}  ${s.tests}`
    )
  }
  console.log(`  ${'total'.padEnd(26)}${String(tf).padStart(7)}${String(tl).padStart(9)}`)
  if (plan.problems.length > 0) {
    console.log(`\n${plan.problems.length} problem(s) stop the move:`)
    for (const p of plan.problems.slice(0, 40)) console.log(`  ${p.file}: ${p.error}`)
  }
}

function printGraph(plan) {
  const counts = new Map()
  for (const e of plan.pkgEdges) {
    const k = `${e.from} → ${e.to}`
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const graph = packageGraph(plan.pkgEdges)
  console.log('\nPackage dependencies after the move (imports, type-only included):\n')
  for (const id of ORDER) {
    const deps = [...(graph.get(id) ?? [])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    console.log(
      `  ${id.padEnd(26)}→ ${deps.map(d => `${d} (${counts.get(`${id} → ${d}`)})`).join(', ') || '(none)'}`
    )
  }
  const upward = plan.pkgEdges.filter(e => ORDER.indexOf(e.to) > ORDER.indexOf(e.from))
  if (upward.length > 0) {
    console.log(`\n${upward.length} upward import(s), each a cycle risk:`)
    for (const e of upward) console.log(`  ${e.file} → ${e.target} (${e.specifier})`)
  }
  const cycles = findCycles(graph)
  if (cycles.length > 0) {
    console.log(`\n${cycles.length} cycle(s):`)
    for (const c of cycles) console.log(`  ${c.join(' ↔ ')}`)
  } else console.log('\nNo cycle: the package graph is acyclic.')
  return cycles
}

function printImports(plan) {
  const kinds = new Map()
  for (const r of plan.rewrites) {
    const k = `${r.kind}${r.how === 'static' ? '' : ` (${r.how})`}`
    kinds.set(k, (kinds.get(k) ?? 0) + 1)
  }
  const files = new Set(plan.rewrites.map(r => r.file))
  console.log(`\nRewrites: ${plan.rewrites.length} specifiers in ${files.size} files`)
  for (const [k, n] of [...kinds].sort()) console.log(`  ${k.padEnd(34)}${n}`)
  const bad = plan.rewrites.filter(r => r.kind === 'private' || r.kind === 'escape')
  const byTarget = new Map()
  for (const r of bad) {
    const k = `${r.kind} ${r.target}`
    const list = byTarget.get(k) ?? []
    list.push(r.file)
    byTarget.set(k, list)
  }
  if (bad.length > 0) {
    const tests = bad.filter(r => r.file.includes('/tests/')).length
    console.log(
      `\n${bad.length} import(s) the move cannot make resolve by name (${tests} from tests), ${byTarget.size} targets:`
    )
    for (const [k, list] of [...byTarget].sort().slice(0, 400)) {
      console.log(`  ${k}  ← ${list.length} (${list.slice(0, 2).join(', ')})`)
    }
  }
}

/** Text outside the code that names a moved file by its repo path or its `apps/web`-relative path. */
function stringRefs(root, plan) {
  const old = [...plan.moving.keys()]
  const needles = new Map()
  for (const f of old) {
    needles.set(f, f)
    if (f.startsWith('apps/web/')) needles.set(f.slice('apps/web/'.length), f)
  }
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(f => f && !/\.(png|jpg|svg|ico|woff2?|lock|jsonl)$/.test(f) && f !== 'pnpm-lock.yaml')
  const byArea = new Map()
  let total = 0
  const re = new RegExp(
    [...needles.keys()]
      .sort((a, b) => b.length - a.length)
      .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|'),
    'g'
  )
  for (const f of files) {
    const abs = path.join(root, f)
    if (!fs.existsSync(abs) || fs.statSync(abs).size > 2_000_000) continue
    const text = fs.readFileSync(abs, 'utf8')
    const hits = text.match(re)?.length ?? 0
    if (hits === 0) continue
    const area =
      f.startsWith('docs/upgrades/') || f === 'CHANGELOG.md'
        ? 'history (never rewritten)'
        : f.startsWith('docs/plans/')
          ? 'plans (kit-only, history)'
          : f.endsWith('.md')
            ? 'guidance and docs (.md)'
            : f.startsWith('.github/')
              ? 'CI'
              : f.endsWith('.json')
                ? 'manifests (.json)'
                : CODE.test(f)
                  ? 'code (tests, scripts, guards)'
                  : 'other'
    const a = byArea.get(area) ?? { files: 0, hits: 0 }
    a.files++
    a.hits += hits
    byArea.set(area, a)
    total += hits
  }
  console.log(`\nText naming a moved file by path: ${total} mentions`)
  for (const [a, s] of [...byArea].sort()) {
    console.log(`  ${a.padEnd(34)}${String(s.hits).padStart(6)} in ${s.files} files`)
  }
}

// ---------------------------------------------------------------- applying the move

const json = o => `${JSON.stringify(o, null, 2)}\n`

function workspaceVersions(root) {
  const out = {}
  for (const f of [
    'package.json',
    'packages/shared/package.json',
    'apps/cli/package.json',
    'apps/evals/package.json',
    'apps/web/package.json',
  ]) {
    const p = path.join(root, f)
    if (!fs.existsSync(p)) continue
    const m = JSON.parse(fs.readFileSync(p, 'utf8'))
    for (const k of ['devDependencies', 'dependencies']) Object.assign(out, m[k] ?? {})
  }
  return out
}

/** Peers per package: the UI's shared libraries, and drizzle-orm (one copy, plan §11). */
const PEERS = [...UI_SHARED_LIBRARIES, 'drizzle-orm', 'hono']

const NODE_TYPED = new Set(['kit-cli', 'kit-tools', 'kit-testkit', 'kit-evals'])

function apply(root, plan, only) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  const versions = workspaceVersions(root)
  // 1. Rewrite every importer's specifiers, in place (before any file moves).
  const byFile = new Map()
  for (const r of plan.rewrites) {
    if (r.kind === 'private' || r.kind === 'escape') continue
    const list = byFile.get(r.file) ?? []
    list.push({
      start: r.start,
      end: r.end,
      text: requote(plan.read(r.file).slice(r.start, r.end), r.to),
    })
    byFile.set(r.file, list)
  }
  for (const [file, reps] of byFile) {
    fs.writeFileSync(path.join(root, file), applyReplacements(plan.read(file), reps))
  }
  // 2. Move the files (git mv keeps history readable in the diff).
  for (const m of plan.moving.values()) {
    fs.mkdirSync(path.join(root, path.dirname(m.dest)), { recursive: true })
    execFileSync('git', ['mv', m.file, m.dest], { cwd: root })
  }
  // 3. Each package's package.json and tsconfig.json.
  const deps = new Map()
  for (const e of plan.pkgEdges) {
    if (!deps.has(e.from)) deps.set(e.from, new Set())
    deps.get(e.from).add(e.to)
  }
  for (const id of only) {
    const dir = `packages/${id}`
    const entries = packageEntriesAfter(root, id, plan)
    // The programs that moved in with the package (`COMPANIONS`): its typecheck runs them, and
    // the package they left stops running them.
    const programs = []
    for (const m of plan.moving.values()) {
      const name = m.pkg === id ? programName(m.dest, dir) : null
      if (!name) continue
      programs.push(name)
      const owner = path.join(root, path.dirname(m.file), 'package.json')
      if (!fs.existsSync(owner)) continue
      const left = JSON.parse(fs.readFileSync(owner, 'utf8'))
      if (left.scripts?.typecheck) {
        left.scripts.typecheck = withoutPrograms(left.scripts.typecheck, [path.basename(m.file)])
        fs.writeFileSync(owner, json(left))
      }
    }
    const extra = EXTRA_EXPORTS[id] ?? {}
    const ext = Object.fromEntries(
      [...(plan.external.get(id) ?? new Map()).keys()]
        .filter(n => !n.startsWith('@rocketflare/'))
        .sort()
        .map(n => [n, versions[n] ?? '*'])
    )
    const pj = packageJson({
      id,
      version,
      exports: exportsMap(entries, dir, extra),
      deps: [...(deps.get(id) ?? [])].sort(),
      external: ext,
      peers: PEERS,
      sideEffects: id === 'kit-ui' ? ['**/*.css'] : false,
      node: NODE_TYPED.has(id),
      programs,
    })
    fs.writeFileSync(path.join(root, dir, 'package.json'), json(pj))
    const types =
      id === 'kit-platform-cloudflare'
        ? ['./worker-runtime.d.ts']
        : NODE_TYPED.has(id)
          ? ['node']
          : []
    const jsx = id === 'kit-ui' || id === 'kit-sdk' || id === 'kit-testkit'
    fs.writeFileSync(path.join(root, dir, 'tsconfig.json'), json(tsconfigFor({ types, jsx })))
  }
  // 4. Stubs at the old paths a published plugin imports.
  const stubs = []
  for (const m of plan.moving.values()) {
    const contractsModule = m.pkg === 'kit-contracts'
    if (!contractsModule && !PLUGIN_STUB_FILES.has(m.file)) continue
    // Public modules only: a kit-internal one was never a plugin's to import.
    if (entryTier(m.pkg, m.file) !== 'public') continue
    const spec = `@rocketflare/${m.pkg}/${plan.subpath(m.pkg, m.file).slice(2)}`
    const text = plan.read(m.file)
    fs.writeFileSync(
      path.join(root, m.file),
      stubSource(spec, {
        hasDefault: /export default /.test(text),
        reason:
          'Kept for published plugins built against 0.52; removed once each has its package major.',
      })
    )
    stubs.push(m.file)
  }
  // 5. Workspace links from each consumer to the packages it now imports.
  const consumers = {
    'apps/web/': 'apps/web/package.json',
    'apps/cli/': 'apps/cli/package.json',
    'apps/evals/': 'apps/evals/package.json',
    'packages/shared/': 'packages/shared/package.json',
  }
  const need = new Map()
  for (const r of plan.rewrites) {
    if (r.kind !== 'package') continue
    const owner = Object.keys(consumers).find(p => r.file.startsWith(p))
    if (!owner || plan.moving.has(r.file)) continue
    if (!need.has(owner)) need.set(owner, new Set())
    need.get(owner).add(r.toPkg)
  }
  // The stubs import their package too.
  if (stubs.some(s => s.startsWith('packages/shared/'))) {
    if (!need.has('packages/shared/')) need.set('packages/shared/', new Set())
    need.get('packages/shared/').add('kit-contracts')
  }
  for (const [owner, pkgs] of need) {
    const f = path.join(root, consumers[owner])
    const m = JSON.parse(fs.readFileSync(f, 'utf8'))
    m.dependencies ??= {}
    for (const p of pkgs) m.dependencies[`@rocketflare/${p}`] = 'workspace:*'
    m.dependencies = Object.fromEntries(
      Object.entries(m.dependencies).sort(([a], [b]) => a.localeCompare(b))
    )
    fs.writeFileSync(f, json(m))
  }
  return { stubs, rewritten: byFile.size }
}

/** A package's entries with each file's path after the move. */
function packageEntriesAfter(_root, id, plan) {
  const out = []
  for (const m of plan.moving.values()) {
    if (m.pkg !== id) continue
    const tier = entryTier(id, m.file)
    if (tier) out.push({ subpath: plan.subpath(id, m.file), file: m.dest, tier })
  }
  return out
}

// ---------------------------------------------------------------- main

function main(argv) {
  const has = f => argv.includes(f)
  const val = f => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : null)
  const root = path.resolve(val('--root') ?? SELF_ROOT)
  const only = val('--packages')?.split(',') ?? ORDER
  for (const id of only) if (!ORDER.includes(id)) throw new Error(`no package ${id}`)
  const plan = planMove(root, {
    only,
    privateRelative: has('--private-relative'),
    layout: has('--layout'),
  })
  if (has('--json')) {
    console.log(
      JSON.stringify(
        {
          moves: plan.moves,
          rewrites: plan.rewrites,
          problems: plan.problems,
          fileEdges: plan.fileEdges,
        },
        null,
        1
      )
    )
    return 0
  }
  printPlan(plan)
  const cycles = has('--graph') || has('--apply') ? printGraph(plan) : []
  if (has('--imports') || has('--apply')) printImports(plan)
  if (has('--strings')) stringRefs(root, plan)
  if (!has('--apply')) return cycles.length > 0 ? 1 : 0
  if (root === SELF_ROOT) {
    console.error('\n--apply refuses this checkout: run it on a scratch clone with --root <dir>.')
    return 2
  }
  if (cycles.length > 0 || plan.problems.length > 0) {
    console.error('\nRefused: fix the cycles and problems above first.')
    return 1
  }
  const graph = packageGraph(plan.pkgEdges)
  for (const id of only) {
    for (const dep of graph.get(id) ?? []) {
      if (!only.includes(dep) && !fs.existsSync(path.join(root, 'packages', dep))) {
        console.error(`\nRefused: ${id} imports ${dep}, which is neither moved nor in --packages.`)
        return 1
      }
    }
  }
  const t0 = Date.now()
  const res = apply(root, plan, only)
  console.log(
    `\nApplied: ${plan.moving.size} files moved, ${res.rewritten} files rewritten, ${res.stubs.length} stubs, ${Date.now() - t0} ms.`
  )
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)))
