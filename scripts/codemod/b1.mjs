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
 *   node scripts/codemod/b1.mjs --apply --root <dir> --packages kit-contracts,kit-cli
 *     [--private-relative]   a test importing a module its package does not export: by relative path
 *     [--stage]              stage the moves and rewrites alone (the move's first, mechanical
 *                            commit); the stubs and manifests it writes stay unstaged for the next
 *
 * Each file goes where the map's one seam, `movedPathOf`, puts it: the nine packages that move
 * first by the layout (`../lib/kit-layout.mjs`: new folders, `internal/` by tier, renames), the
 * rest by their folder roots. So the subpath a moved module is named by is the one the entry lists
 * and the ledger already use.
 *
 * An installed plugin's trees are never rewritten (`plugins/<id>/` in each workspace): a
 * published plugin cannot be, and the vendored `example-feature` stands in for one. They keep
 * their old import paths, which the stubs serve; a plugin import of a moved file that gets no
 * stub stops the move. Stylesheets are rewritten too: `@import` of a moved stylesheet by its
 * package's export (`@rocketflare/kit-ui/styles.css`), and a moved stylesheet's own `@source`
 * globs become one glob over its package's `src/`.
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
import { globToRegExp } from '../../packages/kit-tools/src/gate/gate-changed.mjs'
import { appDomainIds } from '../../packages/kit-tools/src/plugins/internal/units.mjs'
import { UI_SHARED_LIBRARIES } from '../../packages/kit-tools/src/repository/source-roots.mjs'
import {
  checkoutScope,
  classifyFile,
  compileMap,
  createResolver,
  scopeFiles,
} from '../lib/kit-boundaries.mjs'
import { LAYOUT } from '../lib/kit-layout.mjs'
import {
  EXTRA_EXPORTS,
  entryTier,
  exportsDrift,
  KIT_PACKAGES,
  MAINTAINER,
  subpathOf,
} from '../lib/kit-packages.mjs'
import {
  ALONE_REGISTRY_FILE,
  aloneRegistrationsOf,
  aloneRegistrySource,
  applyReplacements,
  COMPANIONS,
  companionOf,
  cssLiterals,
  destinationClashes,
  destinationOf,
  exportsMap,
  externalName,
  findCycles,
  gatheredFolder,
  isCssGlob,
  isPluginTree,
  isRelative,
  leavesStub,
  packageGraph,
  packageJson,
  packageSourceGlob,
  programName,
  relativeSpecifier,
  requote,
  rewriteImport,
  rewriteInclude,
  rewriteStylesheet,
  stubSource,
  tsconfigFor,
  withoutPrograms,
} from './b1-lib.mjs'

const SELF_ROOT = path.resolve(import.meta.dirname, '../..')
const posix = path.posix
const CODE = /\.(?:tsx?|mts|cts|mjs|cjs|jsx?)$/
const ORDER = KIT_PACKAGES.map(p => p.id)

/** Importers outside the map's scope whose specifiers the move must still rewrite. */
const EXTRA_ROOTS = [
  // The kit repository's maintainer tooling (`MAINTAINER`), which stays in `scripts/`.
  'scripts/',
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

/** The calls that build a path from their arguments, in order. */
const PATH_BUILDERS = new Set(['path.resolve', 'path.join', 'resolve', 'join', 'path.posix.join'])

/**
 * The paths a moving file builds from its own place: `path.resolve(<its folder>, '..', …)`,
 * `path.join(…)`, `new URL('…', import.meta.url)`, where the first argument mentions
 * `import.meta` or `__dirname` and the rest are string literals. Each is `{ start, end, value }`,
 * the span of its literals (with quotes) and the repo path they named from `file`. A move keeps
 * them naming the same place by rewriting the literals (`selfPathRewrites`); a path built in two
 * steps (a folder kept in a variable, joined later) is not seen, and is fixed by hand.
 */
export function selfPathLiterals(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const dir = posix.dirname(file)
  const out = []
  const selfish = node => /import\.meta|__dirname/.test(text.slice(node.start, node.end))
  const literals = args =>
    args.length > 0 && args.every(a => a.type === 'Literal' && typeof a.value === 'string')
      ? args
      : null
  const visit = node => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'CallExpression' && PATH_BUILDERS.has(calleeName(node.callee) ?? '')) {
      const [first, ...rest] = node.arguments
      const lits =
        first && selfish(first) && !/['"]/.test(text.slice(first.start, first.end))
          ? literals(rest)
          : null
      if (lits && !lits.some(l => l.value.startsWith('/'))) {
        out.push({
          start: lits[0].start,
          end: lits.at(-1).end,
          value: posix.normalize(posix.join(dir, ...lits.map(l => l.value))),
          quote: text[lits[0].start],
        })
      }
    }
    if (
      node.type === 'NewExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'URL' &&
      node.arguments.length === 2 &&
      node.arguments[0].type === 'Literal' &&
      typeof node.arguments[0].value === 'string' &&
      /^import\.meta\.url$/.test(text.slice(node.arguments[1].start, node.arguments[1].end))
    ) {
      const lit = node.arguments[0]
      out.push({
        start: lit.start,
        end: lit.end,
        value: posix.normalize(posix.join(dir, lit.value)),
        quote: text[lit.start],
        url: true,
      })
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
 * The replacements that keep a file's self-built paths naming the same place: in every moving
 * file, and in every other importer whose path names a moving file or a folder that moved whole
 * (all its files to one folder, `gatheredFolder`). Each span of literals becomes one literal, the
 * path from the file's folder (its new one, when it moves) to where the old one pointed now is.
 * The upgrader and its tests are left alone (`frozenFiles`).
 */
function selfPathRewrites(root, { moving, read, importers, frozen }) {
  const out = []
  const all = [...moving.values()]
  const folders = new Map()
  const placeOf = value => {
    if (moving.has(value)) return moving.get(value).dest
    if (!folders.has(value)) {
      const abs = path.join(root, value)
      const whole =
        fs.existsSync(abs) &&
        fs.statSync(abs).isDirectory() &&
        walkFiles(root, `${value}/`).every(f => moving.has(f))
      folders.set(value, whole ? gatheredFolder(value, all) : null)
    }
    return folders.get(value)
  }
  const files = new Set([...moving.keys(), ...importers])
  for (const file of files) {
    if (!CODE.test(file) || file.endsWith('.d.mts') || frozen.importers.has(file)) continue
    const dest = moving.get(file)?.dest ?? file
    let literals
    try {
      literals = selfPathLiterals(file, read(file))
    } catch {
      continue
    }
    for (const l of literals) {
      const target = placeOf(l.value) ?? (dest === file ? null : l.value)
      if (target === null) continue
      let rel = posix.relative(posix.dirname(dest), target) || '.'
      if (l.url && !rel.startsWith('.')) rel = `./${rel}`
      const was = read(file).slice(l.start, l.end)
      const text = `${l.quote}${rel}${l.quote}`
      if (was !== text) out.push({ file, start: l.start, end: l.end, text })
    }
  }
  return out
}

/**
 * The whole plan over one checkout. `only` limits the move to those packages. Each file is placed
 * through the map's one seam (`movedPathOf`), so each moved module is named by its subpath.
 * `placementOnly` stops after placing the files (no specifier is parsed).
 */
export function planMove(
  root,
  { only = ORDER, privateRelative = false, placementOnly = false } = {}
) {
  // The checkout's own state: a package already moved there is its folder, and its old paths
  // hold only stubs (shell), so a re-run over a partly moved tree moves nothing twice.
  const map = compileMap({ repoRoot: root })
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
    const dest = destinationOf(pkg, file)
    if (!dest) problems.push({ file, error: `no rule of ${pkg} places it` })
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
  const sub = (pkg, file) => subpathOf(pkg, file)
  if (placementOnly) return { moves, moving, problems, subpath: sub }

  // Every importer: the map's scope plus the tests, configs and type tests around it.
  const importers = new Set([...scope, ...companions].filter(f => CODE.test(f)))
  for (const r of EXTRA_ROOTS)
    for (const f of walkFiles(root, r)) if (CODE.test(f)) importers.add(f)
  // The 0.x upgrader keeps running from `scripts/` over byte-identical copies of its libraries
  // (`FROZEN`): it and its own tests are never rewritten, and the copies stay at the old paths.
  const frozen = frozenFiles(root, read)
  const resolve = createResolver(root)
  const tierOf = (pkg, file) => entryTier(pkg, file)
  const rewrites = []
  const pluginImports = []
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
    const keep = frozen.importers.has(file)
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
      // The upgrader and its tests keep naming the copies its libraries leave behind.
      if (keep && importer.dest === file && frozen.libraries.has(r.file)) continue
      // `@testkit/<x>` keeps its name everywhere: the alias is re-pointed at the test kit's
      // `src/` (plugins import it, docs/plans/hybrid-kit-1-0-phase-b2.md Part 7), so a specifier
      // naming the same subpath there still names the file.
      if (aliasHolds(l.value, toPkg, r.file)) continue
      // A plugin's tree keeps its old paths: the stub at the old path serves them.
      if (isPluginTree(file)) {
        pluginImports.push({ file, specifier: l.value, target: r.file })
        if (!leavesStub(toPkg, r.file)) {
          problems.push({ file, error: `imports ${l.value}, which moves and leaves no stub` })
        }
        continue
      }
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
        target.dest !== target.file &&
        reachesPrivately(file)
      ) {
        out.specifier = relativeSpecifier(importer.dest, target.dest, l.value)
        out.kind = 'private-relative'
      }
      // The kit repository's maintainer tooling sits in no workspace package, so no package name
      // resolves from it: it reaches a moved module by a relative path, public ones included.
      if (
        out.kind === 'package' &&
        !importer.pkg &&
        target.dest !== target.file &&
        MAINTAINER_RE.some(re => re.test(file))
      ) {
        out.specifier = relativeSpecifier(importer.dest, target.dest, l.value)
        out.kind = 'relative'
      }
      rewrites.push({ file, ...l, to: out.specifier, kind: out.kind, target: r.file, toPkg })
    }
  }
  const stylesheets = planStylesheets(root, { scope, moving, pkgOf, problems, read })
  const selfPaths = selfPathRewrites(root, { moving, read, importers, frozen })
  return {
    selfPaths,
    frozen,
    moves,
    moving,
    rewrites,
    stylesheets,
    pluginImports,
    pkgEdges,
    fileEdges,
    external,
    problems,
    read,
    subpath: sub,
  }
}

/**
 * The stylesheets the move rewrites, as `[file, newText]`. A path naming a moved stylesheet from
 * outside its package becomes the package's export of it (`EXTRA_EXPORTS`); from inside, the
 * relative path between the new places. A moved stylesheet's `@source` globs scan its package's
 * whole `src/` (one glob per file pattern). Anything else that would stop resolving is a problem.
 */
function planStylesheets(root, { scope, moving, pkgOf, problems, read }) {
  const files = new Set(scope.filter(f => f.endsWith('.css')))
  for (const r of EXTRA_ROOTS)
    for (const f of walkFiles(root, r)) if (f.endsWith('.css')) files.add(f)
  const out = []
  for (const file of [...files].sort()) {
    if (isPluginTree(file)) continue
    const text = read(file)
    if (cssLiterals(text).length === 0) continue
    const self = moving.get(file)
    const dest = self?.dest ?? file
    const next = rewriteStylesheet(text, ({ value }) => {
      if (!isRelative(value)) return null
      if (isCssGlob(value)) {
        if (!self) return null
        const base = posix.join(posix.dirname(file), value.slice(0, value.search(/[*?{[]/)))
        const strangers = [...scope].filter(
          f => f.startsWith(base) && !f.endsWith('.css') && pkgOf(f) !== self.pkg
        )
        if (strangers.length > 0) {
          problems.push({ file, error: `@source ${value} scans files outside ${self.pkg}` })
          return null
        }
        return packageSourceGlob(dest, `packages/${self.pkg}`, value)
      }
      const targetOld = posix.join(posix.dirname(file), value)
      const target = moving.get(targetOld)
      if (target && self?.pkg === target.pkg) return relativeSpecifier(dest, target.dest, value)
      if (target) {
        const own = `./${posix.relative(`packages/${target.pkg}`, target.dest)}`
        const key = Object.entries(EXTRA_EXPORTS[target.pkg] ?? {}).find(([, f]) => f === own)?.[0]
        if (key) return `@rocketflare/${target.pkg}/${key.slice(2)}`
        problems.push({ file, error: `${value} moves and its package does not export it` })
        return null
      }
      if (!self) return null
      if (pkgOf(targetOld) !== self.pkg) {
        problems.push({ file, error: `${value} stays outside ${self.pkg}` })
        return null
      }
      return relativeSpecifier(dest, targetOld, value)
    })
    if (next !== text) out.push([file, next])
  }
  return out
}

// ---------------------------------------------------------------- the test kit's alias

/** The alias plugins and tests import the test kit by, and the package it is re-pointed at. */
const TESTKIT_ALIAS = '@testkit/'

/** True when `specifier` is `@testkit/<sub>` and `file` is the test kit's module at `./<sub>`. */
export const aliasHolds = (specifier, pkg, file) =>
  specifier.startsWith(TESTKIT_ALIAS) &&
  pkg === 'kit-testkit' &&
  subpathOf(pkg, file) === `./${specifier.slice(TESTKIT_ALIAS.length).replace(/\.tsx?$/, '')}`

// ---------------------------------------------------------------- the 0.x upgrader

/** The 0.x upgrader, run by its path from every copy and by an older copy's own upgrader. */
const UPGRADER = 'scripts/upgrade.mjs'

/** The upgrader's own tests, which exercise it over the copies its libraries leave behind. */
const UPGRADER_TESTS = /^apps\/web\/tests\/kit-only\/upgrade-[a-z-]+\.test\.ts$/

/**
 * What stays where it is for the 0.x upgrader: `libraries`, every file its relative imports reach
 * (copied back at its old path, byte-identical, after the move), and `importers`, the upgrader
 * and its tests, whose imports of those libraries are never rewritten. A released upgrader hands
 * a run to the target's `scripts/upgrade.mjs` and copies `scripts/lib/` alone
 * (`tests/kit-only/upgrade-replant.test.ts`), so the upgrader cannot reach a package; cutting it
 * down to the refuser (Phase B2, S2) removes the copies.
 */
export function frozenFiles(root, read = f => fs.readFileSync(path.join(root, f), 'utf8')) {
  const libraries = new Set()
  if (!fs.existsSync(path.join(root, UPGRADER))) return { libraries, importers: new Set() }
  const walk = file => {
    for (const l of specifierLiterals(file, read(file))) {
      if (!isRelative(l.value)) continue
      const target = posix.normalize(posix.join(posix.dirname(file), l.value))
      if (libraries.has(target) || !fs.existsSync(path.join(root, target))) continue
      libraries.add(target)
      walk(target)
      const types = target.replace(/\.mjs$/, '.d.mts')
      if (types !== target && fs.existsSync(path.join(root, types))) libraries.add(types)
    }
  }
  walk(UPGRADER)
  const importers = new Set(
    [UPGRADER, ...walkFiles(root, 'apps/web/tests/kit-only/')].filter(
      f => f === UPGRADER || UPGRADER_TESTS.test(f)
    )
  )
  return { libraries, importers }
}

/**
 * An importer outside every package that may reach a module its package does not export by a
 * relative path (`--private-relative`): a test, until it moves with its package (Phase B2, S3),
 * and the kit repository's maintainer tooling (`MAINTAINER`), which reads the packages it checks
 * as their tests do. An app's own file (a config, a script entry) imports only through entries.
 */
const MAINTAINER_RE = MAINTAINER.map(globToRegExp)
export const reachesPrivately = file =>
  /(^|\/)tests\//.test(file) || MAINTAINER_RE.some(re => re.test(file))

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

/** Files whose text is history: never rewritten (the notes, the changelog, the plans). */
const HISTORY = f =>
  f.startsWith('docs/upgrades/') ||
  f === 'CHANGELOG.md' ||
  f.startsWith('docs/plans/') ||
  // A migration is applied history: a database records it by its text.
  /(^|\/)migrations\//.test(f)

/**
 * The move's own inputs: the layout data and the codemod. Their paths are 0.x paths on purpose
 * (a rule's source, a scope, an example in a comment); rewriting them would leave a rule that
 * places nothing.
 */
const MOVE_INPUTS = f =>
  f === 'scripts/lib/kit-layout.mjs' ||
  f === 'scripts/lib/kit-packages.mjs' ||
  f.startsWith('scripts/codemod/')

/** Files never read as text. */
const BINARY = /\.(png|jpg|jpeg|gif|svg|ico|woff2?|lock|jsonl|tgz|zip|pdf)$/

/**
 * Every tracked text file that names a moving file by its path, with the text it gets: a repo
 * path (`scripts/lib/kit-files.mjs`, also inside `../../scripts/…` from `apps/web`) becomes the
 * new repo path; inside `apps/web/`, a path relative to it (`scripts/migrate.ts`, as its
 * `package.json` and guidance write them) becomes the path from `apps/web` (in a `package.json`)
 * or the new repo path (anywhere else); outside `apps/web/`, such a path at the start of a path
 * (a kit package's comment, a rule) becomes the new repo path too. History is never rewritten, nor the move's own inputs
 * (`MOVE_INPUTS`), nor the 0.x upgrader and its tests (`frozenFiles`), which keep naming its
 * libraries' copies.
 */
export function planStrings(root, plan) {
  const moved = new Map([...plan.moving.values()].map(m => [m.file, m.dest]))
  const quoteRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regexOf = keys =>
    new RegExp(
      `(?<![A-Za-z0-9_-])(${[...keys]
        .sort((a, b) => b.length - a.length)
        .map(quoteRe)
        .join('|')})(?![A-Za-z0-9_])`,
      'g'
    )
  const repo = regexOf(moved.keys())
  const webMoved = new Map(
    [...moved].filter(([f]) => f.startsWith('apps/web/')).map(([f, d]) => [f.slice(9), d])
  )
  // Inside `apps/web/`, a path may be written `./tests/setup.ts` (a vitest config's setup files):
  // that one is relative to the file's own place, so it gets the path from there, not `./` and
  // the repo path.
  const web = new RegExp(`(\\./)?${regexOf(webMoved.keys()).source}`, 'g')
  const listed = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n')
  // Outside `apps/web/` (the kit packages that left it, the guidance), a path written from
  // `apps/web` (`tests/helpers/db.ts`) is read as one only at the start of a path, and only when
  // no file at the repository's root has that path too.
  const tracked = new Set(listed)
  const webOutside = new RegExp(
    `(?<![A-Za-z0-9_./@-])(${[...webMoved.keys()]
      .filter(k => !tracked.has(k))
      .sort((a, b) => b.length - a.length)
      .map(quoteRe)
      .join('|')})(?![A-Za-z0-9_])`,
    'g'
  )
  const files = listed
    .filter(f => f && !BINARY.test(f) && f !== 'pnpm-lock.yaml' && !HISTORY(f) && !MOVE_INPUTS(f))
    // The libraries' copies are written back from their original text after the move.
    .filter(f => !plan.frozen.importers.has(f))
  const out = []
  for (const f of files) {
    const abs = path.join(root, f)
    if (!fs.existsSync(abs) || fs.statSync(abs).size > 2_000_000) continue
    const text = fs.readFileSync(abs, 'utf8')
    let next = text.replace(repo, m => moved.get(m))
    if (f.startsWith('apps/web/')) {
      next = next.replace(web, (m, dot, key, at, whole) => {
        // Already a repo path (`apps/web/scripts/…` was rewritten above).
        if (whole.slice(Math.max(0, at - 9), at) === 'apps/web/') return m
        const dest = webMoved.get(key)
        if (dot) return posix.relative(posix.dirname(f), dest)
        return f === 'apps/web/package.json' ? posix.relative('apps/web', dest) : dest
      })
    } else if (webMoved.size > 0) {
      next = next.replace(webOutside, m => webMoved.get(m))
    }
    if (next !== text) out.push([f, next])
  }
  return out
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

/**
 * The Workers runtime types the platform package compiles against alone (no other package
 * names a Workers type): `wrangler types` without the app's env, at the compatibility date and
 * flags of the app's `wrangler.toml`. Generated, so the lint skips it (`biome.json`).
 */
const RUNTIME_TYPES = 'worker-runtime.d.ts'

function writeRuntimeTypes(root, dir) {
  const out = path.join(root, dir, RUNTIME_TYPES)
  execFileSync(
    path.join(SELF_ROOT, 'apps/web/node_modules/.bin/wrangler'),
    ['types', '--include-env=false', '-c', path.join(root, 'apps/web/wrangler.toml'), out],
    { cwd: path.join(root, 'apps/web'), stdio: 'pipe' }
  )
  const biome = path.join(root, 'biome.json')
  const text = fs.readFileSync(biome, 'utf8')
  const skip = `"!${dir}/${RUNTIME_TYPES}"`
  if (text.includes(skip)) return
  const anchor = '"!apps/web/worker-configuration.d.ts",'
  if (!text.includes(anchor)) throw new Error(`biome.json: no ${anchor} to add ${skip} after`)
  fs.writeFileSync(biome, text.replace(anchor, `${anchor}\n      ${skip},`))
}

/** Packages with JSX: compiled `react-jsx`, against React's types. */
const JSX_PACKAGES = new Set(['kit-ui', 'kit-sdk', 'kit-testkit'])

/** Every package `id` reaches through its imports, itself excluded. */
function reachOf(graph, id) {
  const seen = new Set()
  const walk = p => {
    for (const d of graph.get(p) ?? []) {
      if (seen.has(d)) continue
      seen.add(d)
      walk(d)
    }
  }
  walk(id)
  return seen
}

/**
 * How package `id`'s own program compiles, from what it reaches: `react-jsx` against React's
 * types when it or a package it reaches has JSX (its program reads that package's `.tsx`), and the
 * Workers runtime types when it reaches the platform package without being it (it reads the
 * platform's source, which names runtime types; a Node-typed one gets both, as the web app does).
 */
function programOf(graph, id) {
  const reach = reachOf(graph, id)
  const jsx = JSX_PACKAGES.has(id) || [...reach].some(p => JSX_PACKAGES.has(p))
  const runtime = id === 'kit-platform-cloudflare'
  const platform = !runtime && reach.has('kit-platform-cloudflare')
  const types = runtime
    ? [`./${RUNTIME_TYPES}`]
    : [
        ...(NODE_TYPED.has(id) ? ['node'] : []),
        ...(platform ? [`../kit-platform-cloudflare/${RUNTIME_TYPES}`] : []),
      ]
  return { jsx, types }
}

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
  for (const r of plan.selfPaths) {
    const list = byFile.get(r.file) ?? []
    list.push({ start: r.start, end: r.end, text: r.text })
    byFile.set(r.file, list)
  }
  for (const [file, reps] of byFile) {
    fs.writeFileSync(path.join(root, file), applyReplacements(plan.read(file), reps))
  }
  for (const [file, text] of plan.stylesheets) fs.writeFileSync(path.join(root, file), text)
  // Text naming a moving file by its path (`planStrings`), over the rewritten files.
  const strings = planStrings(root, plan)
  for (const [file, text] of strings) {
    fs.writeFileSync(path.join(root, file), text)
    if (!byFile.has(file)) byFile.set(file, [])
  }
  // A moved program's `include` names its package's folders where the layout put them.
  for (const m of plan.moving.values()) {
    if (!/\/tsconfig\.[^/]+\.json$/.test(m.file)) continue
    const config = JSON.parse(plan.read(m.file))
    if (!Array.isArray(config.include)) continue
    const oldDir = posix.dirname(m.file)
    const own = [...plan.moving.values()].filter(x => x.pkg === m.pkg)
    const include = rewriteInclude(config.include, folder => {
      const dir = gatheredFolder(`${oldDir}/${folder}`, own)
      if (dir) return posix.relative(`packages/${m.pkg}`, dir)
      // A glob over moved files that no one folder holds: the program would silently read less.
      if (own.some(x => x.file.startsWith(`${oldDir}/${folder}/`))) {
        throw new Error(`${m.file}: no one folder holds what ${folder}/ held; rewrite its include`)
      }
      return null
    })
    if (include.join() === config.include.join()) continue
    const text = plan.read(m.file)
    let next = text
    for (const [i, glob] of config.include.entries()) {
      if (glob !== include[i]) next = next.replace(JSON.stringify(glob), JSON.stringify(include[i]))
    }
    fs.writeFileSync(path.join(root, m.file), next)
    byFile.set(m.file, [])
  }
  // 2. Move the files (git mv keeps history readable in the diff).
  for (const m of plan.moving.values()) {
    fs.mkdirSync(path.join(root, path.dirname(m.dest)), { recursive: true })
    execFileSync('git', ['mv', m.file, m.dest], { cwd: root })
  }
  // The 0.x upgrader's libraries, copied back at their old paths as they were (`frozenFiles`).
  const frozenCopies = []
  for (const f of [...plan.frozen.libraries].sort()) {
    if (!plan.moving.has(f)) continue
    fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true })
    fs.writeFileSync(path.join(root, f), plan.read(f))
    frozenCopies.push(f)
  }
  // The first commit's content: every rewritten file where it now is, and every move.
  const mechanical = new Set([
    ...[...byFile.keys()].map(f => plan.moving.get(f)?.dest ?? f),
    ...plan.stylesheets.map(([f]) => plan.moving.get(f)?.dest ?? f),
    ...frozenCopies,
  ])
  // 3. Each package's package.json and tsconfig.json.
  const deps = new Map()
  for (const e of plan.pkgEdges) {
    if (!deps.has(e.from)) deps.set(e.from, new Set())
    deps.get(e.from).add(e.to)
  }
  const graph = packageGraph(plan.pkgEdges)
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
      reactTypes: programOf(graph, id).jsx
        ? {
            '@types/react': versions['@types/react'],
            '@types/react-dom': versions['@types/react-dom'],
          }
        : {},
    })
    fs.writeFileSync(path.join(root, dir, 'package.json'), json(pj))
    const drift = exportsDrift(id, { repoRoot: root })
    if (drift.length > 0) throw new Error(`${dir}/package.json exports: ${drift.join('; ')}`)
    const { types, jsx } = programOf(graph, id)
    // kit-tools' commands sit beside `src/` (`bin/`) and compile with it.
    const extraInclude = Object.values(LAYOUT[id]?.beside ?? {}).length > 0 ? ['bin/**/*'] : []
    fs.writeFileSync(
      path.join(root, dir, 'tsconfig.json'),
      json(tsconfigFor({ types, jsx, extraInclude }))
    )
    if (id === 'kit-platform-cloudflare') writeRuntimeTypes(root, dir)
    const registry = aloneRegistrySource(id, aloneRegistrationsOf(id, deps.get(id) ?? []))
    if (registry) fs.writeFileSync(path.join(root, dir, 'src', ALONE_REGISTRY_FILE), registry)
  }
  // 4. Stubs at the old paths a published plugin imports.
  const stubs = []
  for (const m of plan.moving.values()) {
    if (!leavesStub(m.pkg, m.file)) continue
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
  return { stubs, rewritten: byFile.size, mechanical: [...mechanical].sort() }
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
  if (has('--self-paths')) {
    console.log(`\nSelf-built paths rewritten: ${plan.selfPaths.length}`)
    for (const r of plan.selfPaths) {
      console.log(`  ${r.file}: ${plan.read(r.file).slice(r.start, r.end)} → ${r.text}`)
    }
  }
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
    `\nApplied: ${plan.moving.size} files moved, ${res.rewritten} files rewritten, ${plan.stylesheets.length} stylesheets, ${res.stubs.length} stubs, ${plan.pluginImports.length} plugin imports left to the stubs, ${Date.now() - t0} ms.`
  )
  if (has('--stage')) {
    // `git mv` staged each move with its old text; stage every rewritten file's new text.
    for (let i = 0; i < res.mechanical.length; i += 200) {
      execFileSync('git', ['add', '--', ...res.mechanical.slice(i, i + 200)], { cwd: root })
    }
    console.log(
      `Staged the moves and ${res.mechanical.length} rewritten files; the rest is unstaged.`
    )
  }
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)))
