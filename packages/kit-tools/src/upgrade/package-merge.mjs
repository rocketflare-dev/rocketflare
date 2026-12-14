/**
 * The one rule for taking a release's package files into an app that may have edited them, shared
 * by `pnpm kit:upgrade` (the kit's packages) and `pnpm plugin upgrade` (a plugin package). Per file:
 *
 * - the release did not change it, and the app holds nothing back: nothing to do;
 * - the app's file is the base release's (untouched): the target's file is written;
 * - the app's file is already the target's: nothing to write;
 * - otherwise a three-way merge (`git merge-file`: base, the app's, the target's). A clean result
 *   is written, unless it breaks what neither side broke (`mergeBreaks`: a code file is parsed,
 *   and a name repeated in one object literal, interface, class, top level or export list more
 *   often than on either side, or a merge that does not parse, is held as a conflict). A conflict
 *   keeps the app's file as it is, and the file is HELD: recorded in the
 *   lock's `held` with the release it was merged from, and the merge with its conflict markers and
 *   the kit's diff are written beside the report (`diffs/packages/<path>.conflict|.diff`).
 *
 * A held file merges from its RECORDED base at every later upgrade, so every change it missed is
 * offered again, and its record goes when it takes a release cleanly. New and removed files follow
 * the scaffold's rule: a new file where the app has its own is kept (the release's beside the
 * report), a removed file the app changed is kept, one the app deleted stays deleted.
 *
 * Nothing here writes into the app: the caller turns `writes` into its plan.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { UPGRADE_ROOT_ENV } from './internal/upgrade-lib.mjs'
import { createFilePatch, isBinary } from './unified-diff.mjs'

const latin1 = buf => Buffer.from(buf).toString('latin1')
const sameBytes = (a, b) => a != null && b != null && Buffer.compare(a, b) === 0

/**
 * Where the conflict and diff of a package file are written, under the report's folder: the file's
 * path follows, so they land under `diffs/packages/<id>/`.
 */
export const PACKAGE_DIFFS = 'diffs'

/** Files whose names are counted after a merge (`mergeBreaks`, `duplicatedDeclarations`). */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|mts|cts)$/
const DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/
const CONFLICT_LINE = /^(?:<{7}|>{7}|={7}|\|{7})(?: |$)/
const CONFLICT_OPEN = /^<{7}(?: |$)/
const CONFLICT_CLOSE = /^>{7}(?: |$)/

const bump = (map, name) => map.set(name, (map.get(name) ?? 0) + 1)

/** The names of a `{ a, type b, c as d }` list as they are bound or exported: a, b, d. */
function listNames(list) {
  return list
    .split(',')
    .map(x => x.trim().replace(/^type\s+/, ''))
    .filter(Boolean)
    .map(x =>
      x
        .split(/\s+as\s+/)
        .at(-1)
        .trim()
    )
    .filter(x => /^[A-Za-z_$][\w$]*$/.test(x))
}

/**
 * How often each name is bound (`bound`: a declaration or an import at a line's start) and
 * exported (`exported`: an exported declaration, an `export { … }` list, `export * as`, a default
 * export) in a file's top level, outside conflict markers. A list over several lines is read to its
 * closing brace.
 */
function nameCounts(text) {
  const bound = new Map()
  const exported = new Map()
  const lines = text.split('\n')
  let inConflict = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (CONFLICT_OPEN.test(line)) inConflict = true
    else if (CONFLICT_CLOSE.test(line)) inConflict = false
    if (inConflict || CONFLICT_LINE.test(line)) continue
    const declared = line.match(DECLARATION)
    if (declared) {
      bump(bound, declared[1])
      if (/^export\s/.test(line))
        bump(exported, /^export\s+default\s/.test(line) ? 'default' : declared[1])
      continue
    }
    if (!/^(?:import|export)\b/.test(line)) continue
    let statement = line
    while (statement.includes('{') && !statement.includes('}') && i + 1 < lines.length) {
      if (CONFLICT_LINE.test(lines[i + 1])) break
      i++
      statement += `\n${lines[i]}`
    }
    statement = statement.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
    const list = statement.match(/^export\s+(?:type\s+)?\{([^}]*)\}/)
    if (list) {
      for (const name of listNames(list[1])) bump(exported, name)
      continue
    }
    const star = statement.match(/^export\s+\*\s+as\s+([A-Za-z_$][\w$]*)/)
    if (star) {
      bump(exported, star[1])
      continue
    }
    if (/^export\s+default\b/.test(statement)) {
      bump(exported, 'default')
      continue
    }
    const imported = statement.match(/^import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]/)
    if (!imported) continue
    const clause = imported[1]
    const braces = clause.match(/\{([^}]*)\}/)
    if (braces) for (const name of listNames(braces[1])) bump(bound, name)
    for (const part of clause.replace(/\{[^}]*\}/, '').split(',')) {
      const name = part.trim().replace(/^\*\s+as\s+/, '')
      if (/^[A-Za-z_$][\w$]*$/.test(name)) bump(bound, name)
    }
  }
  return { bound, exported }
}

/**
 * The names a three-way merge binds (a function, class, const…, or an import, at a line's start)
 * or exports (an exported declaration, an `export { … }` list, `export * as`) more often than both
 * the app's file and the release's do, outside any conflict markers: `git merge-file` places one
 * side's copy of a block beside the other's when the two added it in different places, and such a
 * duplicate sits outside the markers, where nobody looks. `kind` says which count: `declares` or
 * `exports` (a name both declared and exported twice is listed once, as `declares`). A code file only.
 */
export function duplicatedDeclarations(rel, merged, mine, theirs) {
  if (!CODE_FILE.test(rel)) return []
  const after = nameCounts(latin1(merged))
  const a = nameCounts(latin1(mine))
  const b = nameCounts(latin1(theirs))
  const out = []
  for (const [kind, key] of [
    ['declares', 'bound'],
    ['exports', 'exported'],
  ]) {
    for (const [name, count] of after[key]) {
      if (count <= Math.max(a[key].get(name) ?? 0, b[key].get(name) ?? 0)) continue
      if (kind === 'exports' && out.some(d => d.name === name)) continue
      out.push({ name, count, kind })
    }
  }
  return out.sort((x, y) =>
    x.kind !== y.kind ? (x.kind < y.kind ? -1 : 1) : x.name < y.name ? -1 : x.name > y.name ? 1 : 0
  )
}

// ------------------------------------------------------------------ the merge, parsed

/**
 * `oxc-parser`'s `parseSync`, or null when it cannot be loaded. The upgrader runs from the fetched
 * release, which has no `node_modules` (`./upgrade-run.mjs`), so the parser is looked up from the
 * app being upgraded (`KIT_UPGRADE_ROOT`, then the working folder), where `pnpm install` put it as
 * a dependency of kit-tools, and only then beside this file. Loaded on first use, once. When none
 * loads, `parserMissing` says why, for the report (`lineCountOnly`).
 */
let parser
let parserMissing = null
function loadParser() {
  if (parser !== undefined) return parser
  parser = null
  const roots = [process.env[UPGRADE_ROOT_ENV], process.cwd()].filter(Boolean)
  const from = [
    ...roots.flatMap(r => [
      path.join(r, 'packages/kit-tools/package.json'),
      path.join(r, 'package.json'),
    ]),
    fileURLToPath(import.meta.url),
  ]
  let error = null
  for (const at of from) {
    try {
      parser = createRequire(at)('oxc-parser').parseSync
      break
    } catch (e) {
      error ??= e
    }
  }
  if (!parser) {
    const cause = String(error?.message ?? error ?? 'unknown error').split('\n')[0]
    parserMissing = `oxc-parser could not be loaded from the app (${roots.join(', ') || 'no folder'}) or the release (${cause}); run \`pnpm install\` in the app and plan again`
  }
  return parser
}

const SKIP_KEYS = new Set(['start', 'end', 'range', 'loc', 'parent', 'comments'])

/** A property's, member's or specifier's name, or null when computed or not a plain name. */
function keyName(node) {
  if (!node || node.computed) return null
  const key = node.key ?? node
  if (key.type === 'Identifier' || key.type === 'PrivateIdentifier')
    return key.type === 'PrivateIdentifier' ? `#${key.name}` : key.name
  if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number'))
    return String(key.value)
  return null
}

/** The names a binding pattern binds: `a`, `{ b, c: d }` (b, d), `[e, ...f]`. */
function patternNames(node, out = []) {
  if (!node) return out
  if (node.type === 'Identifier') out.push(node.name)
  else if (node.type === 'ObjectPattern')
    for (const p of node.properties) patternNames(p.type === 'RestElement' ? p : p.value, out)
  else if (node.type === 'ArrayPattern') for (const e of node.elements) patternNames(e, out)
  else if (node.type === 'RestElement') patternNames(node.argument, out)
  else if (node.type === 'AssignmentPattern') patternNames(node.left, out)
  return out
}

/** What a node is called on the path to a container: `vars`, `z.object()`, `Config`… or null. */
function pathLabel(node, text) {
  switch (node.type) {
    case 'VariableDeclarator':
      return node.id?.type === 'Identifier' ? node.id.name : null
    case 'Property':
    case 'PropertyDefinition':
    case 'MethodDefinition':
    case 'TSPropertySignature':
      return keyName(node)
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'TSInterfaceDeclaration':
    case 'TSTypeAliasDeclaration':
      return node.id?.name ?? null
    case 'ExportDefaultDeclaration':
      return 'default'
    case 'CallExpression': {
      const callee = text.slice(node.callee.start, node.callee.end).replace(/\s+/g, '')
      return callee.length <= 40 ? `${callee}()` : null
    }
    default:
      return null
  }
}

/**
 * Every name a parsed file holds where a second copy is an error (TS1117, TS2300, TS2451…), one
 * group per container: `[{ key, kind, where, names: Map<name, lines[]> }]`. The containers: the top
 * level (values and types apart: `const X` and `type X` are one each), the module's exports
 * (likewise), each object literal, each interface body or type literal, each class body. A function
 * overload, an interface or a namespace merging with another of its name, a method signature and a
 * computed key are legal more than once and not counted. A container's `key` is the path of names
 * to it, so the same object in two versions of a file has one key; two objects under one path (an
 * array's elements) are two groups with that key.
 */
function nameGroups(program, text) {
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1)
  const lineOf = offset => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  const groups = []
  const group = (key, kind, where) => {
    const g = { key, kind, where, names: new Map() }
    groups.push(g)
    return g
  }
  const add = (g, name, node) => {
    if (name == null) return
    const lines = g.names.get(name) ?? []
    lines.push(lineOf(node.start))
    g.names.set(name, lines)
  }
  // The top level and the exports.
  const values = group('declares', 'declares', '')
  const types = group('declares type', 'declares', '')
  const exportedValues = group('exports', 'exports', '')
  const exportedTypes = group('exports type', 'exports', '')
  const declare = (decl, exported) => {
    if (!decl) return
    const value = (name, node) => {
      add(values, name, node)
      if (exported) add(exportedValues, name, node)
    }
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) for (const n of patternNames(d.id)) value(n, d)
    } else if (decl.type === 'FunctionDeclaration' && decl.id && decl.body) {
      value(decl.id.name, decl)
    } else if (decl.type === 'ClassDeclaration' && decl.id && !decl.declare) {
      value(decl.id.name, decl)
    } else if (decl.type === 'TSTypeAliasDeclaration') {
      add(types, decl.id.name, decl)
      if (exported) add(exportedTypes, decl.id.name, decl)
    }
  }
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const sp of stmt.specifiers ?? []) add(values, sp.local.name, sp)
    } else if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration) declare(stmt.declaration, true)
      for (const sp of stmt.specifiers ?? []) {
        const typeOnly = stmt.exportKind === 'type' || sp.exportKind === 'type'
        add(typeOnly ? exportedTypes : exportedValues, keyName(sp.exported), sp)
      }
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      add(exportedValues, 'default', stmt)
      const d = stmt.declaration
      if (d.id && ((d.type === 'FunctionDeclaration' && d.body) || d.type === 'ClassDeclaration'))
        add(values, d.id.name, d)
    } else if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exported) add(exportedValues, keyName(stmt.exported), stmt)
    } else {
      declare(stmt, false)
    }
  }
  // Object literals, interface bodies, type literals and class bodies, at any depth.
  const walk = (node, trail) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) walk(n, trail)
      return
    }
    if (typeof node.type !== 'string') return
    const label = pathLabel(node, text)
    const here = label ? [...trail, label] : trail
    const at = here.length ? here.join(' › ') : 'the top level'
    if (node.type === 'ObjectExpression') {
      const g = group(`object ${at}`, 'properties', `the object at \`${at}\``)
      for (const p of node.properties) {
        if (p.type !== 'Property') continue
        const name = keyName(p)
        const accessor = p.kind === 'get' || p.kind === 'set' ? `${p.kind} ` : ''
        if (name != null) add(g, `${accessor}${name}`, p)
      }
    } else if (node.type === 'TSInterfaceBody' || node.type === 'TSTypeLiteral') {
      const g = group(`type ${at}`, 'members', `the type at \`${at}\``)
      for (const m of node.body ?? node.members ?? []) {
        if (m.type === 'TSPropertySignature') add(g, keyName(m), m)
      }
    } else if (node.type === 'ClassBody') {
      const g = group(`class ${at}`, 'members', `the class at \`${at}\``)
      for (const m of node.body) {
        let name = null
        if (m.type === 'PropertyDefinition') name = keyName(m)
        else if (m.type === 'MethodDefinition' && m.value?.body) {
          name = keyName(m)
          if (name != null && (m.kind === 'get' || m.kind === 'set')) name = `${m.kind} ${name}`
        }
        if (name != null) add(g, `${m.static ? 'static ' : ''}${name}`, m)
      }
    }
    for (const k of Object.keys(node)) if (!SKIP_KEYS.has(k)) walk(node[k], here)
  }
  walk(program, [])
  return groups
}

/** A file's name groups, or `{ error }` when it does not parse. */
function parsedGroups(parse, rel, bytes) {
  const text = Buffer.from(bytes).toString('utf8')
  const { program, errors } = parse(path.basename(rel), text, { sourceType: 'module' })
  const fatal = (errors ?? []).filter(e => e.severity !== 'Warning')
  if (fatal.length) {
    const offset = fatal[0].labels?.[0]?.start
    const line = offset == null ? null : text.slice(0, offset).split('\n').length
    return { error: `${fatal[0].message}${line ? ` (line ${line})` : ''}` }
  }
  return { groups: nameGroups(program, text) }
}

/** The most often `name` appears in any one container whose key is `key`. */
function mostIn(groups, key, name) {
  let most = 0
  for (const g of groups) if (g.key === key) most = Math.max(most, g.names.get(name)?.length ?? 0)
  return most
}

/**
 * What a clean three-way merge of a code file broke that neither side had: `{ twice, unparsable }`.
 * `twice` lists each name the merged file holds more often, in one container, than the app's file
 * and the release's each do (`{ name, count, kind, where, lines }`): a top-level declaration or
 * import (`declares`), an export (`exports`), a key of one object literal (`properties`: a config's
 * vars object both sides added a var to, in different places), a member of one interface, type
 * literal or class (`members`). `unparsable` is the parser's first error when the merge does not
 * parse and both sides do. `git merge-file` places one side's addition beside the other's when the
 * two made it in different places, and calls the result clean.
 *
 * Without the parser, or when a side itself does not parse, the top-level line count stands in
 * (`duplicatedDeclarations`), `unparsable` is null, and `lineCountOnly` says why (a key repeated
 * in one object, type or class goes unseen); it is null when the file was parsed. `missing` is
 * why the parser is absent, when a caller passes `parse: null` itself.
 */
export function mergeBreaks(rel, merged, mine, theirs, { parse = loadParser(), missing } = {}) {
  if (!CODE_FILE.test(rel)) return { twice: [], unparsable: null, lineCountOnly: null }
  const fallback = why => ({
    twice: duplicatedDeclarations(rel, merged, mine, theirs),
    unparsable: null,
    lineCountOnly: why,
  })
  if (!parse) return fallback(missing ?? parserMissing ?? 'oxc-parser is not available')
  let a
  let b
  let after
  try {
    a = parsedGroups(parse, rel, mine)
    b = parsedGroups(parse, rel, theirs)
    if ('error' in a) return fallback(`the app's file does not parse: ${a.error}`)
    if ('error' in b) return fallback(`the release's file does not parse: ${b.error}`)
    after = parsedGroups(parse, rel, merged)
  } catch (e) {
    return fallback(`the parser failed: ${String(e?.message ?? e).split('\n')[0]}`)
  }
  if ('error' in after) return { twice: [], unparsable: after.error, lineCountOnly: null }
  const twice = []
  for (const g of after.groups) {
    for (const [name, lines] of g.names) {
      if (lines.length < 2) continue
      if (lines.length <= Math.max(mostIn(a.groups, g.key, name), mostIn(b.groups, g.key, name)))
        continue
      // A name both declared and exported twice (`export const x` twice) is listed once.
      if (
        g.kind === 'exports' &&
        twice.some(d => d.kind === 'declares' && d.name === name && `${d.lines}` === `${lines}`)
      )
        continue
      twice.push({ name, count: lines.length, kind: g.kind, where: g.where, lines })
    }
  }
  const order = ['declares', 'exports', 'properties', 'members']
  const byText = (x, y) => (x < y ? -1 : x > y ? 1 : 0)
  twice.sort(
    (x, y) =>
      order.indexOf(x.kind) - order.indexOf(y.kind) ||
      byText(x.where, y.where) ||
      byText(x.name, y.name)
  )
  return { twice, unparsable: null, lineCountOnly: null }
}

/**
 * The report's words for a merge's duplicates: `declares f 2 times (lines 4, 18); repeats FROM 2
 * times (lines 7, 31) in the object at \`vars\``. The line count alone names no lines.
 */
function duplicatesText(twice) {
  const verb = kind => (kind === 'declares' || kind === 'exports' ? kind : 'repeats')
  const heads = new Map()
  for (const d of twice) {
    const head = `${verb(d.kind)}\u0000${d.where ?? ''}`
    const part = `${d.name} ${d.count} times${d.lines ? ` (lines ${d.lines.join(', ')})` : ''}`
    heads.set(head, [...(heads.get(head) ?? []), part])
  }
  return [...heads]
    .map(([head, parts]) => {
      const [v, where] = head.split('\u0000')
      return `${v} ${parts.join(', ')}${where ? ` in ${where}` : ''}`
    })
    .join('; ')
}

/**
 * A three-way merge of one file: `{ state: 'same' }` when the app already holds the result,
 * `{ state: 'clean', bytes }`, `{ state: 'conflict', bytes }` (with conflict markers), or
 * `{ state: 'binary' }` when one side is not text (or git cannot run). The three inputs are written
 * under `dir` (scratch space under `.upgrade/`), never in the tree.
 *
 * @param {string} dir
 * @param {{ base: Buffer, ours: Buffer, theirs: Buffer, labels?: [string, string, string] }} input
 */
export function mergeFile(dir, { base, ours, theirs, labels = ['this app', 'base', 'release'] }) {
  const bufs = [base, ours, theirs].map(b => Buffer.from(b))
  if (bufs.some(b => isBinary(b))) return { state: 'binary' }
  mkdirSync(dir, { recursive: true })
  const [basePath, oursPath, theirsPath] = ['base', 'ours', 'theirs'].map(n => path.join(dir, n))
  writeFileSync(basePath, bufs[0])
  writeFileSync(oursPath, bufs[1])
  writeFileSync(theirsPath, bufs[2])
  const r = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      labels[0],
      '-L',
      labels[1],
      '-L',
      labels[2],
      oursPath,
      basePath,
      theirsPath,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }
  )
  rmSync(dir, { recursive: true, force: true })
  // The exit status is the number of conflicts (at most 127); a negative one (255) is an error.
  if (r.error || r.status === null || r.status > 127) return { state: 'binary' }
  if (r.status > 0) return { state: 'conflict', bytes: r.stdout }
  return r.stdout.equals(bufs[1]) ? { state: 'same' } : { state: 'clean', bytes: r.stdout }
}

/**
 * Decide every file of one package. `files` is every package-relative path to consider (the base's,
 * the target's and the held ones); `base` and `target` read a release's file (`{ kind, bytes }` or
 * null, or `{ unknown: true }` when the base's bytes cannot be read) and say its hash (null when
 * it does not ship it); `app(file)` reads the app's (null when missing). `held` is the lock's records of this package's held files (by repository path),
 * `heldBase(version, rel)` reads the file at a recorded base release (`{ entry }`, entry null when
 * that release had none, or `{ error }`).
 *
 * Returns `{ writes: [{ path, entry }], deletes: [path], merged, conflicts, held, deletedByApp,
 * keptRemovedByKit, appFileThere, heldBaseMissing, lineCountOnly, diffs }`; `held` is the package's
 * records as the upgrade leaves them (every other file's record gone). A held file whose recorded base cannot be
 * read is not merged at all: the app's file stays, its record keeps its old base, and it is listed
 * in `heldBaseMissing` (`{ path, base, error }`) so the person can supply that release. A clean
 * merge of a code file checked by the top-level line count alone (no parser) is listed in
 * `lineCountOnly` (`{ path, why }`). `parse` replaces the parser (null: none, `missing` says why).
 *
 * @param {{
 *   prefix: string,
 *   files: string[],
 *   base: { version: string, hash(file: string): string|null, read(file: string): any },
 *   target: { version: string, hash(file: string): string|null, read(file: string): any },
 *   app: (file: string) => any,
 *   held?: Record<string, { base: string, reason?: string }>,
 *   heldBase?: (version: string, rel: string) => { entry: any } | { error: string },
 *   scratch: string,
 *   parse?: Function | null,
 *   missing?: string,
 * }} input
 */
export function decidePackageFiles(input) {
  const { prefix, base, target, app, scratch } = input
  const heldIn = input.held ?? {}
  const out = {
    writes: [],
    deletes: [],
    merged: [],
    conflicts: [],
    held: {},
    deletedByApp: [],
    keptRemovedByKit: [],
    appFileThere: [],
    heldBaseMissing: [],
    lineCountOnly: [],
    notes: [],
    diffs: [],
  }
  for (const file of [...new Set(input.files)].sort()) {
    const rel = `${prefix}${file}`
    const record = heldIn[rel] ?? null
    const baseHash = base.hash(file)
    const targetHash = target.hash(file)
    if (!record && baseHash === targetHash) continue
    // The base the app's file is merged from: the release it was held at, else the base release.
    let fromVersion = base.version
    let before = base.read(file)
    const after = target.read(file)
    const mine = app(file)
    if (record && record.base !== base.version) {
      const got = input.heldBase ? input.heldBase(record.base, rel) : { error: 'not readable' }
      if ('error' in got) {
        // Merging from a later base would drop every change between the two for good, and a
        // conflict would move the record forward past them. The app's file stays as it is, its
        // record at its old base, until that release can be read.
        if (mine && after && mine.kind !== 'directory' && sameBytes(mine.bytes, after.bytes))
          continue
        out.held[rel] = record
        out.heldBaseMissing.push({ path: rel, base: record.base, error: got.error })
        continue
      }
      fromVersion = record.base
      before = got.entry
    }
    const unknownBase = before?.unknown === true
    if (unknownBase) before = null
    const kitDiffPath = `${PACKAGE_DIFFS}/${rel}.diff`
    const kitDiff = () => {
      out.diffs.push({
        path: kitDiffPath,
        text: createFilePatch(
          rel,
          before ? latin1(before.bytes) : null,
          after ? latin1(after.bytes) : null
        ),
      })
      return kitDiffPath
    }
    const hold = (why, conflictBytes = null) => {
      const conflictPath = conflictBytes ? `${PACKAGE_DIFFS}/${rel}.conflict` : null
      if (conflictBytes) out.diffs.push({ path: conflictPath, bytes: conflictBytes })
      // A reason carried into a new hold was written for an earlier release: `reasonAt` says
      // which. A record from before reasonAt existed keeps none: when it was written is unknown,
      // and the report says only that it predates this upgrade.
      const reason = record?.reason ?? ''
      const reasonAt = reason ? record?.reasonAt : undefined
      out.held[rel] = { base: fromVersion, reason, ...(reasonAt ? { reasonAt } : {}) }
      out.conflicts.push({
        path: rel,
        base: fromVersion,
        why,
        conflict: conflictPath,
        diff: kitDiff(),
        ...(record ? { heldSince: record.base } : {}),
        ...(reason ? { reason } : {}),
        ...(reasonAt ? { reasonAt } : {}),
      })
    }
    if (unknownBase) {
      // The release the app's file came from cannot be read: nothing to merge from.
      if (mine && after && mine.kind !== 'directory' && sameBytes(mine.bytes, after.bytes)) continue
      if (!mine && !after) continue
      hold('the release it came from cannot be read, so it was not merged')
      continue
    }
    if (!after) {
      // The release no longer ships it.
      if (!mine || mine.kind === 'directory') continue
      if (!before || (sameBytes(mine.bytes, before.bytes) && mine.kind === before.kind)) {
        if (before) out.deletes.push(rel)
        continue
      }
      out.keptRemovedByKit.push({ path: rel, diff: kitDiff() })
      continue
    }
    if (!mine) {
      if (!before) out.writes.push({ path: rel, entry: after })
      else out.deletedByApp.push({ path: rel, diff: kitDiff() })
      continue
    }
    if (mine.kind === 'directory') {
      hold('a folder in the app where the release has a file')
      continue
    }
    if (sameBytes(mine.bytes, after.bytes)) {
      // Already the release's file (an exec bit aside): nothing to merge, and nothing held.
      if (mine.kind !== after.kind && before && mine.kind === before.kind) {
        out.writes.push({ path: rel, entry: after })
      }
      continue
    }
    if (before && sameBytes(mine.bytes, before.bytes) && mine.kind === before.kind) {
      out.writes.push({ path: rel, entry: after })
      continue
    }
    if (!before) {
      // New in the release, and the app has a file of its own there.
      const keep = `${PACKAGE_DIFFS}/${rel}.new`
      out.diffs.push({ path: keep, bytes: after.bytes })
      out.appFileThere.push({ path: rel, kit: keep })
      continue
    }
    if (mine.kind === 'symlink' || after.kind === 'symlink' || before.kind === 'symlink') {
      hold('a symbolic link on one side: not merged')
      continue
    }
    const merged = mergeFile(path.join(scratch, rel), {
      base: before.bytes,
      ours: mine.bytes,
      theirs: after.bytes,
      labels: ['this app', `release ${fromVersion}`, `release ${target.version}`],
    })
    if (merged.state === 'same') continue
    // A clean merge is parsed; one with conflict markers cannot be, and its top-level lines are
    // counted outside the markers.
    const broke =
      merged.state === 'clean'
        ? mergeBreaks(
            rel,
            merged.bytes,
            mine.bytes,
            after.bytes,
            'parse' in input ? { parse: input.parse, missing: input.missing } : {}
          )
        : merged.state === 'conflict'
          ? {
              twice: duplicatedDeclarations(rel, merged.bytes, mine.bytes, after.bytes),
              unparsable: null,
            }
          : { twice: [], unparsable: null }
    if (broke.lineCountOnly) out.lineCountOnly.push({ path: rel, why: broke.lineCountOnly })
    const duplicates = broke.twice.length
      ? `the merge ${duplicatesText(broke.twice)} outside any conflict marker, more than either side has (the same block placed twice: keep one)`
      : null
    if (merged.state === 'clean' && duplicates) {
      hold(duplicates, merged.bytes)
      continue
    }
    if (merged.state === 'clean' && broke.unparsable) {
      hold(`the merge does not parse, though each side does: ${broke.unparsable}`, merged.bytes)
      continue
    }
    if (merged.state === 'clean') {
      // The app's exec bit stands where it changed it; else the release's.
      const kind = mine.kind !== before.kind ? mine.kind : after.kind
      out.writes.push({ path: rel, entry: { kind, bytes: merged.bytes } })
      out.merged.push({ path: rel, base: fromVersion })
      continue
    }
    if (merged.state === 'binary') {
      hold('not text: not merged')
      continue
    }
    hold(
      duplicates ? `both changed the same lines; ${duplicates}` : 'both changed the same lines',
      merged.bytes
    )
  }
  return out
}
