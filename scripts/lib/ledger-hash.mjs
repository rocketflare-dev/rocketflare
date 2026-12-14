/**
 * The ledger's hash: one canonical SHAPE per export, and twelve hex characters of a SHA-256 over
 * it (docs/plans/hybrid-kit-1-0-step-8.md §1). Kit repository only (`kitOnly`); driven by
 * `scripts/kit-ledger.mjs`, and over fixture source by `tests/kit-only/ledger-hash.test.ts`.
 *
 * **Types are hashed from their declaration nodes**; values from their declaration nodes where
 * the source writes a type, and from the checker's type, walked structurally, where it does not
 * (an inferred return, an unannotated `const`). Either way:
 *
 * - JSDoc, comments, formatting and parameter names never reach the shape;
 * - object members, union and intersection members are sorted (signatures keep their order: the
 *   order of overloads is behaviour);
 * - type parameters are numbered by position (`$0`), whatever they are called;
 * - a type EXPORTED by a repository module is written by name, `ref:Name<args>`, and never
 *   expanded: its own row carries its shape, and `refs` lists the names a row mentions;
 * - a third-party or global type is `ext:Name<args>`: a name (the lockfile is its record);
 * - anything else (a local alias, a local interface, an anonymous object) is expanded in place.
 *
 * Why the nodes for types, and for every written annotation of a value: the checker resolves a
 * registry-driven alias (`AgentKey`, `JobType`, `Database`, `AppConfig`) to the app's members and
 * drops the alias's name on the way, so the same kit source hashed under two registries would
 * differ. A written annotation names the alias; the node keeps that name.
 *
 * **What a hash cannot see**: behaviour (a default, a zod refinement, `.max()`), a third-party
 * type's own change, a referenced type's change (by design: `refs`), and whether a change is
 * compatible. A hash says "different", never "narrower".
 *
 * Code that parses TypeScript imports `typescript6` (TypeScript 7 has no JavaScript API); it is
 * loaded lazily, so the module imports with no `node_modules`.
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { kitFile } from '../../packages/kit-tools/src/repository/kit-files.mjs'

const require = createRequire(import.meta.url)

/** Bumped when the canonical shape changes meaning: every hash moves with it. */
export const SHAPE_VERSION = 1

/** Hex characters of the SHA-256 a row keeps. */
export const HASH_LENGTH = 12

/** `typescript6`, loaded on first use. */
export function loadTypeScript() {
  return require('typescript6')
}

/** The row's hash: the first `HASH_LENGTH` hex characters of SHA-256 over the shape. */
export function hashShape(shape) {
  return createHash('sha256')
    .update(`${SHAPE_VERSION}\n${shape}`)
    .digest('hex')
    .slice(0, HASH_LENGTH)
}

// ---------------------------------------------------------------- programs

/**
 * The interfaces an app fills by module augmentation, and what the FIXTURE registry puts in each
 * key instead (`--registries`). `{abs}` is the repository root; `{kit:<key>}` is the module a kit
 * key names (`kit-core/schema`), wherever its package sits, without its extension. A key the
 * fixture does not know is replaced by a one-member object, so any key an app adds is still
 * swapped.
 */
export const REGISTRY_INTERFACES = Object.freeze([
  'KitRegistry',
  'DatabaseRegistry',
  'ConfigRegistry',
])

const FIXTURE_KEYS = Object.freeze({
  units: "typeof import('{abs}/packages/kit-contracts/type-tests/kit-fixture/units').FIXTURE_UNITS",
  bindings: '{ readonly LEDGER_FIXTURE_BINDING: string }',
  emailMessage: '{ readonly ledgerFixtureMessage: true }',
  objectBucket: '{ readonly ledgerFixtureBucket: true }',
  roles: "'owner' | 'admin' | 'member' | 'support' | 'ledger-auditor'",
  schema: "typeof import('{kit:kit-core/schema}')",
  config: "import('{kit:kit-core/config}').CoreConfig & { readonly LEDGER_FIXTURE: string }",
})

/** The module that declares the registry interfaces and their aliases (`RegisteredRole`). */
const REGISTRY_KEY = 'kit-contracts/registry/registry'

/** A fixture key's type text for the repository at `repoRoot`. */
const fixtureKey = (text, repoRoot) =>
  text
    .replaceAll('{abs}', repoRoot)
    .replace(
      /\{kit:([^}]+)\}/g,
      (_, key) => `${repoRoot}/${kitFile(key, { repoRoot }).replace(/\.[cm]?[jt]sx?$/, '')}`
    )

/**
 * `text` with every augmentation of a registry interface (`declare module '…' { interface
 * KitRegistry { … } }`) given the fixture registry's members for the same keys; `units` also
 * brings a `roles` key, so the fixture registers one the app does not. Unchanged when the file
 * augments none.
 */
export function fixtureRegistrySource(ts, fileName, text, repoRoot) {
  if (!text.includes('declare module') || !REGISTRY_INTERFACES.some(n => text.includes(n))) {
    return text
  }
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const edits = []
  const visit = node => {
    if (
      ts.isInterfaceDeclaration(node) &&
      REGISTRY_INTERFACES.includes(node.name.text) &&
      ts.isModuleBlock(node.parent) &&
      ts.isModuleDeclaration(node.parent.parent) &&
      ts.isStringLiteral(node.parent.parent.name)
    ) {
      const keys = node.members.map(m => (m.name && ts.isIdentifier(m.name) ? m.name.text : null))
      if (keys.includes('units') && !keys.includes('roles')) keys.push('roles')
      const body = keys
        .filter(Boolean)
        .map(
          k =>
            `    ${k}: ${fixtureKey(FIXTURE_KEYS[k] ?? `{ readonly ledgerFixture_${k}: true }`, repoRoot)}`
        )
        .join('\n')
      edits.push({ start: node.members.pos, end: node.members.end, text: `\n${body}\n  ` })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  let out = text
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end)
  }
  return out
}

/**
 * A program over one tsconfig, plus `roots` (each package entry, so a `.d.mts` beside a script is
 * in it). `registry: 'fixture'` swaps the app's registry for the fixture's (`fixtureRegistrySource`).
 * `files` overrides or adds sources in memory (the tests' fixtures).
 */
export function createProgram(
  ts,
  { configPath, repoRoot, roots = [], registry = 'app', files, cache, skipRoot }
) {
  let options
  let rootNames
  if (configPath) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile)
    if (read.error) throw new Error(`${configPath}: ${read.error.messageText}`)
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      ts.sys,
      path.dirname(configPath),
      undefined,
      configPath
    )
    options = parsed.options
    rootNames = skipRoot ? parsed.fileNames.filter(f => !skipRoot(f)) : parsed.fileNames
  } else {
    options = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      types: [],
    }
    rootNames = []
  }
  options = { ...options, noEmit: true }
  const memory = new Map(Object.entries(files ?? {}).map(([f, t]) => [path.resolve(f), t]))
  const host = ts.createCompilerHost(options, true)
  const readText = fileName => {
    const abs = path.resolve(fileName)
    if (memory.has(abs)) return memory.get(abs)
    return ts.sys.readFile(fileName)
  }
  const baseGetSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const abs = path.resolve(fileName)
    const inMemory = memory.has(abs)
    const swap =
      registry === 'fixture' && repoRoot && !abs.includes(`${path.sep}node_modules${path.sep}`)
    if (!inMemory && !swap) {
      if (!cache) return baseGetSourceFile(fileName, languageVersion, onError, shouldCreate)
      // A file read from disk (the lib, a dependency's types) is the same in every program.
      const key = `${abs}\0${JSON.stringify(languageVersion)}`
      if (!cache.has(key)) {
        cache.set(key, baseGetSourceFile(fileName, languageVersion, onError, shouldCreate))
      }
      return cache.get(key)
    }
    const text = readText(fileName)
    if (text === undefined) return undefined
    const final = swap ? fixtureRegistrySource(ts, fileName, text, repoRoot) : text
    if (!inMemory && final === text) {
      return baseGetSourceFile(fileName, languageVersion, onError, shouldCreate)
    }
    return ts.createSourceFile(fileName, final, languageVersion, true)
  }
  const baseFileExists = host.fileExists.bind(host)
  host.fileExists = f => memory.has(path.resolve(f)) || baseFileExists(f)
  const memoryDirs = new Set([...memory.keys()].flatMap(f => ancestors(f)))
  const baseDirectoryExists = host.directoryExists?.bind(host) ?? ts.sys.directoryExists
  host.directoryExists = d => memoryDirs.has(path.resolve(d)) || baseDirectoryExists(d)
  const baseReadFile = host.readFile.bind(host)
  host.readFile = f => (memory.has(path.resolve(f)) ? memory.get(path.resolve(f)) : baseReadFile(f))
  const all = [...new Set([...rootNames, ...roots.map(r => path.resolve(r)), ...memory.keys()])]
  return ts.createProgram({ rootNames: all, options, host })
}

// ---------------------------------------------------------------- the canonical walk

const sortUnique = list => [...new Set(list)].sort()

/** Every directory above an absolute path (the in-memory files' folders exist for resolution). */
function ancestors(file) {
  const out = []
  for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) out.push(d)
  return out
}

/** Sort by each member's name key, keeping order within a name (overloads). */
function sortMembers(members) {
  return members
    .map((m, i) => ({ ...m, i }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i))
    .map(m => m.text)
}

/**
 * The hasher over one program. `isRepoFile(fileName)` says which files are the repository's (a type
 * declared there and exported is a `ref:`); default: under `repoRoot` and outside `node_modules`.
 */
export function createLedgerHasher(ts, program, { repoRoot, isRepoFile } = {}) {
  const checker = program.getTypeChecker()
  const SK = ts.SyntaxKind
  const SF = ts.SymbolFlags
  const TF = ts.TypeFlags
  const OF = ts.ObjectFlags
  const root = repoRoot ? path.resolve(repoRoot) : null
  const repoFile =
    isRepoFile ??
    (fileName => {
      const abs = path.resolve(fileName)
      return (
        (!root || abs.startsWith(`${root}${path.sep}`)) &&
        !abs.includes(`${path.sep}node_modules${path.sep}`)
      )
    })

  // -- which symbols a module exports (resolved), by file
  const exportedByFile = new Map()
  function exportedOf(sf) {
    let hit = exportedByFile.get(sf)
    if (hit) return hit
    hit = { symbols: new Set(), decls: new Set() }
    const moduleSymbol = checker.getSymbolAtLocation(sf)
    if (moduleSymbol) {
      for (const s of checker.getExportsOfModule(moduleSymbol)) {
        const t = s.flags & SF.Alias ? checker.getAliasedSymbol(s) : s
        hit.symbols.add(t)
        for (const d of t.declarations ?? []) hit.decls.add(d)
      }
    }
    exportedByFile.set(sf, hit)
    return hit
  }

  const resolveAlias = s => (s && s.flags & SF.Alias ? checker.getAliasedSymbol(s) : s)

  /** The checker's stand-in for a name it could not resolve: no declaration, no flags. */
  const isUnresolved = s => s.flags === SF.None && (s.declarations ?? []).length === 0

  /**
   * The union and literal types the repository NAMES: every exported, non-generic type alias whose
   * type is a union or a single string or number literal, by the type object (the checker interns
   * both by value). An inferred type that reaches one of them through an indexed access or an
   * instantiation has lost the alias on the way (`$type<AgentKey>()` read back out of a table's row
   * type); this gives it back, so the shape says `ref:AgentKey` rather than the app's agent keys
   * (a union under one registry, one literal under another). Two aliases of one type: the first
   * name in sort order. An alias that resolves to `never` (a registry with no agents) cannot be
   * given back: `never` is one type for every alias of it. A registry's own alias (declared in
   * the registry module, `kit-contracts/registry/registry`, `RegisteredRole`) wins over the rest: with nothing added it is the same
   * union as a fixed alias (`BuiltInRole`), under a fixture it is not, and only its name is the
   * same under both.
   */
  let namedTypes = null
  // By members, not by object: a union built with another origin (`A | B` against the same
  // members spelled once) is a different object with the same members; and a literal is keyed by
  // its regular type, not the fresh one a literal expression first gets.
  const idOf = t => (t.regularType ?? t).id
  const memberKey = t =>
    t.flags & TF.Union
      ? `U:${t.types
          .map(idOf)
          .sort((a, b) => a - b)
          .join(',')}`
      : `T:${idOf(t)}`
  // The registry module wherever its package sits; none without a repository root.
  let registryFile = null
  const registryPath = () => {
    if (registryFile === null) {
      try {
        registryFile = root ? path.join(root, kitFile(REGISTRY_KEY, { repoRoot: root })) : ''
      } catch {
        registryFile = ''
      }
    }
    return registryFile
  }
  const fromRegistry = s =>
    (s.declarations ?? []).some(d => path.resolve(d.getSourceFile().fileName) === registryPath())
  const rank = s => (fromRegistry(s) ? 0 : 1)
  function namedTypeOf(type) {
    if (!namedTypes) {
      namedTypes = new Map()
      for (const sf of program.getSourceFiles()) {
        if (program.isSourceFileDefaultLibrary(sf) || !repoFile(sf.fileName)) continue
        if (!ts.isExternalModule(sf)) continue
        for (const s of exportedOf(sf).symbols) {
          if (!(s.flags & SF.TypeAlias)) continue
          const decl = s.declarations?.find(ts.isTypeAliasDeclaration)
          if (!decl || decl.typeParameters?.length) continue
          const t = checker.getDeclaredTypeOfSymbol(s)
          if (!(t.flags & (TF.Union | TF.StringLiteral | TF.NumberLiteral))) continue
          const prev = namedTypes.get(memberKey(t))
          if (!prev || rank(s) < rank(prev) || (rank(s) === rank(prev) && s.name < prev.name)) {
            namedTypes.set(memberKey(t), s)
          }
        }
      }
    }
    return namedTypes.get(memberKey(type)) ?? null
  }

  /** A declaration inside `declare global` or a `declare module '…'` block. */
  function inAmbientBlock(node) {
    for (let n = node.parent; n; n = n.parent) {
      if (
        ts.isModuleDeclaration(n) &&
        (ts.isStringLiteral(n.name) || n.flags & ts.NodeFlags.GlobalAugmentation)
      ) {
        return true
      }
      if (ts.isModuleDeclaration(n) && n.name.text === 'global') return true
    }
    return false
  }

  /**
   * `ref` (exported by a repository module), `ext` (a third-party, lib or global declaration) or
   * `local` (to be expanded).
   */
  function classify(symbol) {
    const s = resolveAlias(symbol)
    if (!s) return 'ext'
    if (s.flags & SF.EnumMember && s.parent) return classify(s.parent)
    const decls = s.declarations ?? []
    if (decls.length === 0) return 'ext'
    const decl = decls[0]
    const sf = decl.getSourceFile()
    if (program.isSourceFileDefaultLibrary(sf) || !repoFile(sf.fileName)) return 'ext'
    if (!ts.isExternalModule(sf)) return 'ext'
    if (inAmbientBlock(decl)) return 'ext'
    const exported = exportedOf(sf)
    if (exported.symbols.has(s) || decls.some(d => exported.decls.has(d))) return 'ref'
    // A member of an exported namespace is reachable by its qualified name.
    const parent = s.parent
    if (
      parent &&
      !(
        parent.flags & SF.ValueModule &&
        parent.valueDeclaration &&
        ts.isSourceFile(parent.valueDeclaration)
      )
    ) {
      if (parent.flags & (SF.Namespace | SF.Enum) && classify(parent) === 'ref') return 'ref'
    }
    return 'local'
  }

  /** The written name: a namespace or enum member is qualified by its parents. */
  function nameOf(symbol) {
    const s = resolveAlias(symbol)
    const parts = [s.name]
    for (let p = s.parent; p; p = p.parent) {
      if (p.flags & SF.ValueModule && p.valueDeclaration && ts.isSourceFile(p.valueDeclaration))
        break
      if (p.name.startsWith('"')) break
      // A global is named alike wherever it is declared: `declare global` in a module parents it
      // to `__global`, and which declaration the checker hands back depends on the program.
      if (p.name === '__global') break
      if (!(p.flags & (SF.Namespace | SF.Enum | SF.NamespaceModule | SF.ValueModule))) break
      parts.unshift(p.name)
    }
    return parts.join('.')
  }

  // -- the walk context, one per row
  function newContext(self) {
    return {
      self,
      params: new Map(),
      next: 0,
      refs: new Set(),
      // name -> the origins (`file#name`) that name stands for in this row: two kit types may
      // share a name (`User`), so a reader resolves a ref through its origin, never its name.
      refOrigins: new Map(),
      fallbacks: [],
      expanding: new Set(),
      typeStack: [],
    }
  }

  /** Record a `ref:` name and the declaration it stands for. */
  function addRef(ctx, symbol, name = nameOf(symbol)) {
    ctx.refs.add(name)
    const origin = originOf(resolveAlias(symbol))
    if (!origin) return
    let set = ctx.refOrigins.get(name)
    if (!set) {
      set = new Set()
      ctx.refOrigins.set(name, set)
    }
    set.add(origin)
  }

  function bindParam(ctx, symbol) {
    const name = `$${ctx.next++}`
    ctx.params.set(symbol, name)
    return name
  }

  function paramName(ctx, symbol) {
    if (!symbol) return '$?'
    const hit = ctx.params.get(symbol)
    if (hit) return hit
    return bindParam(ctx, symbol)
  }

  function fallback(ctx, what, text) {
    ctx.fallbacks.push(what)
    return `?${what}:${text}`
  }

  function ref(ctx, symbol, args) {
    const name = nameOf(symbol)
    if (resolveAlias(symbol) !== ctx.self) addRef(ctx, symbol, name)
    return `ref:${name}${args.length ? `<${args.join(',')}>` : ''}`
  }

  function ext(symbol, args) {
    const name = nameOf(symbol)
    if (args.length === 1 && (name === 'Array' || name === 'ReadonlyArray')) {
      return `${name === 'ReadonlyArray' ? 'readonly ' : ''}${args[0]}[]`
    }
    return `ext:${name}${args.length ? `<${args.join(',')}>` : ''}`
  }

  // -- node mode

  function typeParamsOfNode(ctx, list) {
    if (!list || list.length === 0) return ''
    const names = list.map(tp => bindParam(ctx, checker.getSymbolAtLocation(tp.name)))
    const parts = list.map((tp, i) => {
      let out = names[i]
      if (tp.constraint) out += ` extends ${nodeType(ctx, tp.constraint)}`
      if (tp.default) out += ` = ${nodeType(ctx, tp.default)}`
      if (tp.modifiers?.some(m => m.kind === SK.ConstKeyword)) out = `const ${out}`
      return out
    })
    return `<${parts.join(',')}>`
  }

  function literalOf(node) {
    switch (node.kind) {
      case SK.StringLiteral:
      case SK.NoSubstitutionTemplateLiteral:
        return JSON.stringify(node.text)
      case SK.NumericLiteral:
        return String(Number(node.text))
      case SK.BigIntLiteral:
        return node.text
      case SK.TrueKeyword:
        return 'true'
      case SK.FalseKeyword:
        return 'false'
      case SK.NullKeyword:
        return 'null'
      case SK.PrefixUnaryExpression:
        return `${node.operator === SK.MinusToken ? '-' : '+'}${literalOf(node.operand)}`
      default:
        return null
    }
  }

  function propertyKey(ctx, name) {
    if (!name) return ''
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text
    if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text
    if (ts.isNumericLiteral(name)) return String(Number(name.text))
    if (ts.isComputedPropertyName(name)) {
      const s = checker.getSymbolAtLocation(name.expression)
      if (s) return `[${classify(s) === 'ref' ? 'ref:' : 'ext:'}${nameOf(s)}]`
      const lit = literalOf(name.expression)
      return lit ?? fallback(ctx, 'computed-key', name.getText())
    }
    return fallback(ctx, `key-${SK[name.kind]}`, name.getText())
  }

  /** The written type of a reference: ref, ext, type parameter, or the local declaration expanded. */
  function nodeReference(ctx, entityName, typeArguments) {
    const symbol = resolveAlias(checker.getSymbolAtLocation(entityName))
    if (!symbol || isUnresolved(symbol)) {
      // An unresolved name (an error in the program): written as text, and counted.
      return fallback(ctx, 'unresolved', entityName.getText())
    }
    const args = (typeArguments ?? []).map(a => nodeType(ctx, a))
    if (symbol.flags & SF.TypeParameter) return paramName(ctx, symbol)
    const where = classify(symbol)
    if (where === 'ref') return ref(ctx, symbol, args)
    if (where === 'ext') return ext(symbol, args)
    return expandLocal(ctx, symbol, args)
  }

  /** A local (unexported) type, written in place: an alias with its arguments bound. */
  function expandLocal(ctx, symbol, args) {
    if (ctx.expanding.has(symbol)) return `self:${ctx.expanding.size}`
    ctx.expanding.add(symbol)
    try {
      const decls = (symbol.declarations ?? []).filter(d => !isForeignAugmentation(d, symbol))
      const alias = decls.find(ts.isTypeAliasDeclaration)
      if (alias) {
        const saved = new Map()
        for (const [i, tp] of (alias.typeParameters ?? []).entries()) {
          const s = checker.getSymbolAtLocation(tp.name)
          saved.set(s, ctx.params.get(s))
          const bound = args[i] ?? (tp.default ? nodeType(ctx, tp.default) : 'unknown')
          ctx.params.set(s, bound)
        }
        const out = nodeType(ctx, alias.type)
        for (const [s, v] of saved) {
          if (v === undefined) ctx.params.delete(s)
          else ctx.params.set(s, v)
        }
        return out
      }
      if (decls.some(d => ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d))) {
        const first = decls.find(d => ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d))
        const saved = new Map()
        for (const [i, tp] of (first.typeParameters ?? []).entries()) {
          const s = checker.getSymbolAtLocation(tp.name)
          saved.set(s, ctx.params.get(s))
          ctx.params.set(s, args[i] ?? (tp.default ? nodeType(ctx, tp.default) : 'unknown'))
        }
        const out = decls.some(ts.isClassDeclaration)
          ? classShape(ctx, decls.find(ts.isClassDeclaration), { bindParams: false })
          : interfaceBody(ctx, decls.filter(ts.isInterfaceDeclaration))
        for (const [s, v] of saved) {
          if (v === undefined) ctx.params.delete(s)
          else ctx.params.set(s, v)
        }
        return out
      }
      if (decls.some(ts.isEnumDeclaration))
        return enumShape(ctx, decls.filter(ts.isEnumDeclaration))
      if (symbol.flags & SF.EnumMember) return `enum-member:${symbol.name}`
      // A local value used as a type position (a namespace import, `typeof x` handled elsewhere).
      return typeOfType(ctx, checker.getDeclaredTypeOfSymbol(symbol))
    } finally {
      ctx.expanding.delete(symbol)
    }
  }

  function memberOfNode(ctx, m) {
    const mods = ts.canHaveModifiers(m) ? (ts.getModifiers(m) ?? []) : []
    const has = kind => mods.some(x => x.kind === kind)
    const readonly = has(SK.ReadonlyKeyword) ? 'readonly ' : ''
    const optional = m.questionToken ? '?' : ''
    switch (m.kind) {
      case SK.PropertySignature: {
        const key = propertyKey(ctx, m.name)
        const t = m.type ? nodeType(ctx, m.type) : 'any'
        return { key, text: `${readonly}${key}${optional}:${t}` }
      }
      case SK.MethodSignature: {
        const key = propertyKey(ctx, m.name)
        return { key, text: `${key}${optional}${signatureOfNode(ctx, m)}` }
      }
      case SK.CallSignature:
        return { key: '(call)', text: `(call)${signatureOfNode(ctx, m)}` }
      case SK.ConstructSignature:
        return { key: '(new)', text: `new${signatureOfNode(ctx, m)}` }
      case SK.IndexSignature: {
        const p = m.parameters[0]
        return {
          key: '(index)',
          text: `${readonly}[${p?.type ? nodeType(ctx, p.type) : 'any'}]:${m.type ? nodeType(ctx, m.type) : 'any'}`,
        }
      }
      case SK.GetAccessor: {
        const key = propertyKey(ctx, m.name)
        return { key, text: `get ${key}:${m.type ? nodeType(ctx, m.type) : returnOfDecl(ctx, m)}` }
      }
      case SK.SetAccessor: {
        const key = propertyKey(ctx, m.name)
        const p = m.parameters[0]
        return { key, text: `set ${key}:${p?.type ? nodeType(ctx, p.type) : 'any'}` }
      }
      default:
        return { key: `?${SK[m.kind]}`, text: fallback(ctx, `member-${SK[m.kind]}`, m.getText()) }
    }
  }

  function typeLiteral(ctx, members) {
    return `{${sortMembers(members.map(m => memberOfNode(ctx, m))).join(';')}}`
  }

  /** The parameters and return of a signature declaration, names dropped. */
  function signatureOfNode(ctx, decl) {
    const tps = typeParamsOfNode(ctx, decl.typeParameters)
    const params = decl.parameters.map(p => {
      if (ts.isIdentifier(p.name) && p.name.text === 'this') {
        return `this:${p.type ? nodeType(ctx, p.type) : 'any'}`
      }
      const rest = p.dotDotDotToken ? '...' : ''
      const optional = p.questionToken || p.initializer ? '?' : ''
      let t
      if (p.type) t = nodeType(ctx, p.type)
      else t = typeOfType(ctx, checker.getTypeAtLocation(p))
      return `${rest}${optional}${t}`
    })
    let ret
    if (decl.type) {
      ret = ts.isTypePredicateNode(decl.type)
        ? predicateOfNode(ctx, decl, decl.type)
        : nodeType(ctx, decl.type)
    } else if (decl.kind === SK.Constructor || decl.kind === SK.SetAccessor) {
      ret = 'void'
    } else {
      ret = returnOfDecl(ctx, decl)
    }
    return `${tps}(${params.join(',')})=>${ret}`
  }

  function predicateOfNode(ctx, decl, node) {
    const asserts = node.assertsModifier ? 'asserts ' : ''
    let target = 'this'
    if (ts.isIdentifier(node.parameterName)) {
      const index = decl.parameters.findIndex(
        p => ts.isIdentifier(p.name) && p.name.text === node.parameterName.text
      )
      target = `#${index}`
    }
    return `${asserts}${target}${node.type ? ` is ${nodeType(ctx, node.type)}` : ''}`
  }

  /** An inferred return: the checker's, walked. */
  function returnOfDecl(ctx, decl) {
    const signature = checker.getSignatureFromDeclaration(decl)
    if (!signature) return fallback(ctx, 'no-signature', SK[decl.kind])
    return returnOfSignature(ctx, signature)
  }

  function returnOfSignature(ctx, signature) {
    const predicate = checker.getTypePredicateOfSignature(signature)
    if (predicate) {
      const asserts =
        predicate.kind === ts.TypePredicateKind.AssertsIdentifier ||
        predicate.kind === ts.TypePredicateKind.AssertsThis
          ? 'asserts '
          : ''
      const target =
        predicate.kind === ts.TypePredicateKind.This ||
        predicate.kind === ts.TypePredicateKind.AssertsThis
          ? 'this'
          : `#${predicate.parameterIndex}`
      return `${asserts}${target}${predicate.type ? ` is ${typeOfType(ctx, predicate.type)}` : ''}`
    }
    return typeOfType(ctx, checker.getReturnTypeOfSignature(signature))
  }

  function templateOfNode(ctx, node) {
    let out = JSON.stringify(node.head.text)
    for (const span of node.templateSpans) {
      out += `\${${nodeType(ctx, span.type)}}${JSON.stringify(span.literal.text)}`
    }
    return `tpl(${out})`
  }

  function typeQuery(ctx, exprName, typeArguments) {
    const symbol = resolveAlias(checker.getSymbolAtLocation(exprName))
    const args = (typeArguments ?? []).map(a => nodeType(ctx, a))
    const suffix = args.length ? `<${args.join(',')}>` : ''
    if (!symbol) return fallback(ctx, 'unresolved-typeof', exprName.getText())
    const where = classify(symbol)
    if (
      symbol.flags & SF.ValueModule &&
      symbol.valueDeclaration &&
      ts.isSourceFile(symbol.valueDeclaration)
    ) {
      return moduleShape(ctx, symbol)
    }
    if (where === 'ref') {
      if (symbol !== ctx.self) addRef(ctx, symbol)
      return `typeof:ref:${nameOf(symbol)}${suffix}`
    }
    if (where === 'ext') return `typeof:ext:${nameOf(symbol)}${suffix}`
    return `${typeOfType(ctx, checker.getTypeOfSymbol(symbol))}${suffix}`
  }

  /** A module's namespace: each export by name, as a reference (never its whole shape). */
  function moduleShape(ctx, moduleSymbol) {
    // An ambient `declare module 'x'` (a dependency's types) declares a module with no source file
    // of its own: its declaration's file is the one that holds it.
    const sf = moduleSymbol.valueDeclaration
    const file = sf?.getSourceFile?.().fileName
    if (sf && (!file || !repoFile(file))) return `ext:module`
    const parts = []
    for (const s of checker.getExportsOfModule(moduleSymbol)) {
      const t = resolveAlias(s)
      const where = classify(t)
      const value =
        t.flags & SF.Value ? `typeof:${where === 'ref' ? 'ref' : 'ext'}:${nameOf(t)}` : ''
      const type =
        t.flags & SF.Type && !(t.flags & SF.Value)
          ? `${where === 'ref' ? 'ref' : 'ext'}:${nameOf(t)}`
          : ''
      if (where === 'ref') addRef(ctx, t)
      parts.push(`${s.name}=${[value, type].filter(Boolean).join('&') || `${where}:${nameOf(t)}`}`)
    }
    return `module{${parts.sort().join(';')}}`
  }

  function nodeType(ctx, node) {
    if (!node) return 'any'
    switch (node.kind) {
      case SK.AnyKeyword:
        return 'any'
      case SK.UnknownKeyword:
        return 'unknown'
      case SK.StringKeyword:
        return 'string'
      case SK.NumberKeyword:
        return 'number'
      case SK.BooleanKeyword:
        return 'boolean'
      case SK.BigIntKeyword:
        return 'bigint'
      case SK.SymbolKeyword:
        return 'symbol'
      case SK.ObjectKeyword:
        return 'object'
      case SK.NeverKeyword:
        return 'never'
      case SK.VoidKeyword:
        return 'void'
      case SK.UndefinedKeyword:
        return 'undefined'
      case SK.NullKeyword:
        return 'null'
      case SK.IntrinsicKeyword:
        return 'intrinsic'
      case SK.ThisType:
        return 'this'
      case SK.ParenthesizedType:
        return nodeType(ctx, node.type)
      case SK.TypeReference:
        return nodeReference(ctx, node.typeName, node.typeArguments)
      case SK.ExpressionWithTypeArguments:
        return nodeReference(ctx, node.expression, node.typeArguments)
      case SK.TypeLiteral:
        return typeLiteral(ctx, node.members)
      case SK.ArrayType:
        return `${nodeType(ctx, node.elementType)}[]`
      case SK.TupleType:
        return `[${node.elements.map(e => nodeType(ctx, e)).join(',')}]`
      case SK.NamedTupleMember:
        return `${node.dotDotDotToken ? '...' : ''}${nodeType(ctx, node.type)}${node.questionToken ? '?' : ''}`
      case SK.OptionalType:
        return `${nodeType(ctx, node.type)}?`
      case SK.RestType:
        return `...${nodeType(ctx, node.type)}`
      case SK.UnionType: {
        const parts = sortUnique(node.types.map(t => nodeType(ctx, t)))
        return parts.length === 1 ? parts[0] : `(${parts.join('|')})`
      }
      case SK.IntersectionType: {
        const parts = sortUnique(node.types.map(t => nodeType(ctx, t)))
        return parts.length === 1 ? parts[0] : `(${parts.join('&')})`
      }
      case SK.FunctionType:
        return `fn${signatureOfNode(ctx, node)}`
      case SK.ConstructorType: {
        const abstract = node.modifiers?.some(m => m.kind === SK.AbstractKeyword) ? 'abstract ' : ''
        return `${abstract}new${signatureOfNode(ctx, node)}`
      }
      case SK.TypeOperator: {
        const op =
          node.operator === SK.KeyOfKeyword
            ? 'keyof'
            : node.operator === SK.UniqueKeyword
              ? 'unique'
              : 'readonly'
        return `${op} ${nodeType(ctx, node.type)}`
      }
      case SK.IndexedAccessType:
        return `${nodeType(ctx, node.objectType)}[${nodeType(ctx, node.indexType)}]`
      case SK.ConditionalType: {
        const check = nodeType(ctx, node.checkType)
        const ext = nodeType(ctx, node.extendsType)
        return `(${check} extends ${ext} ? ${nodeType(ctx, node.trueType)} : ${nodeType(ctx, node.falseType)})`
      }
      case SK.InferType: {
        const tp = node.typeParameter
        const name = bindParam(ctx, checker.getSymbolAtLocation(tp.name))
        return `infer ${name}${tp.constraint ? ` extends ${nodeType(ctx, tp.constraint)}` : ''}`
      }
      case SK.MappedType: {
        const tp = node.typeParameter
        const name = bindParam(ctx, checker.getSymbolAtLocation(tp.name))
        const ro = node.readonlyToken
          ? node.readonlyToken.kind === SK.MinusToken
            ? '-readonly '
            : 'readonly '
          : ''
        const opt = node.questionToken
          ? node.questionToken.kind === SK.MinusToken
            ? '-?'
            : '?'
          : ''
        const as = node.nameType ? ` as ${nodeType(ctx, node.nameType)}` : ''
        const members = node.members?.length ? `;${typeLiteral(ctx, node.members)}` : ''
        return `{${ro}[${name} in ${nodeType(ctx, tp.constraint)}${as}]${opt}:${nodeType(ctx, node.type)}${members}}`
      }
      case SK.LiteralType: {
        const lit = literalOf(node.literal)
        return lit ?? fallback(ctx, 'literal', node.getText())
      }
      case SK.TemplateLiteralType:
        return templateOfNode(ctx, node)
      case SK.TypeQuery:
        return typeQuery(ctx, node.exprName, node.typeArguments)
      case SK.ImportType: {
        if (node.qualifier) {
          if (node.isTypeOf) return typeQuery(ctx, node.qualifier, node.typeArguments)
          return nodeReference(ctx, node.qualifier, node.typeArguments)
        }
        const type = checker.getTypeFromTypeNode(node)
        if (type.symbol) return moduleShape(ctx, type.symbol)
        return fallback(ctx, 'import-type', node.getText())
      }
      case SK.TypePredicate:
        return fallback(ctx, 'predicate', node.getText())
      default:
        return fallback(ctx, SK[node.kind], typeToText(checker.getTypeFromTypeNode(node)))
    }
  }

  function typeToText(type) {
    return checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation)
  }

  // -- checker mode

  const PRIMITIVES = [
    [TF.Any, 'any'],
    [TF.Unknown, 'unknown'],
    [TF.String, 'string'],
    [TF.Number, 'number'],
    [TF.BigInt, 'bigint'],
    [TF.Boolean, 'boolean'],
    [TF.ESSymbol, 'symbol'],
    [TF.Void, 'void'],
    [TF.Undefined, 'undefined'],
    [TF.Null, 'null'],
    [TF.Never, 'never'],
    [TF.NonPrimitive, 'object'],
  ]

  function isPrivate(symbol) {
    if (symbol.escapedName?.startsWith?.('__#')) return true
    const d = symbol.valueDeclaration ?? symbol.declarations?.[0]
    if (!d) return false
    if (d.name && ts.isPrivateIdentifier(d.name)) return true
    return (ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Private) !== 0
  }

  function isReadonlySymbol(symbol) {
    if (((symbol.links?.checkFlags ?? 0) | (symbol.checkFlags ?? 0)) & 8) return true
    const d = symbol.valueDeclaration ?? symbol.declarations?.[0]
    if (!d) return false
    if (
      ts.canHaveModifiers(d) &&
      (ts.getModifiers(d) ?? []).some(m => m.kind === SK.ReadonlyKeyword)
    ) {
      return true
    }
    if (symbol.flags & SF.GetAccessor && !(symbol.flags & SF.SetAccessor)) return true
    if (ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const) return true
    return false
  }

  function signatureOfChecker(ctx, signature, prefix = '') {
    const decl = signature.declaration
    // A signature declared in the source and not an instantiation: its written annotations.
    if (decl && !signature.target && !signature.mapper && signatureNodeKinds.has(decl.kind)) {
      return `${prefix}${signatureOfNode(ctx, decl)}`
    }
    const tps = (signature.typeParameters ?? []).map(tp => {
      const name = bindParam(ctx, tp.symbol)
      const c = tp.getConstraint?.()
      const d = tp.getDefault?.()
      return `${name}${c ? ` extends ${typeOfType(ctx, c)}` : ''}${d ? ` = ${typeOfType(ctx, d)}` : ''}`
    })
    const params = []
    if (signature.thisParameter) {
      params.push(`this:${typeOfType(ctx, checker.getTypeOfSymbol(signature.thisParameter))}`)
    }
    for (const p of signature.parameters) {
      const d = p.valueDeclaration
      const rest = d && ts.isParameter(d) && d.dotDotDotToken ? '...' : ''
      const optional =
        d &&
        ts.isParameter(d) &&
        (d.questionToken || d.initializer || checker.isOptionalParameter(d))
          ? '?'
          : ''
      params.push(`${rest}${optional}${typeOfType(ctx, checker.getTypeOfSymbol(p))}`)
    }
    const tp = tps.length ? `<${tps.join(',')}>` : ''
    return `${prefix}${tp}(${params.join(',')})=>${returnOfSignature(ctx, signature)}`
  }

  const signatureNodeKinds = new Set([
    SK.FunctionDeclaration,
    SK.MethodDeclaration,
    SK.MethodSignature,
    SK.ArrowFunction,
    SK.FunctionExpression,
    SK.FunctionType,
    SK.CallSignature,
    SK.ConstructSignature,
    SK.ConstructorType,
    SK.Constructor,
  ])

  function structural(ctx, type) {
    const members = []
    for (const p of checker.getPropertiesOfType(type)) {
      if (isPrivate(p)) continue
      const optional = p.flags & SF.Optional ? '?' : ''
      const readonly = isReadonlySymbol(p) ? 'readonly ' : ''
      const key = p.name.startsWith('__@') ? `[${p.name}]` : p.name
      members.push({
        key,
        text: `${readonly}${key}${optional}:${typeOfType(ctx, checker.getTypeOfSymbol(p))}`,
      })
    }
    for (const s of checker.getSignaturesOfType(type, ts.SignatureKind.Call)) {
      members.push({ key: '(call)', text: signatureOfChecker(ctx, s, '(call)') })
    }
    for (const s of checker.getSignaturesOfType(type, ts.SignatureKind.Construct)) {
      members.push({ key: '(new)', text: signatureOfChecker(ctx, s, 'new') })
    }
    for (const info of checker.getIndexInfosOfType(type)) {
      members.push({
        key: '(index)',
        text: `${info.isReadonly ? 'readonly ' : ''}[${typeOfType(ctx, info.keyType)}]:${typeOfType(ctx, info.type)}`,
      })
    }
    // A bare function type reads as one, not as an object holding a call signature.
    if (members.length === 1 && members[0].key === '(call)')
      return `fn${members[0].text.slice('(call)'.length)}`
    return `{${sortMembers(members).join(';')}}`
  }

  /** A named object type: ref, ext, or (local) its structure. */
  function namedObject(ctx, type, symbol, args) {
    const where = classify(symbol)
    if (where === 'ref')
      return ref(
        ctx,
        symbol,
        args.map(a => typeOfType(ctx, a))
      )
    if (where === 'ext')
      return ext(
        symbol,
        args.map(a => typeOfType(ctx, a))
      )
    return structural(ctx, type)
  }

  function typeOfType(ctx, type) {
    if (!type) return 'any'
    const depth = ctx.typeStack.indexOf(type)
    if (depth >= 0) return `cycle:${ctx.typeStack.length - depth}`
    ctx.typeStack.push(type)
    try {
      return typeOfTypeInner(ctx, type)
    } finally {
      ctx.typeStack.pop()
    }
  }

  function typeOfTypeInner(ctx, type) {
    const f = type.flags
    if (f & TF.TypeParameter) {
      if (type.isThisType) return 'this'
      return paramName(ctx, type.symbol)
    }
    // A union a registry's alias names (`RegisteredRole`) is written by that name, whatever alias
    // the checker kept on it: an app's registration spells it through its own (`RoleKeyFrom<…>`).
    if (f & TF.Union) {
      const named = namedTypeOf(type)
      if (named && fromRegistry(named)) return ref(ctx, named, [])
    }
    const alias = type.aliasSymbol
    if (alias) {
      const where = classify(alias)
      const args = (type.aliasTypeArguments ?? []).map(a => typeOfType(ctx, a))
      if (where === 'ref') return ref(ctx, alias, args)
      if (where === 'ext') return ext(alias, args)
    }
    if (f & TF.EnumLiteral && type.symbol && !(f & TF.Union)) {
      const where = classify(type.symbol)
      if (where !== 'local') return `${where}:${nameOf(type.symbol)}`
    }
    if (f & (TF.StringLiteral | TF.NumberLiteral)) {
      const named = namedTypeOf(type)
      if (named && named !== ctx.self) return ref(ctx, named, [])
    }
    if (f & TF.StringLiteral) return JSON.stringify(type.value)
    if (f & TF.NumberLiteral) return String(type.value)
    if (f & TF.BigIntLiteral) return `${type.value.negative ? '-' : ''}${type.value.base10Value}n`
    if (f & TF.BooleanLiteral) return type.intrinsicName
    if (f & TF.UniqueESSymbol) {
      const s = type.symbol
      return `unique symbol:${s ? `${classify(s)}:${nameOf(s)}` : '?'}`
    }
    // The type of something the checker could not resolve: never silently `any`.
    if (f & TF.Any && type.intrinsicName === 'error') return fallback(ctx, 'error-type', 'any')
    for (const [flag, name] of PRIMITIVES) if (f & flag && !(f & TF.Union)) return name
    if (f & TF.Union) {
      const named = namedTypeOf(type)
      if (named && named !== ctx.self) return ref(ctx, named, [])
      if (f & TF.EnumLiteral && type.symbol && classify(type.symbol) !== 'local') {
        return `${classify(type.symbol)}:${nameOf(type.symbol)}`
      }
      let parts = type.types.map(t => typeOfType(ctx, t))
      if (parts.includes('true') && parts.includes('false')) {
        parts = parts.filter(p => p !== 'true' && p !== 'false').concat('boolean')
      }
      parts = sortUnique(parts)
      return parts.length === 1 ? parts[0] : `(${parts.join('|')})`
    }
    if (f & TF.Intersection) {
      const parts = sortUnique(type.types.map(t => typeOfType(ctx, t)))
      return parts.length === 1 ? parts[0] : `(${parts.join('&')})`
    }
    if (f & TF.Index) return `keyof ${typeOfType(ctx, type.type)}`
    if (f & TF.IndexedAccess) {
      return `${typeOfType(ctx, type.objectType)}[${typeOfType(ctx, type.indexType)}]`
    }
    if (f & TF.Conditional) {
      const node = type.root?.node
      if (node) {
        return `(${typeOfType(ctx, type.checkType)} extends ${typeOfType(ctx, type.extendsType)} ? ${nodeType(ctx, node.trueType)} : ${nodeType(ctx, node.falseType)})`
      }
      return fallback(ctx, 'conditional', typeToText(type))
    }
    if (f & TF.Substitution) return typeOfType(ctx, type.baseType)
    if (f & TF.TemplateLiteral) {
      let out = JSON.stringify(type.texts[0])
      type.types.forEach((t, i) => {
        out += `\${${typeOfType(ctx, t)}}${JSON.stringify(type.texts[i + 1])}`
      })
      return `tpl(${out})`
    }
    if (f & TF.StringMapping) {
      return `ext:${type.symbol?.name ?? 'StringMapping'}<${typeOfType(ctx, type.type)}>`
    }
    if (f & TF.Object) {
      const of = type.objectFlags
      if (of & OF.Reference) {
        const target = type.target
        const args = checker.getTypeArguments(type)
        if (target.objectFlags & OF.Tuple) {
          const flags = target.elementFlags ?? []
          const parts = args.map((a, i) => {
            const t = typeOfType(ctx, a)
            const ef = flags[i] ?? 1
            if (ef & ts.ElementFlags.Rest) return `...${t}[]`
            if (ef & ts.ElementFlags.Variadic) return `...${t}`
            if (ef & ts.ElementFlags.Optional) return `${t}?`
            return t
          })
          return `${target.readonly ? 'readonly ' : ''}[${parts.join(',')}]`
        }
        if (target.symbol) return namedObject(ctx, type, target.symbol, args)
      }
      if (of & (OF.Class | OF.Interface) && type.symbol)
        return namedObject(ctx, type, type.symbol, [])
      const symbol = type.symbol
      if (
        symbol &&
        symbol !== ctx.self &&
        symbol.flags & (SF.Function | SF.Class | SF.Enum | SF.ValueModule)
      ) {
        if (
          symbol.flags & SF.ValueModule &&
          symbol.valueDeclaration &&
          ts.isSourceFile(symbol.valueDeclaration)
        ) {
          return moduleShape(ctx, symbol)
        }
        const where = classify(symbol)
        if (where === 'ref') {
          addRef(ctx, symbol)
          return `typeof:ref:${nameOf(symbol)}`
        }
        if (where === 'ext') return `typeof:ext:${nameOf(symbol)}`
      }
      if (of & OF.Mapped && checker.getPropertiesOfType(type).length === 0 && type.declaration) {
        return `mapped:${nodeType(ctx, type.declaration)}`
      }
      return structural(ctx, type)
    }
    return fallback(ctx, `flags-${f}`, typeToText(type))
  }

  // -- declarations (rows)

  /** A declaration added to an interface by another file's `declare module` block. */
  function isForeignAugmentation(decl, symbol) {
    const primary =
      (symbol.declarations ?? []).find(d => !inAmbientBlock(d)) ?? symbol.declarations?.[0]
    return (
      decl !== primary && inAmbientBlock(decl) && decl.getSourceFile() !== primary?.getSourceFile()
    )
  }

  function interfaceBody(ctx, decls) {
    const heritage = []
    const members = []
    for (const d of decls) {
      for (const clause of d.heritageClauses ?? []) {
        for (const t of clause.types) heritage.push(nodeType(ctx, t))
      }
      for (const m of d.members) members.push(memberOfNode(ctx, m))
    }
    const ext = heritage.length ? ` extends ${sortUnique(heritage).join(',')}` : ''
    return `interface${ext}{${sortMembers(members).join(';')}}`
  }

  function interfaceShape(ctx, symbol) {
    const decls = (symbol.declarations ?? [])
      .filter(ts.isInterfaceDeclaration)
      .filter(d => !isForeignAugmentation(d, symbol))
    const tps = typeParamsOfNode(ctx, decls[0]?.typeParameters)
    return `${tps}${interfaceBody(ctx, decls)}`
  }

  function aliasShape(ctx, decl) {
    const tps = typeParamsOfNode(ctx, decl.typeParameters)
    return `type${tps}=${nodeType(ctx, decl.type)}`
  }

  function enumShape(ctx, decls) {
    const constant = decls.some(d =>
      (ts.getModifiers(d) ?? []).some(m => m.kind === SK.ConstKeyword)
    )
    const members = []
    for (const d of decls) {
      for (const m of d.members) {
        const v = checker.getConstantValue(m)
        members.push(`${propertyKey(ctx, m.name)}=${v === undefined ? '?' : JSON.stringify(v)}`)
      }
    }
    return `${constant ? 'const ' : ''}enum{${members.sort().join(';')}}`
  }

  function classShape(ctx, decl, { bindParams = true } = {}) {
    const tps = bindParams ? typeParamsOfNode(ctx, decl.typeParameters) : ''
    const mods = ts.getModifiers(decl) ?? []
    const abstract = mods.some(m => m.kind === SK.AbstractKeyword) ? 'abstract ' : ''
    const heritage = []
    for (const clause of decl.heritageClauses ?? []) {
      const word = clause.token === SK.ExtendsKeyword ? 'extends' : 'implements'
      for (const t of clause.types) heritage.push(`${word} ${nodeType(ctx, t)}`)
    }
    const members = []
    for (const m of decl.members) {
      const flags = ts.canHaveModifiers(m) ? ts.getCombinedModifierFlags(m) : 0
      if (flags & ts.ModifierFlags.Private) continue
      if (m.name && ts.isPrivateIdentifier(m.name)) continue
      if (ts.isClassStaticBlockDeclaration(m) || ts.isSemicolonClassElement(m)) continue
      const words = [
        flags & ts.ModifierFlags.Static ? 'static' : '',
        flags & ts.ModifierFlags.Protected ? 'protected' : '',
        flags & ts.ModifierFlags.Abstract ? 'abstract' : '',
        flags & ts.ModifierFlags.Readonly ? 'readonly' : '',
      ]
        .filter(Boolean)
        .map(w => `${w} `)
        .join('')
      if (ts.isConstructorDeclaration(m)) {
        // Overloads are the signatures callers see; the implementation's is hidden by them.
        const overloads = decl.members.filter(x => ts.isConstructorDeclaration(x) && !x.body)
        if (overloads.length > 0 && m.body) continue
        members.push({
          key: '(constructor)',
          text: `${words}constructor${signatureOfNode(ctx, m)}`,
        })
        for (const p of m.parameters) {
          const pf = ts.getCombinedModifierFlags(p)
          if (
            !(
              pf &
              (ts.ModifierFlags.Public | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly)
            )
          )
            continue
          if (pf & ts.ModifierFlags.Private) continue
          const key = propertyKey(ctx, p.name)
          const w = `${pf & ts.ModifierFlags.Protected ? 'protected ' : ''}${pf & ts.ModifierFlags.Readonly ? 'readonly ' : ''}`
          const t = p.type ? nodeType(ctx, p.type) : typeOfType(ctx, checker.getTypeAtLocation(p))
          members.push({ key, text: `${w}${key}${p.questionToken ? '?' : ''}:${t}` })
        }
        continue
      }
      if (ts.isMethodDeclaration(m)) {
        const key = propertyKey(ctx, m.name)
        const sameName = decl.members.filter(
          x => ts.isMethodDeclaration(x) && propertyKey(ctx, x.name) === key && !x.body
        )
        if (sameName.length > 0 && m.body) continue
        members.push({
          key,
          text: `${words}${key}${m.questionToken ? '?' : ''}${signatureOfNode(ctx, m)}`,
        })
        continue
      }
      if (ts.isPropertyDeclaration(m)) {
        const key = propertyKey(ctx, m.name)
        const t = m.type ? nodeType(ctx, m.type) : typeOfType(ctx, checker.getTypeAtLocation(m))
        members.push({ key, text: `${words}${key}${m.questionToken ? '?' : ''}:${t}` })
        continue
      }
      if (
        ts.isGetAccessorDeclaration(m) ||
        ts.isSetAccessorDeclaration(m) ||
        ts.isIndexSignatureDeclaration(m)
      ) {
        const one = memberOfNode(ctx, m)
        members.push({ key: one.key, text: `${words}${one.text}` })
        continue
      }
      members.push({ key: '?', text: fallback(ctx, `class-${SK[m.kind]}`, m.getText()) })
    }
    const h = heritage.length ? ` ${heritage.sort().join(' ')}` : ''
    return `${abstract}class${tps}${h}{${sortMembers(members).join(';')}}`
  }

  function functionShape(ctx, symbol) {
    const decls = (symbol.declarations ?? []).filter(ts.isFunctionDeclaration)
    const overloads = decls.filter(d => !d.body)
    const shown = overloads.length > 0 ? overloads : decls
    // Each overload numbers its own type parameters from zero.
    return shown
      .map(d => {
        const saved = ctx.next
        ctx.next = 0
        const s = `fn${signatureOfNode(ctx, d)}`
        ctx.next = Math.max(saved, ctx.next)
        return s
      })
      .join(' & ')
  }

  function variableShape(ctx, symbol, decl) {
    const list = decl.parent
    const word =
      list.flags & ts.NodeFlags.Const ? 'const' : list.flags & ts.NodeFlags.Let ? 'let' : 'var'
    if (decl.type) return `${word} ${nodeType(ctx, decl.type)}`
    let init = decl.initializer
    while (init && (ts.isParenthesizedExpression(init) || ts.isSatisfiesExpression(init))) {
      init = init.expression
    }
    if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
      return `${word} fn${signatureOfNode(ctx, init)}`
    }
    if (init && ts.isAsExpression(init) && !ts.isConstTypeReference(init.type)) {
      return `${word} ${nodeType(ctx, init.type)}`
    }
    return `${word} ${typeOfType(ctx, checker.getTypeOfSymbol(symbol))}`
  }

  /** The kind a row reports. */
  function kindOf(symbol) {
    const f = symbol.flags
    const value =
      f & SF.Class
        ? 'class'
        : f & SF.Function
          ? 'function'
          : f & SF.Enum
            ? 'enum'
            : f & SF.Variable
              ? 'const'
              : f & SF.ValueModule
                ? 'namespace'
                : null
    const type = f & SF.Interface ? 'interface' : f & SF.TypeAlias ? 'type' : null
    if (f & SF.Class || f & SF.Enum) return value
    if (value && type) return `${value}+${type}`
    return value ?? type ?? (f & SF.Namespace ? 'namespace' : 'value')
  }

  /** The canonical shape of one exported symbol (already resolved past aliases). */
  function shapeOf(ctx, symbol) {
    const f = symbol.flags
    const decls = symbol.declarations ?? []
    const parts = []
    if (f & SF.Class) {
      const d = decls.find(ts.isClassDeclaration) ?? decls.find(ts.isClassExpression)
      parts.push(d ? classShape(ctx, d) : typeOfType(ctx, checker.getTypeOfSymbol(symbol)))
      if (f & SF.Interface) parts.push(interfaceShape(ctx, symbol))
      return parts.join(' & ')
    }
    if (f & SF.Enum) return enumShape(ctx, decls.filter(ts.isEnumDeclaration))
    if (f & SF.Function) {
      parts.push(functionShape(ctx, symbol))
    } else if (f & SF.Variable) {
      const d = decls.find(ts.isVariableDeclaration)
      parts.push(
        d ? variableShape(ctx, symbol, d) : typeOfType(ctx, checker.getTypeOfSymbol(symbol))
      )
    } else if (f & SF.ValueModule) {
      const sfDecl = decls.find(ts.isSourceFile)
      parts.push(
        sfDecl
          ? moduleShape(ctx, symbol)
          : `namespace${typeOfType(ctx, checker.getTypeOfSymbol(symbol))}`
      )
    }
    if (f & SF.Interface) parts.push(interfaceShape(ctx, symbol))
    if (f & SF.TypeAlias) {
      const d = decls.find(ts.isTypeAliasDeclaration)
      parts.push(d ? aliasShape(ctx, d) : fallback(ctx, 'alias', symbol.name))
    }
    if (parts.length === 0) {
      if (f & SF.Namespace)
        return `namespace{${checker
          .getExportsOfModule(symbol)
          .map(s => s.name)
          .sort()
          .join(';')}}`
      return fallback(ctx, `symbol-${f}`, symbol.name)
    }
    return parts.join(' & ')
  }

  /**
   * Where the export is declared, `<file>#<name>` (repo-relative when `repoRoot` is given): one
   * symbol re-exported under several entries has one origin. Never written to a ledger file (a
   * file moves); it lets a reader match a name imported through any entry to its rows.
   */
  function originOf(target) {
    const decl = target?.declarations?.[0]
    if (!decl) return null
    const file = decl.getSourceFile().fileName
    return `${root ? path.relative(root, file).split(path.sep).join('/') : file}#${target.name}`
  }

  /**
   * `{ use }` from a `@deprecated` tag on the export or its declaration, or null. The tag's
   * text names a replacement only when it OPENS with `Use X.` (`Use \`X\`.`, `Use {@link X}.`):
   * anything else is a deprecation with no replacement. WHEN it was deprecated is not read from
   * the text: it is the first released ledger that carries the row deprecated, which
   * `kit-ledger --diff` derives from the release tags (`scripts/lib/ledger-diff.mjs`).
   */
  function deprecationOf(exportSymbol, target) {
    const nodes = [...(exportSymbol.declarations ?? []), ...(target.declarations ?? [])]
    for (const node of nodes) {
      let holder = ts.isVariableDeclaration(node) ? node.parent.parent : node
      // `/** @deprecated */ export { a as b } from '…'`: the tag sits on the statement, and is the
      // name's only when the statement exports that one name.
      if (ts.isExportSpecifier(node)) {
        const statement = node.parent.parent
        holder = node.parent.elements.length === 1 ? statement : node
      }
      const tag = ts.getJSDocDeprecatedTag(holder) ?? ts.getJSDocDeprecatedTag(node)
      if (!tag) continue
      return { use: useOf(tag) }
    }
    return null
  }

  /** The replacement a `@deprecated` tag's text opens with (`Use X.`), or null. */
  function useOf(tag) {
    const text = (ts.getTextOfJSDocComment(tag.comment) ?? '').trim()
    return /^Use\s+(?:\{@link\s+)?`?([A-Za-z_$][\w$.]*(?:\(\))?)/.exec(text)?.[1] ?? null
  }

  /**
   * The members of a row's type that carry `@deprecated`, `[{ member, use, overload? }]` sorted
   * by member, or null. A hash cannot see a tag, and a deprecated member (an optional field kept
   * for old callers) is the commonest deprecation the kit has. Only members declared in the
   * repository's own source (never a `.d.ts`: the platform's generated types carry their own);
   * `overload: true` when only some of a method's signatures are deprecated.
   */
  function deprecatedMembersOf(target, kind) {
    if (kind === 'function' || kind === 'external') return null
    const declared =
      target.flags & (SF.Interface | SF.TypeAlias | SF.Class) && !(target.flags & SF.Variable)
    const type = declared
      ? checker.getDeclaredTypeOfSymbol(target)
      : checker.getTypeOfSymbol(target)
    if (!type || !(type.flags & (TF.Object | TF.Intersection))) return null
    const out = []
    for (const prop of checker.getPropertiesOfType(type)) {
      const decls = (prop.declarations ?? []).flatMap(d => {
        if (!ts.isShorthandPropertyAssignment(d)) return [d]
        const value = checker.getShorthandAssignmentValueSymbol(d)
        return value?.declarations?.length ? value.declarations : [d]
      })
      // A signature, not an implementation: `function f(a): X; function f(b): Y; function f(x) {}`.
      const own = decls.filter(d => {
        const file = d.getSourceFile().fileName
        if (!repoFile(file) || file.endsWith('.d.ts')) return false
        return !(ts.isFunctionLike(d) && d.body && decls.filter(ts.isFunctionLike).length > 1)
      })
      const tagged = own.map(d => ts.getJSDocDeprecatedTag(d)).filter(Boolean)
      if (tagged.length === 0) continue
      out.push({
        member: prop.name,
        use: useOf(tagged[0]),
        ...(tagged.length < own.length ? { overload: true } : {}),
      })
    }
    out.sort((a, b) => (a.member < b.member ? -1 : a.member > b.member ? 1 : 0))
    return out.length > 0 ? out : null
  }

  /**
   * Every export of the module in `file` (absolute or repo-relative to `repoRoot`) as
   * `[{ name, kind, shape, hash, refs, deprecated, fallbacks }]`, sorted by name.
   */
  function exportsOf(file) {
    const abs = path.resolve(root ?? '', file)
    const sf = program.getSourceFile(abs)
    if (!sf) throw new Error(`${file}: not in the program`)
    const moduleSymbol = checker.getSymbolAtLocation(sf)
    if (!moduleSymbol) return []
    const rows = []
    for (const exportSymbol of checker.getExportsOfModule(moduleSymbol)) {
      const target = resolveAlias(exportSymbol)
      const ctx = newContext(target)
      let shape
      let kind
      if (!target || target.flags & SF.Alias || (target.declarations ?? []).length === 0) {
        shape = `ext:${exportSymbol.name}`
        kind = 'external'
      } else if (classify(target) === 'ext') {
        shape = ext(target, [])
        kind = 'external'
      } else {
        shape = shapeOf(ctx, target)
        kind = kindOf(target)
      }
      rows.push({
        name: exportSymbol.name,
        kind,
        shape,
        hash: hashShape(shape),
        refs: [...ctx.refs].sort(),
        refOrigins: Object.fromEntries(
          [...ctx.refOrigins]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([n, o]) => [n, [...o].sort()])
        ),
        deprecated: target ? deprecationOf(exportSymbol, target) : null,
        deprecatedMembers: kind === 'external' ? null : deprecatedMembersOf(target, kind),
        fallbacks: ctx.fallbacks,
        origin: originOf(target),
      })
    }
    return rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  return { exportsOf, checker }
}

// ---------------------------------------------------------------- files

/** Where each package's ledger file is written: kit-tools ships it, from 1.6.0. */
export const LEDGER_DIR = 'packages/kit-tools/ledger'
/** Where a release from 1.0 to 1.5 kept it: what a reader of an older tag reads. */
export const OLD_LEDGER_DIR = 'docs/ledger'

/** Bumped only when a reader of a ledger file would misread the new layout. */
export const LEDGER_SCHEMA_VERSION = 1

/**
 * The JSON text of one package's ledger: rows sorted by key, one per line, so a diff names the
 * row that moved. Hashes only: shapes are not written (`--shapes` prints them).
 */
export function renderLedger(pkg, rows) {
  const q = JSON.stringify
  const lines = [...rows]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(r => {
      const fields = [
        `"kind": ${q(r.kind)}`,
        `"tier": ${q(r.tier)}`,
        `"hash": ${q(r.hash)}`,
        `"refs": ${q(r.refs)}`,
      ]
      if (r.deprecated) fields.push(`"deprecated": ${q(r.deprecated)}`)
      if (r.deprecatedMembers?.length) {
        fields.push(`"deprecatedMembers": ${q(r.deprecatedMembers)}`)
      }
      return `    ${q(r.key)}: { ${fields.join(', ')} }`
    })
  return `{
  "generatedBy": "node scripts/kit-ledger.mjs",
  "schemaVersion": ${LEDGER_SCHEMA_VERSION},
  "shapeVersion": ${SHAPE_VERSION},
  "package": ${q(pkg)},
  "rows": {${lines.length ? `\n${lines.join(',\n')}\n  ` : ''}}
}
`
}

/** The key of a row: `<package>/<subpath>#<name>`, the subpath as Phase B exports it (`./x`). */
export function rowKey(pkg, subpath, name) {
  return `${pkg}/${subpath}#${name}`
}

/**
 * The rows of `entries` (`[{ pkg, subpath, file, tier }]`) read through `hasher`: one per export of
 * each entry, keyed by package, subpath and name, never by file.
 */
export function ledgerRows(hasher, entries, repoRoot) {
  const rows = []
  for (const entry of entries) {
    const file = repoRoot ? path.join(repoRoot, entry.file) : entry.file
    for (const r of hasher.exportsOf(file)) {
      rows.push({
        ...r,
        key: rowKey(entry.pkg, entry.subpath, r.name),
        pkg: entry.pkg,
        tier: entry.tier,
      })
    }
  }
  return rows
}

/**
 * The outputs (`[[file, text]]`) whose committed text differs from the fresh one: `read(file)` is
 * the committed text, or null when there is none. The freshness check (`--check`).
 */
export function staleOutputs(outputs, read) {
  return outputs.filter(([file, text]) => read(file) !== text)
}

/**
 * The rows whose hash differs between two registries (`--registries`), and the keys only one side
 * has, ignoring `exempt` (`{ key: reason }`).
 */
export function registryLeaks(appRows, fixtureRows, exempt = {}) {
  const other = new Map(fixtureRows.map(r => [r.key, r]))
  const mine = new Set(appRows.map(r => r.key))
  return {
    differ: appRows.filter(r => !exempt[r.key] && other.get(r.key)?.hash !== r.hash),
    fixtureOnly: fixtureRows.filter(r => !exempt[r.key] && !mine.has(r.key)),
  }
}

/** True when a file exists (a `.d.mts` beside a script). */
export const exists = p => fs.existsSync(p)
