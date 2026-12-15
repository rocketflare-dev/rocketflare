/**
 * `pnpm plugin convert <id>`, the half that reads the checkout: it sorts a tree plugin's files
 * into a package, rewrites every import, derives the package's files and dependencies, and plans
 * the barrel lines, the `.rocketflare.json` record and the host's `package.json` edits. `planConvert`
 * writes nothing; `applyConvert` writes the plan, after every check has passed. The pure decisions
 * are `./plugin-convert.mjs`; the specifier rewriter is `../repository/specifiers.mjs`, the one the
 * kit's own move into packages used.
 */

import fs from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { testTiers, writtenFormEdits } from '../../gate/test-tiers.mjs'
import { readManifest } from '../../repository/internal/manifest.mjs'
import { formatJson } from '../../repository/json-format.mjs'
import { createExportReader } from '../../repository/module-exports.mjs'
import { writePathProblem } from '../../repository/repo-paths.mjs'
import { PACKAGE_SCOPE, packageOfPath } from '../../repository/source-roots.mjs'
import {
  applyReplacements,
  declarationsBySource,
  relativeSpecifier,
  requote,
  specifierLiterals,
  namedSpecifierText as specifierText,
} from '../../repository/specifiers.mjs'
import {
  BARRELS,
  barrelExportName,
  barrelTarget,
  hasBarrelLine,
  normaliseBarrel,
  parsePluginRequirement,
  pluginHostFiles,
} from '../internal/plugin-lib.mjs'
import {
  APP_WRITTEN_MEMBERS,
  DECLARED_PACKAGE_ENTRIES,
  ledgerEntryOfModule,
  pluginIdOfPath,
  resolveSpecifier,
  usesOfSources,
} from '../internal/surface.mjs'
import { planAssembly } from './assembly.mjs'
import { pathMoves, repointPaths } from './places.mjs'
import {
  DEFAULT_SCOPE,
  deriveDependencies,
  externalName,
  hostPackageOf,
  isPlatformModule,
  LEFT_KINDS,
  ownImport,
  packageBarrelSpecifier,
  packageManifest,
  packageSurface,
  pluginDocsRoot,
  pluginExports,
  pluginPackageDir,
  pluginPackageJson,
  pluginPackageName,
  pluginReadme,
  pluginRegistrySource,
  pluginTrees,
  pluginTsconfig,
  remapDevBlock,
  repointBarrelLine,
  sortFiles,
  subpathOfPackageFile,
} from './rules.mjs'

const posix = path.posix
const CODE = /\.(?:[cm]?[jt]sx?)$/
const PROBES = ['', '.ts', '.tsx', '.d.ts', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx']

/** A refusal: the plan cannot be carried out, and nothing was written. */
export class ConvertRefusal extends Error {
  constructor(message, code = 1) {
    super(message)
    this.code = code
  }
}

// ---------------------------------------------------------------- reading the checkout

function walk(root, rel) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return []
  const st = fs.statSync(abs)
  if (st.isFile()) return [rel]
  const out = []
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.DS_Store') continue
    const child = `${rel.replace(/\/$/, '')}/${e.name}`
    if (e.isDirectory()) out.push(...walk(root, child))
    else if (e.isFile()) out.push(child)
  }
  return out.sort()
}

const readJsonAt = (root, rel) => {
  const abs = path.join(root, rel)
  return fs.existsSync(abs) ? JSON.parse(fs.readFileSync(abs, 'utf8')) : null
}

/** A module path (with or without an extension, maybe a folder) to the file that exists. */
function probe(root, modulePath) {
  if (!modulePath) return null
  const clean = modulePath.replace(/\?.*$/, '')
  const candidates = PROBES.map(p => `${clean}${p}`)
  if (/\.js$/.test(clean)) candidates.unshift(clean.replace(/\.js$/, '.ts'))
  for (const c of candidates) {
    const abs = path.join(root, c)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return c
  }
  return null
}

/** `@rocketflare/shared` (bare) is the shared package's index, which `resolveSpecifier` leaves. */
function resolveModule(importer, specifier) {
  if (specifier === '@rocketflare/shared') return 'packages/shared/src/index'
  return resolveSpecifier(importer, specifier.replace(/\?.*$/, ''))
}

const lineOf = (text, offset) => text.slice(0, offset).split('\n').length

// ---------------------------------------------------------------- where a host member lives

/** True for a kit package module a plugin may import: a declared package entry, not internal. */
function isAllowedPackageFile(file) {
  const noExt = file.replace(CODE, '').replace(/\/index$/, '')
  if (noExt.includes('/internal/') || /\/internal$/.test(noExt)) return false
  return DECLARED_PACKAGE_ENTRIES.some(e => noExt === e || noExt.startsWith(`${e}/`))
}

/**
 * The specifier a kit package file is imported by: `packages/kit-sdk/src/ai.ts` →
 * `@rocketflare/kit-sdk/ai`, when the package's `exports` lists it; else null.
 */
function packageSpecifierOf(root, file, cache) {
  const pkg = packageOfPath(file)
  if (!pkg) return null
  if (!cache.has(pkg.dir)) cache.set(pkg.dir, readJsonAt(root, `${pkg.dir}/package.json`))
  const json = cache.get(pkg.dir)
  if (!json?.exports) return null
  const rel = `./${posix.relative(pkg.dir, file)}`
  for (const [sub, target] of Object.entries(json.exports)) {
    const t = typeof target === 'string' ? target : (target?.default ?? target?.types)
    if (t === rel) return sub === '.' ? json.name : `${json.name}/${sub.slice(2)}`
  }
  return null
}

/**
 * Resolves the members of the host's entries (`@/plugins/api` and its siblings, the shared
 * stubs, the CLI's `../api`) to the kit package module a plugin imports them from.
 */
function createHostResolver(root) {
  const pkgJson = new Map()
  const parsed = new Map()
  const reader = createExportReader({ repoRoot: root, resolve: resolveSpecifier })
  let index = null
  let byName = null

  function parse(file) {
    if (parsed.has(file)) return parsed.get(file)
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    const result = parseSync(file, text, { sourceType: 'module' })
    const named = new Map()
    const stars = []
    for (const exp of result.module.staticExports) {
      for (const e of exp.entries) {
        const from = e.moduleRequest?.value ?? null
        if (e.exportName.kind === 'None' && from) stars.push(from)
        else if (e.exportName.kind === 'Name') {
          named.set(e.exportName.name, {
            from,
            imported: e.importName.kind === 'Name' ? e.importName.name : e.importName.kind,
            local: e.localName.kind === 'Name',
          })
        }
      }
    }
    const statements = result.program.body
    // A stub: nothing but `export * from '<one module>'` (and comments).
    const stub =
      statements.length > 0 &&
      statements.every(s => s.type === 'ExportAllDeclaration' && !s.exported) &&
      new Set(statements.map(s => s.source.value)).size === 1
        ? statements[0].source.value
        : null
    const info = { named, stars, stub }
    parsed.set(file, info)
    return info
  }

  /** A repo module path → `{ file }` (exists), `{ external }` (a library) or `{ missing }`. */
  function target(importer, specifier) {
    const modulePath = resolveModule(importer, specifier)
    if (!modulePath) return { external: specifier }
    const file = probe(root, modulePath)
    return file ? { file } : { missing: modulePath }
  }

  /** Whether a package file exports `name` (following its stars). */
  function packageExports(file, name) {
    try {
      return reader.resolveExport(file, name) !== null
    } catch {
      return false
    }
  }

  /** Every allowed package entry, by `<declaration file>#<name>`: the fallback for a member whose
   * first hop is a kit module a plugin may not import. Built once, on first need. */
  function declarationIndex() {
    if (index) return index
    index = new Map()
    byName = new Map()
    for (const entry of DECLARED_PACKAGE_ENTRIES) {
      const pkg = packageOfPath(entry)
      if (!pkg) continue
      const json = readJsonAt(root, `${pkg.dir}/package.json`)
      for (const [sub, t] of Object.entries(json?.exports ?? {})) {
        const rel = typeof t === 'string' ? t : t?.default
        if (!rel || sub.includes('/internal')) continue
        const file = posix.join(pkg.dir, rel)
        if (!isAllowedPackageFile(file) || !/\.tsx?$/.test(file)) continue
        let names
        try {
          names = reader.exportsOf(file)
        } catch {
          continue
        }
        const spec = sub === '.' ? json.name : `${json.name}/${sub.slice(2)}`
        for (const n of names) {
          if (!byName.has(n.name)) byName.set(n.name, [])
          byName.get(n.name).push(spec)
          if (n.kind === 'external') continue
          const key = `${n.file}#${n.name}`
          if (!index.has(key)) index.set(key, [])
          index.get(key).push(spec)
        }
      }
    }
    return index
  }

  /** The allowed spelling of `name` as package file `file` exports it, or null. */
  function viaAllowed(file, name) {
    let decl
    try {
      decl = reader.resolveExport(file, name)
    } catch {
      return null
    }
    if (!decl || decl.kind === 'external') return null
    let specs = declarationIndex().get(`${decl.file}#${name}`) ?? []
    // The SDK often names a kit type again under its own declaration (`export type
    // AgentToolContext = CoreAgentToolContext` in `kit-sdk/ai`): the same name from a kit-sdk entry
    // is that name's public home.
    if (specs.length === 0) specs = (byName.get(name) ?? []).filter(s => s.includes('/kit-sdk'))
    const best = specs.find(s => s.includes('/kit-sdk')) ?? specs[0]
    return best ? { spec: best, name } : null
  }

  /**
   * What `name` of app (or package) module `file` resolves to:
   * `{ kind: 'package', spec, name }`, `{ kind: 'app-written' }` (declared in an app file),
   * `{ kind: 'not-allowed', spec }` or `{ kind: 'unknown' }`.
   */
  function member(file, name, seen = new Set()) {
    const key = `${file}#${name}`
    if (seen.has(key)) return { kind: 'unknown' }
    seen.add(key)
    if (packageOfPath(file)?.kind === 'kit') {
      if (isAllowedPackageFile(file)) {
        const spec = packageSpecifierOf(root, file, pkgJson)
        if (spec && packageExports(file, name)) return { kind: 'package', spec, name }
      }
      const alt = viaAllowed(file, name)
      if (alt) return { kind: 'package', ...alt }
      return { kind: 'not-allowed', spec: packageSpecifierOf(root, file, pkgJson) ?? file }
    }
    let info
    try {
      info = parse(file)
    } catch {
      return { kind: 'unknown' }
    }
    const own = info.named.get(name)
    if (own) {
      if (!own.from) return { kind: 'app-written' }
      const t = target(file, own.from)
      if (!t.file) return { kind: 'unknown' }
      if (own.imported === 'NamespaceObject' || own.imported === 'All') return { kind: 'unknown' }
      return member(t.file, own.imported, seen)
    }
    for (const from of info.stars) {
      const t = target(file, from)
      if (!t.file) continue
      if (packageOfPath(t.file)?.kind === 'kit' && !packageExports(t.file, name)) continue
      const found = member(t.file, name, seen)
      if (found.kind !== 'unknown') return found
    }
    return { kind: 'unknown' }
  }

  /** A whole-module answer for an app file that only re-exports one allowed package module. */
  function stubTarget(file) {
    if (packageOfPath(file)?.kind === 'kit') {
      return isAllowedPackageFile(file) ? packageSpecifierOf(root, file, pkgJson) : null
    }
    let info
    try {
      info = parse(file)
    } catch {
      return null
    }
    if (!info.stub) return null
    const t = target(file, info.stub)
    return t.file ? stubTarget(t.file) : null
  }

  return {
    member,
    stubTarget,
    target,
    packageSpecifierOf: f => packageSpecifierOf(root, f, pkgJson),
  }
}

/**
 * An import of ANOTHER plugin's tree entry (its server entry `@/plugins/<other>`, or its shared
 * contracts `@rocketflare/shared/plugins/<other>/index`) whose plugin this app already holds as a
 * package (`packages/plugin-<other>/`, converted first): the package subpath that replaced it
 * (`./server`, `./contracts`), or null. A provider plugin converting after the plugin it extends
 * imports it by package name; the package's typecheck then proves each name is still exported.
 */
function convertedPeerEntry(root, modulePath, selfId) {
  const server = /^apps\/web\/src\/plugins\/([a-z][a-z0-9-]*)(?:\/index)?$/.exec(modulePath)
  const contracts = /^packages\/shared\/src\/plugins\/([a-z][a-z0-9-]*)(?:\/index)?$/.exec(
    modulePath
  )
  const other = (server ?? contracts)?.[1]
  if (!other || other === selfId) return null
  const sub = server ? 'server' : 'contracts'
  const json = readJsonAt(root, `packages/plugin-${other}/package.json`)
  if (typeof json?.name !== 'string' || !json.exports?.[`./${sub}`]) return null
  return { packageName: json.name, spec: `${json.name}/${sub}` }
}

/** The `pgTable(…)` names the code files under `dir` export. */
function tablesUnder(root, dir) {
  const tables = new Set()
  for (const file of walk(root, dir)) {
    if (!CODE.test(file) || /(^|\/)tests?\//.test(file.slice(dir.length))) continue
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    for (const m of text.matchAll(/export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*pgTable\b/g))
      tables.add(m[1])
  }
  return tables
}

/**
 * Every other plugin of the checkout whose tables a plugin may read (other than `selfId`):
 * `{ id, packageName, tables, hasSchema, hasContracts }`. A plugin already converted is read from
 * its package (`./schema`, `./contracts`); one still in tree form (a replant converts its plugins
 * one at a time, a reader often before the plugin it reads) from its 0.x tree, `db/schema/` and
 * its shared contracts, under the package name its own convert will give it. `tables` are the
 * names its schema exports as `pgTable(…)` — what a plugin reading that plugin's rows names.
 */
function peerPlugins(root, selfId, scope) {
  const out = new Map()
  const dir = path.join(root, 'packages')
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    const peer = /^plugin-([a-z][a-z0-9-]*)$/.exec(name)?.[1]
    if (!peer || peer === selfId) continue
    const json = readJsonAt(root, `packages/${name}/package.json`)
    if (typeof json?.name !== 'string') continue
    const hasSchema = Boolean(json.exports?.['./schema'])
    out.set(peer, {
      id: peer,
      packageName: json.name,
      tables: hasSchema ? [...tablesUnder(root, `packages/${name}/src/schema/`)].sort() : [],
      hasSchema,
      hasContracts: Boolean(json.exports?.['./contracts']),
    })
  }
  const webPlugins = path.join(root, 'apps/web/src/plugins')
  for (const peer of fs.existsSync(webPlugins) ? fs.readdirSync(webPlugins).sort() : []) {
    if (peer === selfId || out.has(peer) || !/^[a-z][a-z0-9-]*$/.test(peer)) continue
    const trees = pluginTrees(peer)
    if (!fs.existsSync(path.join(root, trees.web, 'plugin.json'))) continue
    const tables = [...tablesUnder(root, `${trees.web}db/schema/`)].sort()
    out.set(peer, {
      id: peer,
      packageName: pluginPackageName(peer, scope),
      tables,
      hasSchema: tables.length > 0,
      hasContracts: walk(root, trees.shared).some(f => CODE.test(f)),
    })
  }
  return [...out.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** The peers of `peerPlugins` whose schema exports at least one table. */
function convertedPeerTables(root, selfId, scope) {
  return peerPlugins(root, selfId, scope).filter(p => p.tables.length > 0)
}

/**
 * Where `text` reads one of `tables` through the schema it is handed (`allTables(…)`, typed to the
 * package's registry, or the app's schema barrel): the first such name and its offset, or null.
 */
function peerTableRead(text, tables) {
  if (!/\ballTables\s*\(|['"]@\/db\/schema['"]/.test(text)) return null
  for (const table of tables) {
    const at = text.search(new RegExp(`\\b${table}\\b`))
    if (at !== -1) return { table, at }
  }
  return null
}

// ---------------------------------------------------------------- rewriting one file

/**
 * Rewrite one file of the plugin at its new place. `ctx` carries the plan's maps. Returns
 * `{ text, counts, left, libraries, kitPackages }`.
 */
function rewriteFile(placed, text, ctx) {
  const { root, host, byFrom, packageName, subpaths } = ctx
  const counts = { rewritten: 0, unchanged: 0, thirdParty: 0, already: 0 }
  const left = []
  const libraries = new Set()
  const kitPackages = new Set()
  const replacements = []
  const importerFile = placed.from
  let literals
  try {
    literals = specifierLiterals(importerFile, text)
  } catch (error) {
    left.push({ kind: 'parse', line: 1, specifier: '', detail: error.message })
    return { text, counts, left, libraries, kitPackages }
  }
  const declarations = declarationsBySource(importerFile, text)
  const leave = (lit, kind, detail = null) => {
    left.push({ kind, line: lineOf(text, lit.start), specifier: lit.value, detail })
  }
  const setSpec = (lit, spec) => {
    if (spec === lit.value) return false
    const literal = text.slice(lit.start, lit.end)
    replacements.push({ start: lit.start, end: lit.end, text: requote(literal, spec) })
    return true
  }

  for (const lit of literals) {
    if (lit.how === 'declare-module') continue
    const raw = lit.value
    const decl = lit.how === 'static' ? declarations.get(lit.start) : null
    const modulePath = resolveModule(importerFile, raw)
    // A third-party library, a platform module, or an unresolvable bare name.
    if (!modulePath) {
      if (!raw.startsWith('.') && !isPlatformModule(raw, builtinModules)) {
        libraries.add(externalName(raw))
        counts.thirdParty += 1
      }
      continue
    }
    const file = probe(root, modulePath)
    if (!file) {
      const peer = convertedPeerEntry(root, modulePath, ctx.id)
      if (peer) {
        kitPackages.add(peer.packageName)
        if (setSpec(lit, peer.spec)) counts.rewritten += 1
        continue
      }
      leave(lit, 'outside', `${modulePath} does not resolve`)
      continue
    }
    // One of the plugin's own files.
    const own = byFrom.get(file)
    if (own) {
      const r = ownImport({ importer: placed, target: own, specifier: raw, packageName, subpaths })
      if (r.kind === 'relative' || r.kind === 'package') {
        if (setSpec(lit, r.specifier)) counts.rewritten += 1
        else counts.unchanged += 1
      } else leave(lit, r.kind)
      continue
    }
    if (!CODE.test(file)) {
      leave(lit, 'outside', file)
      continue
    }
    if (file.startsWith(`apps/web/src/host/${ctx.id}/`)) {
      leave(lit, 'host-file', file)
      continue
    }
    const pkg = packageOfPath(file)
    if (pkg?.kind === 'plugin' || (pluginIdOfPath(file) && pluginIdOfPath(file) !== ctx.id)) {
      if (pkg?.kind === 'plugin' && raw.startsWith(PACKAGE_SCOPE)) {
        kitPackages.add(pkg.packageName)
        counts.already += 1
      } else leave(lit, 'other-plugin', file)
      continue
    }
    // A whole module: a kit package entry, or an app stub over one.
    const whole = host.stubTarget(file)
    if (whole) {
      kitPackages.add(externalName(whole))
      if (setSpec(lit, whole)) counts.rewritten += 1
      else counts.already += 1
      continue
    }
    // A host module re-exporting from several: member by member, for a named declaration.
    const named =
      decl &&
      decl.specifiers.length > 0 &&
      decl.specifiers.every(s => s.type === 'ImportSpecifier' || s.type === 'ExportSpecifier')
    if (!named) {
      if (pkg?.kind === 'kit') leave(lit, 'not-allowed', file)
      else if (decl && decl.specifiers.length === 0) {
        leave(lit, 'app-import', `${file} (a side-effect import)`)
      } else leave(lit, 'namespace', file)
      continue
    }
    const isImport = decl.type === 'ImportDeclaration'
    const wholeIsType = (isImport ? decl.importKind : decl.exportKind) === 'type'
    const groups = new Map()
    const kept = []
    for (const s of decl.specifiers) {
      const name = isImport ? s.imported.name : s.local.name
      const m = host.member(file, name)
      if (m.kind === 'package') {
        if (!groups.has(m.spec)) groups.set(m.spec, [])
        groups.get(m.spec).push(specifierText(s, m.name, isImport, wholeIsType))
        kitPackages.add(externalName(m.spec))
        continue
      }
      kept.push(specifierText(s, name, isImport, wholeIsType))
      const label = ledgerEntryOfModule(file) ?? file
      if (m.kind === 'app-written') {
        const w = APP_WRITTEN_MEMBERS[`${label}#${name}`]
        left.push({
          kind: 'app-written',
          line: lineOf(text, decl.start),
          specifier: raw,
          detail: w?.form ? `${name}: use \`${w.call}\` from \`${w.form.split('#')[0]}\`` : name,
        })
      } else if (m.kind === 'not-allowed') {
        left.push({
          kind: 'not-allowed',
          line: lineOf(text, decl.start),
          specifier: raw,
          detail: `${name} (from ${m.spec})`,
        })
      } else {
        left.push({
          kind: 'app-import',
          line: lineOf(text, decl.start),
          specifier: raw,
          detail: `${name} (declared in the app, ${file})`,
        })
      }
    }
    if (groups.size === 0) continue
    // One target and nothing kept: just the specifier changes, so the line keeps its form.
    if (kept.length === 0 && groups.size === 1) {
      const [spec, names] = [...groups][0]
      const sameNames = decl.specifiers.every(
        (s, i) =>
          specifierText(s, isImport ? s.imported.name : s.local.name, isImport, wholeIsType) ===
          names[i]
      )
      if (sameNames) {
        if (setSpec(lit, spec)) counts.rewritten += 1
        continue
      }
    }
    const kw = isImport ? 'import' : 'export'
    const typeKw = wholeIsType ? ' type' : ''
    const lines = [...groups].map(
      ([spec, names]) => `${kw}${typeKw} { ${names.join(', ')} } from '${spec}'`
    )
    if (kept.length > 0) lines.push(`${kw}${typeKw} { ${kept.join(', ')} } from '${raw}'`)
    replacements.push({ start: decl.start, end: decl.end, text: lines.join('\n') })
    counts.rewritten += 1
  }
  // A path built from the file's own place names a place relative to where the file WAS.
  const selfPath = /\b(?:__dirname|__filename|import\.meta\.(?:dirname|filename|url))\b/g
  for (const m of text.matchAll(selfPath)) {
    if (placed.role.startsWith('scaffold')) break
    // A path that names the same place from the new one (a snapshot beside the test, a module the
    // move kept at the same distance) needs nothing.
    if (selfPathHolds(text, m.index, placed, ctx)) continue
    left.push({ kind: 'self-path', line: lineOf(text, m.index), specifier: m[0], detail: null })
    break
  }
  return { text: applyReplacements(text, replacements), counts, left, libraries, kitPackages }
}

/**
 * The string literals of the call around offset `at`: `path.resolve(__dirname, '../x')`,
 * `new URL('./x', import.meta.url)`, or out through a call that keeps the place
 * (`path.join(path.dirname(__filename), '../x')`, up to three calls). Null when there is none, or a
 * literal is built (`${…}`).
 */
function selfPathLiterals(text, at) {
  let open = at
  for (let level = 0; level < 3; level++) {
    let depth = 0
    let i = open - 1
    for (; i >= 0; i--) {
      const c = text[i]
      if (c === ')') depth += 1
      else if (c === '(') {
        if (depth === 0) break
        depth -= 1
      } else if (c === ';' || at - i > 400) return null
    }
    if (i < 0) return null
    let close = i + 1
    for (let d = 0; close < text.length; close++) {
      const c = text[close]
      if (c === '(') d += 1
      else if (c === ')') {
        if (d === 0) break
        d -= 1
      }
    }
    const args = text.slice(i + 1, close)
    const lits = [...args.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)]
    if (lits.some(l => l[2].includes('${'))) return null
    if (lits.length) return lits.map(l => l[2])
    // Out only through a call that keeps the place (`dirname(__filename)`, `fileURLToPath(…)`).
    if (!/(?:dirname|fileURLToPath|URL)\s*$/.test(text.slice(Math.max(0, i - 40), i))) return null
    open = i
  }
  return null
}

/**
 * Whether a self-path at `at` names, from the file's new place, what it named from its old one:
 * its literals joined to the file's folder lead to the place the move gave the old target (a file
 * or folder of the plugin), or to the same place when the target is outside the plugin. False
 * when that cannot be read (no literal, a built one), so the item stays.
 */
function selfPathHolds(text, at, placed, ctx) {
  if (!placed.to) return false
  const lits = selfPathLiterals(text, at)
  if (!lits) return false
  if (lits.some(l => l.startsWith('/') || /^[a-z]+:/i.test(l))) return true
  const join = from => path.posix.normalize(path.posix.join(path.posix.dirname(from), ...lits))
  const oldTarget = join(placed.from).replace(/\/$/, '')
  const newTarget = join(placed.to).replace(/\/$/, '')
  const trees = Object.values(pluginTrees(ctx.id ?? ''))
  if (!trees.some(t => `${oldTarget}/`.startsWith(t))) return newTarget === oldTarget
  const file = ctx.byFrom.get(oldTarget)
  if (file) return file.to === newTarget
  for (const p of ctx.byFrom.values()) {
    if (!p.from.startsWith(`${oldTarget}/`) || !p.to) continue
    const rest = p.from.slice(oldTarget.length)
    return p.to.endsWith(rest) && p.to.slice(0, -rest.length) === newTarget
  }
  return false
}

// ---------------------------------------------------------------- the plan

/** The manifests whose ranges a library's version is taken from, by label. */
function hostRanges(root, manifest) {
  const ranges = new Map()
  const add = (lib, range, from) => {
    if (typeof range !== 'string') return
    if (!ranges.has(lib)) ranges.set(lib, [])
    ranges.get(lib).push({ range, from })
  }
  const files = [
    'apps/web/package.json',
    'packages/shared/package.json',
    'apps/cli/package.json',
    'package.json',
  ]
  for (const rel of files) {
    const json = readJsonAt(root, rel)
    for (const block of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const [lib, range] of Object.entries(json?.[block] ?? {})) {
        if (range.startsWith('workspace:')) continue
        add(lib, range, rel)
      }
    }
  }
  for (const [host, deps] of Object.entries(manifest.dependencies ?? {})) {
    if (!deps || typeof deps !== 'object') continue
    for (const [lib, range] of Object.entries(deps)) add(lib, range, `plugin.json ${host}`)
  }
  // A library only a kit package declares (a peer the host never names itself).
  const fallback = new Map()
  const pkgs = path.join(root, 'packages')
  for (const name of fs.existsSync(pkgs) ? fs.readdirSync(pkgs) : []) {
    if (!name.startsWith('kit-')) continue
    const json = readJsonAt(root, `packages/${name}/package.json`)
    for (const block of ['peerDependencies', 'devDependencies', 'dependencies']) {
      for (const [lib, range] of Object.entries(json?.[block] ?? {})) {
        if (range.startsWith('workspace:') || ranges.has(lib) || fallback.has(lib)) continue
        fallback.set(lib, range)
      }
    }
  }
  for (const [lib, range] of fallback) add(lib, range, 'a kit package')
  return ranges
}

/** The installed tree plugin `id`: its surface, manifest and where each lives. */
function readPlugin(root, id) {
  const host = readManifest(root)
  if (!host.manifest)
    throw new ConvertRefusal('no .rocketflare.json here: run this in an app or the kit')
  const surface = (host.manifest.surfaces ?? []).find(s => s.kind === 'plugin' && s.id === id)
  if (!surface) {
    throw new ConvertRefusal(
      `no installed plugin '${id}' in .rocketflare.json (pnpm plugin list shows what is installed)`
    )
  }
  if (surface.package || (surface.anchor ?? '').startsWith('packages/plugin-')) {
    throw new ConvertRefusal(`${id} is already a package (${surface.anchor})`)
  }
  const anchor = surface.anchor ?? `${pluginTrees(id).web}plugin.json`
  const manifest = readJsonAt(root, anchor)
  if (!manifest) throw new ConvertRefusal(`${anchor}, the plugin's manifest, is missing`)
  const local = (host.sidecar?.surfaces ?? []).some(s => s.id === id)
  return { host, surface, anchor, manifest: { ...manifest, anchor }, local }
}

/**
 * The plugin ids a manifest's `requires.plugins` names. An entry is a string, `"<id> <range>"`
 * (1.x), or an object, `{ id, minVersion }` (0.x), read as `parsePluginRequirement` reads it: both
 * name the id, so a required peer is never read as optional.
 */
export function requiredPluginIds(requires) {
  const ids = new Set()
  for (const r of Array.isArray(requires) ? requires : []) {
    if (r === null || r === undefined) continue
    const id = String(parsePluginRequirement(r).id ?? '')
      .trim()
      .split(/\s+/)[0]
    if (id) ids.add(id)
  }
  return ids
}

/**
 * The plan for converting tree plugin `id` in the checkout at `root`. Reads only. Options:
 * `scope` (the package's scope, default the kit packages' own). Throws a `ConvertRefusal` when the plugin
 * cannot be converted at all; everything a person must settle afterwards is in `left`.
 */
export function planConvert(root, id, { scope = DEFAULT_SCOPE, version = null } = {}) {
  const { host, surface, anchor, manifest, local } = readPlugin(root, id)
  // A package is a new major of the plugin: its imports, its exports and its shape all change.
  const was = typeof manifest.version === 'string' ? manifest.version : null
  const newVersion = version ?? nextMajor(was)
  const packageName = pluginPackageName(id, scope)
  const pkgDir = pluginPackageDir(id)
  const problems = []
  if (fs.existsSync(path.join(root, pkgDir))) problems.push(`${pkgDir} already exists`)

  // 1. Place every file.
  const trees = pluginTrees(id)
  const skillRoots = (manifest.skills ?? []).map(d => `.claude/skills/${d}/`)
  const files = [...Object.values(trees), ...skillRoots].flatMap(r => walk(root, r))
  const { placed, outside, clashes } = sortFiles(files, { id, manifest })
  for (const [to, from] of clashes) problems.push(`${from.join(' and ')} would both land at ${to}`)
  const byFrom = new Map(placed.map(p => [p.from, p]))
  // Text naming a moved path (a comment on a moved script, the guidance's file map) follows it.
  const moves = pathMoves(placed, Object.values(trees))
  const packageFiles = placed
    .filter(p => p.to?.startsWith(`${pkgDir}/`))
    .map(p => p.to.slice(pkgDir.length + 1))
  const exports = pluginExports(packageFiles.filter(f => f.startsWith('src/')))
  const subpaths = new Set(Object.keys(exports).map(k => k.slice(2)))

  // 2. Rewrite every code file.
  const resolver = createHostResolver(root)
  const ctx = { root, id, host: resolver, byFrom, packageName, subpaths }
  const totals = { rewritten: 0, unchanged: 0, thirdParty: 0, already: 0 }
  const left = []
  const texts = new Map()
  const uses = { engine: new Map(), tests: new Map(), scaffold: new Map() }
  const kit = { engine: new Set(), tests: new Set() }
  for (const p of placed) {
    if (p.role === 'manifest' || p.role === 'guidance') continue
    const buf = fs.readFileSync(path.join(root, p.from))
    if (p.role === 'skill' || !CODE.test(p.from)) {
      texts.set(p.from, buf)
      continue
    }
    const r = rewriteFile(p, buf.toString('utf8'), ctx)
    texts.set(p.from, repointPaths(r.text, moves))
    for (const k of Object.keys(totals)) totals[k] += r.counts[k]
    for (const l of r.left) {
      // A script's item names the script: the reason the import was left goes in its detail.
      const item = p.script
        ? { ...l, kind: 'script', detail: `${l.kind}${l.detail ? `: ${l.detail}` : ''}` }
        : l
      left.push({ file: p.from, to: p.to, ...item })
    }
    const side = p.role === 'engine' ? 'engine' : p.role === 'engine-test' ? 'tests' : 'scaffold'
    // A `.tsx` file compiles against `react/jsx-runtime` without importing `react` by name.
    const libraries = /\.tsx$/.test(p.from) ? [...r.libraries, 'react'] : r.libraries
    for (const lib of libraries) {
      if (!uses[side].has(lib)) uses[side].set(lib, new Set())
      uses[side].get(lib).add(p.from)
    }
    if (side !== 'scaffold') for (const k of r.kitPackages) kit[side].add(k)
  }

  // 2a. Another plugin's tables, read through `allTables` or the schema barrel with no import of
  // that plugin's own: a plugin it requires is a dependency like any imported peer (its tables
  // join the registry, so the reads type); one it does not require is an optional read, left.
  const required = requiredPluginIds(manifest.requires?.plugins)
  const peerTables = convertedPeerTables(root, id, scope)
  for (const p of placed) {
    const side = p.role === 'engine' ? 'engine' : p.role === 'engine-test' ? 'tests' : null
    const text = texts.get(p.from)
    if (!side || typeof text !== 'string') continue
    for (const peer of peerTables) {
      const read = peerTableRead(text, peer.tables)
      if (!read) continue
      if (required.has(peer.id)) kit[side].add(peer.packageName)
      else
        left.push({
          file: p.from,
          to: p.to,
          kind: 'optional-peer-table',
          line: lineOf(text, read.at),
          specifier: `${peer.packageName}/schema`,
          detail: `${read.table} is ${peer.id}'s, which requires.plugins does not name`,
        })
    }
  }

  // 2b. The assembly: an engine that reaches its scaffold through `scaffold.mounts` is turned
  // around, the scaffold's `server.ts` / `ui.ts` attaching what the engine named (`./assembly.mjs`).
  const asm = planAssembly({
    id,
    manifest,
    placed,
    texts,
    packageName,
    subpaths,
    probeFrom: (from, spec) => {
      const mp = resolveModule(from, spec)
      return mp ? probe(root, mp) : null
    },
  })
  for (const [from, text] of asm.texts) texts.set(from, text)
  // A path the engine names as a string for a kit check keyed by the app's tree (a
  // `unscopedAllowlist` key, `src/plugins/<id>/…` from `apps/web/`) follows its file into the
  // package (`../../packages/plugin-<id>/src/…`).
  for (const p of placed) {
    if (p.role !== 'engine' || typeof texts.get(p.from) !== 'string') continue
    const next = texts
      .get(p.from)
      .replace(new RegExp(`(['"])src/plugins/${id}/([^'"\\s]+)\\1`, 'g'), (whole, q, rest) => {
        const moved = byFrom.get(`apps/web/src/plugins/${id}/${rest}`)
        return moved?.role === 'engine' && moved.to ? `${q}../../${moved.to}${q}` : whole
      })
    texts.set(p.from, next)
  }
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const l = left[i]
    if (
      l.kind === 'engine-imports-scaffold' &&
      asm.resolved.some(r => r.file === l.file && r.specifier === l.specifier)
    )
      left.splice(i, 1)
  }
  left.push(...asm.left)
  for (const mount of asm.removed) {
    const at = placed.findIndex(p => p.from === mount)
    if (at !== -1) placed.splice(at, 1)
    byFrom.delete(mount)
  }
  for (const a of asm.added) {
    const p = { from: a.from, to: a.to, role: a.role, generated: true }
    placed.push(p)
    byFrom.set(a.from, p)
    texts.set(a.from, a.text)
  }
  const assembled =
    asm.halves.length === 0
      ? manifest
      : {
          ...manifest,
          scaffold: {
            ...manifest.scaffold,
            files: (manifest.scaffold?.files ?? []).filter(f => !asm.removed.includes(f)),
            assembly: asm.assembly,
          },
        }

  // 2c. The `dev` block names files by their place in the tree: each follows its file.
  const devBlock = remapDevBlock(assembled.dev, { id, byFrom, pkgDir, file: anchor })
  left.push(...devBlock.left)
  const withDev = devBlock.dev === undefined ? assembled : { ...assembled, dev: devBlock.dev }

  // 3. Dependencies, the manifest and the package's own files.
  const rootPkg = readJsonAt(root, 'package.json') ?? {}
  const typescriptRange =
    rootPkg.devDependencies?.typescript ??
    readJsonAt(root, 'packages/kit-sdk/package.json')?.devDependencies?.typescript ??
    null
  kit.engine.delete(packageName)
  kit.tests.delete(packageName)
  const declared = new Map()
  for (const [hostPkg, libs] of Object.entries(manifest.dependencies ?? {})) {
    if (!libs || typeof libs !== 'object') continue
    for (const lib of Object.keys(libs)) {
      if (!declared.has(lib)) declared.set(lib, new Set())
      declared.get(lib).add(hostPkg)
    }
  }
  const deps = deriveDependencies({
    uses,
    kitPackages: kit,
    ranges: hostRanges(root, manifest),
    typescriptRange,
    declared,
  })
  const sharedExport = subpaths.has('contracts') ? barrelExportName('shared', id) : null
  // The plugin packages it depends on (a provider's `connectors`): registered before its own unit.
  // A peer still in tree form counts by the shape its own convert gives it.
  const known = new Map(peerPlugins(root, id, scope).map(p => [p.packageName, p]))
  const peers = [...new Set([...kit.engine, ...kit.tests])]
    .map(packageName => ({ packageName, id: /\/plugin-([a-z][a-z0-9-]*)$/.exec(packageName)?.[1] }))
    .filter(p => p.id)
    .map(({ packageName, id: peer }) => {
      const shape = known.get(packageName)
      return {
        packageName,
        sharedExport: shape?.hasContracts ? barrelExportName('shared', peer) : null,
        hasSchema: Boolean(shape?.hasSchema),
      }
    })
    .sort((a, b) => a.packageName.localeCompare(b.packageName))
  const registry = pluginRegistrySource({
    sharedExport,
    hasSchema: subpaths.has('schema'),
    peers,
  })
  // `uses`: what `pnpm plugin check` derives from the package's files, measured on the texts about
  // to be written (each at its place in the package), the registry file among them.
  const usesRecord = usesOfSources(
    [
      ...placed
        .filter(
          p =>
            p.role !== 'skill' && p.to && CODE.test(p.from) && typeof texts.get(p.from) === 'string'
        )
        .map(p => [p.to, texts.get(p.from)]),
      [`${pkgDir}/src/registry.test-d.ts`, registry],
    ],
    { packages: true }
  )
  // No per-member hashes: a package plugin declares the kit it runs on, and its typecheck is the
  // check (`hashes` and `hashesFrom` are dropped, as `plugin export --no-hashes` drops them).
  const { anchor: _a, ...manifestNoAnchor } = withDev
  const newManifest = packageManifest(
    { ...manifestNoAnchor, ...(newVersion ? { version: newVersion } : {}) },
    { packageName, uses: usesRecord, hashes: null, hashesFrom: null, scaffoldDeps: deps.scaffold }
  )
  const pkgJson = pluginPackageJson({
    name: packageName,
    version: newVersion ?? '0.0.0',
    license: manifest.license ?? null,
    exports,
    deps,
  })
  const guidance = placed
    .filter(p => p.role === 'guidance')
    .map(p => ({
      file: p.from,
      text: repointPaths(fs.readFileSync(path.join(root, p.from), 'utf8'), moves),
    }))
  const scaffoldFiles = placed.filter(p => p.role.startsWith('scaffold')).map(p => p.from)
  const folders = [
    ...new Set(
      packageFiles
        .filter(f => !f.startsWith('scaffold/') && f.includes('/'))
        .map(f => {
          const parts = f.split('/')
          return parts[0] === 'src' && parts.length > 2 ? `src/${parts[1]}/` : `${parts[0]}/`
        })
    ),
  ].sort()
  const readme = pluginReadme({
    name: packageName,
    label: manifest.label,
    kitPackages: [...new Set([...kit.engine])].sort(),
    folders: ['src/', ...folders.filter(f => f !== 'src/')],
    exports,
    scaffold: scaffoldFiles,
    guidance,
  })

  // 4. The writes, in the package and in the app.
  const writes = new Map()
  const deletes = []
  for (const p of placed) {
    if (p.role === 'manifest') {
      writes.set(p.to, formatJson(newManifest))
      deletes.push(p.from)
      continue
    }
    if (p.role === 'guidance') {
      deletes.push(p.from)
      continue
    }
    const content = texts.get(p.from)
    writes.set(p.to, content)
    if (p.role.startsWith('scaffold')) {
      if (p.generated || content !== fs.readFileSync(path.join(root, p.from), 'utf8'))
        writes.set(p.from, content)
    } else if (!p.copy) deletes.push(p.from)
  }
  for (const mount of asm.removed) deletes.push(mount)
  writes.set(`${pkgDir}/package.json`, formatJson(pkgJson))
  writes.set(`${pkgDir}/tsconfig.json`, formatJson(pluginTsconfig()))
  writes.set(`${pkgDir}/src/registry.test-d.ts`, registry)
  const assets = assetDeclarations(packageFiles)
  if (assets) writes.set(`${pkgDir}/src/assets.d.ts`, assets)
  writes.set(`${pkgDir}/README.md`, readme)
  writes.set(`${pkgDir}/CLAUDE.md`, '@README.md\n')

  // 5. The barrels.
  const barrels = []
  for (const [kind, b] of Object.entries(BARRELS)) {
    const abs = path.join(root, b.file)
    if (!fs.existsSync(abs)) continue
    const text = fs.readFileSync(abs, 'utf8')
    if (!hasBarrelLine(text, kind, id, manifest)) continue
    const from = barrelTarget(kind, id, manifest).specifier
    // A line naming a scaffold file (a CLI tree that is all scaffold) keeps naming it: the file
    // stays where it is.
    const targetFile = from.startsWith('.')
      ? probe(root, posix.join(posix.dirname(b.file), from))
      : null
    const keeps = targetFile !== null && byFrom.get(targetFile)?.role === 'scaffold'
    const to = keeps
      ? from
      : packageBarrelSpecifier(kind, {
          id,
          manifest: assembled,
          packageName,
          subpaths,
          barrelFile: b.file,
        })
    if (to === null) {
      problems.push(`${b.file} imports ${from}, which the package has no half for`)
      continue
    }
    const name = barrelExportName(kind, id)
    const line = s => (name ? `import { ${name} } from '${s}'` : `export * from '${s}'`)
    barrels.push({ file: b.file, before: line(from), after: line(to) })
    // Re-pointed, then laid out as the barrel writer would: a package name sorts before the tree's
    // relative one, and a formatter moving the line up leaves a blank line the writer never writes.
    if (from !== to) writes.set(b.file, normaliseBarrel(repointBarrelLine(text, from, to), kind))
  }

  // 6. The surface record and the host's package.json files.
  const newSurface = packageSurface(surface, {
    id,
    packageName,
    manifest,
    // What stays in the app: the scaffold, the skills (`add` copies them there too) and any files
    // a tree install left in the docs folder, so the surface still classifies them.
    appPaths: [
      ...scaffoldFiles,
      ...placed.filter(p => p.role === 'skill').map(p => p.from),
      ...walk(root, pluginDocsRoot(id)),
    ],
    registries: barrels.map(b => b.file),
  })
  // The record names the version the package now is, as `plugin add` records a release's.
  if (newVersion && newSurface.source && typeof newSurface.source === 'object') {
    newSurface.source = { ...newSurface.source, version: newVersion }
  }
  const recordFile = local ? host.sidecarPath : host.manifestPath
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'))
  record.surfaces = (record.surfaces ?? []).map(s =>
    s.id === id && s.kind === 'plugin' ? newSurface : s
  )
  writes.set(path.relative(root, recordFile).split(path.sep).join('/'), formatJson(record))
  const hostDeps = new Set()
  for (const b of barrels) {
    if (b.after.includes(`'${packageName}`)) hostDeps.add(hostPackageOf(b.file))
  }
  for (const f of scaffoldFiles) {
    if (String(texts.get(f)).includes(`'${packageName}`)) hostDeps.add(hostPackageOf(f))
  }
  const hostPackageEdits = []
  for (const hp of [...hostDeps].filter(Boolean).sort()) {
    const rel = `${hp}/package.json`
    const json = readJsonAt(root, rel)
    if (!json) continue
    if (json.dependencies?.[packageName]) continue
    json.dependencies = Object.fromEntries(
      Object.entries({ ...(json.dependencies ?? {}), [packageName]: 'workspace:*' }).sort(
        ([a], [b]) => (a < b ? -1 : 1)
      )
    )
    writes.set(rel, formatJson(json))
    hostPackageEdits.push(rel)
  }

  // 7. The host's own files that import the plugin's moved modules.
  const hostImporters = hostImportersOf(root, id, {
    byFrom,
    packageName,
    subpaths,
    writes,
    moves,
  })
  for (const h of hostImporters.left) left.push(h)
  // An app file that imported a unit the assembly now holds imports the assembly.
  for (const h of asm.halves) {
    const from = `${packageName}/${h.kind === 'server' ? 'server' : 'ui'}`
    const re = new RegExp(
      `(import \\{ ${h.unit} \\} from ')${from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(')`,
      'g'
    )
    for (const [rel, text] of writes) {
      if (typeof text !== 'string' || byFrom.has(rel) || rel.startsWith(`${pkgDir}/`)) continue
      if (!text.includes(h.unit) || !text.includes(`'${from}'`)) continue
      const next = text.replace(re, (_, a, b) => `${a}${relativeSpecifier(rel, h.file, './x')}${b}`)
      if (next !== text) writes.set(rel, next)
      else if (!Object.values(BARRELS).some(b => b.file === rel))
        left.push({
          file: rel,
          to: rel,
          kind: 'assembly',
          line: 1,
          specifier: from,
          detail: `imports \`${h.unit}\` with other names from ${from}: import it from ${h.file}`,
        })
    }
  }

  // 7b. Host files: the package seeds each from its own `from`, which the host never held (it
  // holds the seeded copies, now the app's): the author copies the seeds in from the plugin's repository.
  for (const e of pluginHostFiles(manifest)) {
    if (packageFiles.some(f => f === e.from || f.startsWith(`${e.from}/`))) continue
    left.push({
      file: anchor,
      to: `${pkgDir}/plugin.json`,
      kind: 'host-seed',
      line: 1,
      specifier: e.from,
      detail: `hostFiles seeds ${e.path} from ${e.from}: copy ${e.from} from the plugin's repository into ${pkgDir}/${e.from}`,
    })
  }

  // 8. The tsconfigs that include package tests gain the new package's (`test-tiers`): in the kit
  // as every package's, in an app as its own plugin's, which its gate always runs.
  const pkgId = `plugin-${id}`
  const tiers = testTiers(root, host.isKit ? { plugins: [pkgId] } : { own: [pkgId] })
  const tierEdits = writtenFormEdits(root, tiers, {
    hasTests: (pkg, kind) =>
      pkg === pkgId
        ? packageFiles.some(f => f.startsWith(`tests/${kind}/`))
        : fs.existsSync(path.join(root, 'packages', pkg, 'tests', kind)),
  })
  for (const edit of tierEdits) writes.set(edit.file, edit.text)

  // 9. Every check before the first write.
  for (const rel of [...writes.keys(), ...deletes]) {
    const p = writePathProblem(root, rel)
    if (p) problems.push(`${rel} ${p}`)
  }

  return {
    id,
    scope,
    packageName,
    packageDir: pkgDir,
    anchor,
    placed,
    outside,
    exports,
    imports: { ...totals, hostRewritten: hostImporters.rewritten },
    assembly: { halves: asm.halves, declared: asm.assembly, removed: asm.removed },
    left,
    deps,
    manifest: newManifest,
    packageJson: pkgJson,
    barrels,
    surface: newSurface,
    recordFile: path.relative(root, recordFile).split(path.sep).join('/'),
    hostPackageEdits,
    writes,
    deletes,
    problems,
    version: { was, now: newVersion },
  }
}

/** `3.18.1` → `4.0.0`, `0.12.0` → `1.0.0`; null for no version or one that is not `X.Y.Z`. */
export function nextMajor(version) {
  const m = /^(\d+)\.\d+\.\d+/.exec(version ?? '')
  return m ? `${Number(m[1]) + 1}.0.0` : null
}

/**
 * The app's own files (not the plugin's, not the barrels) that import a module the conversion
 * moves: each specifier is rewritten to the package subpath that exports the module, or left
 * (`host-crossing`) when none does. Text-filtered first, so only files naming the plugin's trees
 * are parsed.
 */
function hostImportersOf(root, id, { byFrom, packageName, subpaths, writes, moves = [] }) {
  const trees = pluginTrees(id)
  const needle = [`plugins/${id}/`, `plugins/${id}'`, `plugins/${id}"`]
  const roots = [
    'apps/web/src',
    'apps/web/tests',
    'apps/web/scripts',
    'apps/cli/src',
    'apps/cli/tests',
    'packages/shared/src',
    'apps/evals',
  ]
  const barrels = new Set(Object.values(BARRELS).map(b => b.file))
  const left = []
  let rewritten = 0
  for (const r of roots) {
    for (const file of walk(root, r)) {
      if (!CODE.test(file) || barrels.has(file) || byFrom.has(file)) continue
      if (Object.values(trees).some(t => file.startsWith(t))) continue
      const text = fs.readFileSync(path.join(root, file), 'utf8')
      if (!needle.some(n => text.includes(n))) continue
      let lits
      try {
        lits = specifierLiterals(file, text)
      } catch {
        continue
      }
      const reps = []
      for (const lit of lits) {
        const mp = resolveModule(file, lit.value)
        const target = mp ? probe(root, mp) : null
        const own = target ? byFrom.get(target) : null
        if (!own || own.role.startsWith('scaffold') || own.role === 'skill') continue
        const pkgRel = own.to?.slice(pluginPackageDir(id).length + 1) ?? ''
        const sub = own.role === 'engine' ? subpathOfPackageFile(pkgRel, subpaths) : null
        if (sub) {
          reps.push({
            start: lit.start,
            end: lit.end,
            text: requote(text.slice(lit.start, lit.end), `${packageName}/${sub}`),
          })
          rewritten += 1
        } else {
          left.push({
            file,
            to: file,
            kind: 'host-crossing',
            line: lineOf(text, lit.start),
            specifier: lit.value,
            detail: hostCrossingDetail({
              file,
              target,
              to: own.to,
              names: importedNames(file, text, lit.start),
              pkgDir: pluginPackageDir(id),
              packageName,
              subpaths,
            }),
          })
        }
      }
      // A comment or string naming a moved path (a script the plugin moved) follows it too.
      const next = repointPaths(reps.length > 0 ? applyReplacements(text, reps) : text, moves)
      if (next !== text) writes.set(file, next)
    }
  }
  return { left, rewritten }
}

/** The names the import or re-export declaration of the specifier at `at` takes; [] when none. */
function importedNames(file, text, at) {
  let decl
  try {
    decl = declarationsBySource(file, text).get(at)
  } catch {
    return []
  }
  return (decl?.specifiers ?? [])
    .map(s =>
      s.type === 'ImportDefaultSpecifier'
        ? 'default'
        : s.type === 'ImportNamespaceSpecifier'
          ? null
          : (s.imported?.name ?? s.imported?.value ?? s.local?.name ?? null)
    )
    .filter(Boolean)
}

/**
 * What a `host-crossing` item tells the author: the module's new place, the re-export to add to the
 * package's `./public` entry (`./testing` for a helper only tests and evals use), and the specifier
 * the app file then imports.
 */
function hostCrossingDetail({ file, target, to, names, pkgDir, packageName, subpaths }) {
  if (!to) return `${target} moves nowhere the package holds: keep the importing code in the plugin`
  const testOnly = /^apps\/evals\/|(^|\/)tests?\/|\.test\.[cm]?[jt]sx?$/.test(file)
  const entry = testOnly ? 'testing' : 'public'
  const fromEntry = path.posix
    .relative(`${pkgDir}/src`, to)
    .replace(/\.[cm]?[jt]sx?$/, '')
    .replace(/^(?!\.)/, './')
  const what = names.length
    ? `export { ${names.join(', ')} } from '${fromEntry}'`
    : `export * from '${fromEntry}'`
  const has = subpaths?.has?.(entry)
  return `${target} moves to ${to}, which the package does not export: add \`${what}\` to ${pkgDir}/src/${entry}.ts${has ? '' : ` (a new file: add \`"./${entry}": "./src/${entry}.ts"\` to the package's \`exports\`)`} and import '${packageName}/${entry}' here${testOnly ? ` (or './public' when the app's own code uses it too)` : ''}`
}

/** Stylesheets and images the engine carries, declared so the package compiles alone (the app's
 * bundler types them there). Null when it carries none. */
const ASSET_EXT = ['css', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp']
function assetDeclarations(packageFiles) {
  const exts = ASSET_EXT.filter(ext =>
    packageFiles.some(f => f.startsWith('src/') && f.toLowerCase().endsWith(`.${ext}`))
  )
  if (exts.length === 0) return null
  const lines = [
    '/** The assets this package imports, typed as the host bundler types them. */',
    ...exts.map(ext =>
      ext === 'css'
        ? "declare module '*.css' {}"
        : `declare module '*.${ext}' {\n  const url: string\n  export default url\n}`
    ),
    '',
  ]
  return lines.join('\n')
}

// ---------------------------------------------------------------- the left items, counted

/** `{ total, byKind: { kind: n } }` of a plan's items left for the author. */
export function leftSummary(plan) {
  const byKind = {}
  for (const l of plan.left) byKind[l.kind] = (byKind[l.kind] ?? 0) + 1
  return { total: plan.left.length, byKind }
}

// ---------------------------------------------------------------- applying

/**
 * Write the plan. Every check ran in `planConvert`; a plan with `problems` is refused here too.
 * Removes the moved files and the folders they leave empty. Returns the repo paths written.
 */
export function applyConvert(root, plan) {
  if (plan.problems.length > 0) {
    throw new ConvertRefusal(`refused: ${plan.problems.join('; ')}`)
  }
  const written = []
  for (const [rel, content] of plan.writes) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
    written.push(rel)
  }
  for (const rel of plan.deletes) {
    if (plan.writes.has(rel)) continue
    fs.rmSync(path.join(root, rel), { force: true })
  }
  for (const dir of new Set(plan.deletes.map(d => path.dirname(d)))) pruneEmpty(root, dir)
  return written
}

function pruneEmpty(root, dir) {
  let rel = dir
  while (rel && rel !== '.' && !rel.endsWith('/plugins')) {
    const abs = path.join(root, rel)
    if (!fs.existsSync(abs)) {
      rel = path.dirname(rel)
      continue
    }
    if (fs.readdirSync(abs).length > 0) return
    fs.rmdirSync(abs)
    rel = path.dirname(rel)
  }
}

// ---------------------------------------------------------------- the plan, as text

const COUNT_ROLES = [
  'engine',
  'engine-test',
  'scaffold',
  'scaffold-test',
  'manifest',
  'guidance',
  'skill',
]

/** The plan as the person reads it. */
export function renderConvertPlan(plan, { apply = false } = {}) {
  const out = []
  const byRole = Object.fromEntries(COUNT_ROLES.map(r => [r, 0]))
  for (const p of plan.placed) byRole[p.role] += 1
  out.push(`plugin convert ${plan.id} → ${plan.packageDir} (${plan.packageName})`, '')
  out.push(
    `Files: ${plan.placed.length} placed — engine ${byRole.engine}, engine tests ${byRole['engine-test']}, scaffold ${byRole.scaffold}, scaffold tests ${byRole['scaffold-test']}, manifest ${byRole.manifest}, guidance ${byRole.guidance}, skills ${byRole.skill}`
  )
  for (const p of plan.placed) {
    const where =
      p.role === 'guidance'
        ? '(folded into README.md)'
        : p.role.startsWith('scaffold')
          ? `${p.to} (stays at ${p.from})`
          : p.to
    out.push(`  ${p.role.padEnd(13)} ${p.from} → ${where}`)
  }
  if (plan.outside.length > 0) out.push(`  not placed: ${plan.outside.join(', ')}`)
  out.push('')
  const i = plan.imports
  out.push(
    `Imports: ${i.rewritten} rewritten, ${i.already} already by package name, ${i.unchanged} unchanged, ${i.thirdParty} third-party; ${i.hostRewritten} in the app's own files rewritten`
  )
  const s = leftSummary(plan)
  out.push(
    s.total === 0
      ? 'Left for the author: none'
      : `Left for the author: ${s.total} — ${Object.entries(s.byKind)
          .map(([k, n]) => `${k} ${n}`)
          .join(', ')}`
  )
  for (const kind of Object.keys(s.byKind)) {
    out.push(`  ${kind}: ${LEFT_KINDS[kind] ?? ''}`)
    for (const l of plan.left.filter(x => x.kind === kind)) {
      out.push(`    ${l.file}:${l.line} '${l.specifier}'${l.detail ? ` — ${l.detail}` : ''}`)
    }
  }
  out.push('')
  out.push(`Exports: ${Object.keys(plan.exports).join(' ') || '(none)'}`)
  const block = (label, obj) => {
    const entries = Object.entries(obj ?? {})
    out.push(
      `${label}: ${entries.length === 0 ? '(none)' : entries.map(([k, v]) => `${k} ${v}`).join(', ')}`
    )
  }
  block('dependencies', plan.packageJson.dependencies)
  block('peerDependencies', plan.packageJson.peerDependencies)
  block('devDependencies', plan.packageJson.devDependencies)
  for (const [hostPkg, libs] of Object.entries(plan.deps.scaffold))
    block(`scaffold (${hostPkg})`, libs)
  if (plan.deps.declaredOnly?.length > 0) {
    out.push(
      `  declared, imported by no file (a peer of a library the plugin imports?): ${plan.deps.declaredOnly.join(', ')} — kept as the package's and the scaffold's`
    )
  }
  for (const a of plan.deps.ambiguous) {
    out.push(
      `  ambiguous: ${a.library} — ${a.reason}${a.ranges.length ? ` (${a.ranges.map(r => `${r.range} in ${r.from}`).join(', ')})` : ''}`
    )
  }
  out.push('')
  out.push(
    `plugin.json: uses ${Object.values(plan.manifest.uses ?? {}).reduce((n, l) => n + l.length, 0)} members of ${Object.keys(plan.manifest.uses ?? {}).length} kit modules; no hashes`
  )
  out.push(
    plan.version.now
      ? `Version: ${plan.version.was ?? '(none)'} → ${plan.version.now} (package.json, plugin.json and the surface record; --version sets another)`
      : `Version: ${plan.version.was ?? '(none)'} is not X.Y.Z: set one with --version`
  )
  if (plan.assembly.halves.length > 0) {
    out.push('Assembly (scaffold.assembly, the engine no longer imports its scaffold):')
    for (const h of plan.assembly.halves) {
      const how = h.mountInlined
        ? `${h.mount} folded in and removed`
        : h.mountRemoved
          ? `${h.mount} removed (it only re-exported)`
          : `${h.mount} kept (another file imports it)`
      out.push(
        `  ${h.file}: ${h.unit} = ${h.kind === 'server' ? 'withRoutes' : 'withPages'}(${h.engine}, …); ${how}`
      )
    }
    if (plan.assembly.declared.cli)
      out.push(`  ${plan.assembly.declared.cli}: the CLI's (unchanged)`)
    if (plan.assembly.halves.some(h => h.kind === 'server'))
      out.push(
        "  Check the mounts it moved: a router whose paths an outside specification defines (SAML, SCIM, OAuth, a protocol API) is engine, not scaffold — move it back into the package and keep it in the engine's own `mounts`"
      )
  }
  out.push('Barrels:')
  for (const b of plan.barrels) {
    out.push(
      b.before === b.after
        ? `  ${b.file}: ${b.after} (unchanged)`
        : `  ${b.file}: ${b.before}  →  ${b.after}`
    )
  }
  out.push(
    `${plan.recordFile}: ${plan.id} → anchor ${plan.surface.anchor}, package ${plan.surface.package}`
  )
  for (const rel of plan.hostPackageEdits)
    out.push(`${rel}: + "${plan.packageName}": "workspace:*"`)
  out.push('')
  if (plan.problems.length > 0) {
    out.push('Refused — nothing will be written:')
    for (const p of plan.problems) out.push(`  ${p}`)
    return `${out.join('\n')}\n`
  }
  out.push(`${plan.writes.size} file(s) to write, ${plan.deletes.length} to remove.`)
  if (!apply) {
    out.push('This is the plan; nothing was written. Run again with --apply to write it.')
  }
  out.push(
    'Then: pnpm install; pnpm --filter ' +
      plan.packageName +
      ' typecheck; settle the items left above; complete README.md (its TODO(author) lines);' +
      ` then pnpm plugin export ${plan.packageDir} (--apply writes a release.json; export refreshes it after your edits).`
  )
  out.push('Undo: git checkout -- . && git clean -fd')
  return `${out.join('\n')}\n`
}
