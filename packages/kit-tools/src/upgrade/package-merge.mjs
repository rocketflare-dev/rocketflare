/**
 * The one rule for taking a release's package files into an app that may have edited them, shared
 * by `pnpm kit:upgrade` (the kit's packages) and `pnpm plugin upgrade` (a plugin package). Per file:
 *
 * - the release did not change it: nothing to do;
 * - the app's file is the base release's (untouched): the target's file is written;
 * - the app's file is already the target's: nothing to write;
 * - otherwise a three-way merge (`git merge-file`: base, the app's, the target's). A clean result
 *   is written, unless it breaks what neither side broke (`mergeBreaks`: a code file is parsed,
 *   and a name repeated in one object literal, interface, class, top level or export list more
 *   often than on either side, or a merge that does not parse; a TOML file is read for a table
 *   or a key a table repeats, a JSON file for a key an object repeats or a merge that does not
 *   parse).
 *
 * A conflict is resolved during the upgrade, as in a git merge. A text conflict (`conflict`) is
 * written into the app's file WITH its markers (`this app` / `release <base>` /
 * `release <target>`), the kit's diff beside the report (`conflicts/<path>.diff`): `kit:verify`
 * fails on the markers until a person resolves them. Anything else (a binary file, a symbolic
 * link, a folder where the release has a file, a clean merge `mergeBreaks` objects to) keeps the
 * app's file as it is (`conflict-kept`), the kit's side beside the report
 * (`conflicts/<path>.conflict|.diff|.new`). Nothing is recorded: the next upgrade merges from the
 * release the app is on, so a change kept out now is not offered again, and the report says so.
 *
 * New and removed files follow the scaffold's rule: a new file where the app has its own is kept
 * (the release's beside the report), a removed file the app changed is kept, one the app deleted
 * stays deleted.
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
 * Where the kit's diff of a package file the upgrade leaves to the app is written, under the
 * report's folder: the file's path follows, so it lands under `diffs/packages/<id>/`.
 */
export const PACKAGE_DIFFS = 'diffs'
/**
 * Where a conflict's kit side is written, under the report's folder: `conflicts/<path>.diff` (the
 * kit's change), and for a file kept as the app's, `.conflict` (the merge) and `.new` (the
 * release's file).
 */
export const CONFLICTS_DIR = 'conflicts'

/** Files whose names are counted after a merge (`mergeBreaks`, `duplicatedDeclarations`). */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|mts|cts)$/
/** Data files read for a name repeated in one table or object (`mergeBreaks`). */
const TOML_FILE = /\.toml$/
const JSON_FILE = /\.jsonc?$/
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

/** `offset => line` (1-based) over `text`. */
function lineIndex(text) {
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1)
  return offset => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
}

/**
 * A list of name groups over `text`, as `nameGroups`, `tomlGroups` and `jsonGroups` fill one:
 * `group(key, kind, where)` opens a container, `add(g, name, offset)` records a name at an offset.
 */
function groupsOf(text) {
  const lineOf = lineIndex(text)
  const groups = []
  const group = (key, kind, where) => {
    const g = { key, kind, where, names: new Map() }
    groups.push(g)
    return g
  }
  const add = (g, name, offset) => {
    if (name == null) return
    const lines = g.names.get(name) ?? []
    lines.push(lineOf(offset))
    g.names.set(name, lines)
  }
  return { groups, group, add }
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
  const { groups, group, add: addAt } = groupsOf(text)
  const add = (g, name, node) => addAt(g, name, node.start)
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

// ------------------------------------------------------------------ data files

/** A TOML key or table name as written (`a . "b"`), its parts joined by dots, quotes kept. */
const TOML_KEY_PART = String.raw`(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')`
const TOML_KEY = new RegExp(String.raw`^\s*(${TOML_KEY_PART}(?:\s*\.\s*${TOML_KEY_PART})*)\s*=`)
const TOML_TABLE = new RegExp(
  String.raw`^\s*\[\s*(${TOML_KEY_PART}(?:\s*\.\s*${TOML_KEY_PART})*)\s*\]`
)
const TOML_ARRAY_TABLE = new RegExp(
  String.raw`^\s*\[\[\s*(${TOML_KEY_PART}(?:\s*\.\s*${TOML_KEY_PART})*)\s*\]\]`
)
const tomlName = raw => raw.replace(/\s*\.\s*/g, '.')

/**
 * A TOML file's names where a second copy is an error, read line by line: each `[table]` header
 * (`tables`), and each key of one table (`keys`, the top level and every `[table]` or
 * `[[array]]` entry apart). A multi-line string's lines are skipped, and an array over several
 * lines holds no `key =` at a line's start. `{ groups }`; it never fails.
 */
function tomlGroups(text) {
  const { groups, group, add } = groupsOf(text)
  const tables = group('tables', 'tables', 'the table headers')
  const keysOf = new Map()
  const arrays = new Map()
  const keys = (key, where) => {
    if (!keysOf.has(key)) keysOf.set(key, group(key, 'keys', where))
    return keysOf.get(key)
  }
  let current = keys('keys', '')
  let open = null
  let offset = 0
  for (const line of text.split('\n')) {
    const at = offset
    offset += line.length + 1
    if (open) {
      if (line.includes(open)) open = null
      continue
    }
    const array = line.match(TOML_ARRAY_TABLE)
    if (array) {
      const name = tomlName(array[1])
      const n = arrays.get(name) ?? 0
      arrays.set(name, n + 1)
      current = keys(`keys [[${name}]] ${n}`, `the table \`[[${name}]]\``)
      continue
    }
    const table = line.match(TOML_TABLE)
    if (table) {
      const name = tomlName(table[1])
      add(tables, `[${name}]`, at)
      current = keys(`keys [${name}]`, `the table \`[${name}]\``)
      continue
    }
    const key = line.match(TOML_KEY)
    if (!key) continue
    add(current, tomlName(key[1]), at)
    // A value that opens a multi-line string and does not close it on this line.
    const value = line.slice(key[0].length).trim()
    for (const delimiter of ['"""', "'''"]) {
      if (value.startsWith(delimiter) && !value.slice(3).includes(delimiter)) open = delimiter
    }
  }
  return { groups }
}

/**
 * A JSON file's keys, one group per object (`properties`, keyed by the path of keys to it, an
 * array's elements under one path), read by a small parser that takes comments and trailing
 * commas (a `tsconfig.json`, `biome.json`). `{ groups }`, or `{ error }` when it does not parse.
 */
function jsonGroups(text) {
  const { groups, group, add } = groupsOf(text)
  let i = 0
  const fail = what => {
    const error = new Error(`${what} (line ${text.slice(0, i).split('\n').length})`)
    error.json = true
    throw error
  }
  const space = () => {
    for (;;) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\uFEFF') i++
      else if (c === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++
      } else if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2)
        if (end === -1) fail('a comment is not closed')
        i = end + 2
      } else return
    }
  }
  const string = () => {
    if (text[i] !== '"') fail('a string was expected')
    const start = i
    i++
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\n') fail('a string runs past its line')
      i += text[i] === '\\' ? 2 : 1
    }
    if (i >= text.length) fail('a string is not closed')
    i++
    try {
      return JSON.parse(text.slice(start, i))
    } catch {
      return fail('a string holds a bad escape')
    }
  }
  const LITERAL = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y
  const value = trail => {
    space()
    const c = text[i]
    if (c === '{') return object(trail)
    if (c === '[') return array(trail)
    if (c === '"') return string()
    LITERAL.lastIndex = i
    const m = LITERAL.exec(text)
    if (!m) fail('a value was expected')
    i += m[0].length
  }
  const object = trail => {
    const at = trail.length ? trail.join(' › ') : null
    const g = group(
      `object ${trail.join(' › ')}`,
      'properties',
      at ? `the object at \`${at}\`` : 'the top-level object'
    )
    i++
    for (;;) {
      space()
      if (text[i] === '}') {
        i++
        return
      }
      const start = i
      const key = string()
      add(g, key, start)
      space()
      if (text[i] !== ':') fail('a `:` was expected')
      i++
      value([...trail, key])
      space()
      if (text[i] === ',') i++
      else if (text[i] !== '}') fail('a `,` or `}` was expected')
    }
  }
  const array = trail => {
    i++
    for (;;) {
      space()
      if (text[i] === ']') {
        i++
        return
      }
      value([...trail, '[]'])
      space()
      if (text[i] === ',') i++
      else if (text[i] !== ']') fail('a `,` or `]` was expected')
    }
  }
  try {
    value([])
    space()
    if (i < text.length) fail('something follows the value')
  } catch (e) {
    if (e?.json) return { error: e.message }
    throw e
  }
  return { groups }
}

/**
 * Each name `after`'s groups hold more often, in one container, than both `a`'s and `b`'s do (a
 * name both declared and exported twice listed once), sorted.
 */
function repeatedNames(after, a, b) {
  const twice = []
  for (const g of after) {
    for (const [name, lines] of g.names) {
      if (lines.length < 2) continue
      if (lines.length <= Math.max(mostIn(a, g.key, name), mostIn(b, g.key, name))) continue
      if (
        g.kind === 'exports' &&
        twice.some(d => d.kind === 'declares' && d.name === name && `${d.lines}` === `${lines}`)
      )
        continue
      twice.push({ name, count: lines.length, kind: g.kind, where: g.where, lines })
    }
  }
  const order = ['declares', 'exports', 'properties', 'members', 'tables', 'keys']
  const byText = (x, y) => (x < y ? -1 : x > y ? 1 : 0)
  return twice.sort(
    (x, y) =>
      order.indexOf(x.kind) - order.indexOf(y.kind) ||
      byText(x.where, y.where) ||
      byText(x.name, y.name)
  )
}

/** `mergeBreaks` for a TOML or JSON file: read by `read`, never by line count alone. */
function dataBreaks(read, merged, mine, theirs) {
  const text = bytes => Buffer.from(bytes).toString('utf8')
  const a = read(text(mine))
  const b = read(text(theirs))
  const none = { twice: [], unparsable: null, lineCountOnly: null }
  // A side that does not parse: nothing to hold the merge to.
  if ('error' in a || 'error' in b) return none
  const after = read(text(merged))
  if ('error' in after) return { ...none, unparsable: after.error }
  return { ...none, twice: repeatedNames(after.groups, a.groups, b.groups) }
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
 * two made it in different places, and calls the result clean. A TOML file (`.toml`) is held to a
 * `[table]` header (`tables`) or a key of one table (`keys`) repeated so; a JSON file (`.json`,
 * comments and trailing commas taken) to a key of one object (`properties`) and to parsing when
 * both sides parse. Neither is ever checked by line count.
 *
 * Without the parser, or when a side itself does not parse, the top-level line count stands in
 * (`duplicatedDeclarations`), `unparsable` is null, and `lineCountOnly` says why (a key repeated
 * in one object, type or class goes unseen); it is null when the file was parsed. `missing` is
 * why the parser is absent, when a caller passes `parse: null` itself.
 */
export function mergeBreaks(rel, merged, mine, theirs, { parse = undefined, missing } = {}) {
  if (TOML_FILE.test(rel)) return dataBreaks(tomlGroups, merged, mine, theirs)
  if (JSON_FILE.test(rel)) return dataBreaks(jsonGroups, merged, mine, theirs)
  if (!CODE_FILE.test(rel)) return { twice: [], unparsable: null, lineCountOnly: null }
  if (parse === undefined) parse = loadParser()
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
  return {
    twice: repeatedNames(after.groups, a.groups, b.groups),
    unparsable: null,
    lineCountOnly: null,
  }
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
 * One three-way merge that is never written with markers (the scaffold's, `./upgrade-plan.mjs`
 * `planScaffold`): `{ state: 'same' }` when the app already holds the result, `{ state: 'clean',
 * bytes }` when the merge is clean and `mergeBreaks` finds nothing, else `{ state: 'kept', why,
 * conflict }` (the merge, markers and all, or null when there is none to show). `lineCountOnly`,
 * on either, says why a code file was checked by line count alone. The inputs are text or bytes;
 * `dir` is scratch space.
 *
 * @param {string} rel
 * @param {{ dir: string, base: Buffer, ours: Buffer, theirs: Buffer,
 *   labels?: [string, string, string], parse?: Function | null, missing?: string }} input
 */
export function mergeOrKeep(rel, input) {
  const { dir, base, ours, theirs, labels } = input
  const merged = mergeFile(dir, { base, ours, theirs, labels })
  if (merged.state === 'same') return { state: 'same' }
  if (merged.state === 'binary')
    return { state: 'kept', why: 'not text: not merged', conflict: null }
  if (merged.state === 'conflict') {
    const twice = duplicatedDeclarations(rel, merged.bytes, ours, theirs)
    return {
      state: 'kept',
      why: twice.length
        ? `both changed the same lines; the merge ${duplicatesText(twice)} outside any conflict marker`
        : 'both changed the same lines',
      conflict: merged.bytes,
    }
  }
  const broke = mergeBreaks(
    rel,
    merged.bytes,
    ours,
    theirs,
    'parse' in input ? { parse: input.parse, missing: input.missing } : {}
  )
  const lineCountOnly = broke.lineCountOnly ? { lineCountOnly: broke.lineCountOnly } : {}
  if (broke.twice.length > 0) {
    return {
      state: 'kept',
      why: `the merge is clean, but ${duplicatesText(broke.twice)}, more than either side has (the same block placed twice)`,
      conflict: merged.bytes,
      ...lineCountOnly,
    }
  }
  if (broke.unparsable) {
    return {
      state: 'kept',
      why: `the merge does not parse, though each side does: ${broke.unparsable}`,
      conflict: merged.bytes,
      ...lineCountOnly,
    }
  }
  return { state: 'clean', bytes: merged.bytes, ...lineCountOnly }
}

/**
 * A line as compared for {@link changeInRelease}: whitespace ignored; null for a blank one or a
 * comment-only one (`/**`, `/*`, ` * …`, `*\/`, `// …`), so an app's backport with its own JSDoc
 * still counts as the release's change.
 */
const lineKey = line => {
  const key = line.replace(/\s+/g, '')
  return key === '' || /^(?:\/\/|\/\*|\*)/.test(key) ? null : key
}

function lineCounts(bytes) {
  const counts = new Map()
  for (const line of latin1(bytes).split('\n')) {
    const key = lineKey(line)
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * Whether the app's change to a file since `base` is already in the release's, line by line with
 * whitespace and comment-only lines ignored: every code line the app added is in the release at
 * least as often as in the app's file, and every one it removed is in the release at most as
 * often. True only for a change to code the app made at all; the order of the lines, and the
 * comments, are the release's.
 *
 * @param {{ bytes: Buffer }} base @param {{ bytes: Buffer }} mine @param {{ bytes: Buffer }} release
 */
export function changeInRelease(base, mine, release) {
  const [b, m, r] = [base, mine, release].map(e => lineCounts(e.bytes))
  let changed = false
  for (const key of new Set([...b.keys(), ...m.keys()])) {
    const inBase = b.get(key) ?? 0
    const inMine = m.get(key) ?? 0
    const inRelease = r.get(key) ?? 0
    if (inMine > inBase && inRelease < inMine) return false
    if (inMine < inBase && inRelease > inMine) return false
    if (inMine !== inBase) changed = true
  }
  return changed
}

/**
 * Decide every file of one package. `files` is every package-relative path to consider (the base's
 * and the target's, and any `baseOverride` names); `base` and `target` read a release's file
 * (`{ kind, bytes }` or null, or `{ unknown: true }` when the base's bytes cannot be read) and say
 * its hash (null when it does not ship it); `app(file)` reads the app's (null when missing).
 * `baseOverride(rel)` names, for a file, another release to merge it from (`{ version, entry }`,
 * entry null when that release had no such file), or null: the one-time migration of a file an
 * older upgrader held at an earlier release (`./legacy-lock.mjs`), so no change it missed is lost.
 *
 * Returns `{ writes: [{ path, entry }], deletes: [path], merged, conflicts, deletedByApp,
 * keptRemovedByKit, appFileThere, lineCountOnly, notes, diffs }`. Each conflict is
 * `{ path, kind, base, why, diff, conflict?, kit? }`: `kind` `conflict` when the file is written
 * WITH its conflict markers (its `writes` entry is the merge), `conflict-kept` when the app's file
 * is kept as it is (the merge's `conflict` and the release's file, `kit`, beside the report). A
 * clean merge of a code file checked by the top-level line count alone (no parser) is listed in
 * `lineCountOnly` (`{ path, why }`). `parse` replaces the parser (null: none, `missing` says why).
 *
 * @param {{
 *   prefix: string,
 *   files: string[],
 *   base: { version: string, hash(file: string): string|null, read(file: string): any },
 *   target: { version: string, hash(file: string): string|null, read(file: string): any },
 *   app: (file: string) => any,
 *   baseOverride?: (rel: string) => { version: string, entry: any } | null,
 *   scratch: string,
 *   parse?: Function | null,
 *   missing?: string,
 * }} input
 */
export function decidePackageFiles(input) {
  const { prefix, base, target, app, scratch } = input
  const out = {
    writes: [],
    deletes: [],
    merged: [],
    conflicts: [],
    deletedByApp: [],
    keptRemovedByKit: [],
    appFileThere: [],
    lineCountOnly: [],
    notes: [],
    diffs: [],
  }
  for (const file of [...new Set(input.files)].sort()) {
    const rel = `${prefix}${file}`
    const override = input.baseOverride?.(rel) ?? null
    const baseHash = base.hash(file)
    const targetHash = target.hash(file)
    if (!override && baseHash === targetHash) continue
    // The release the app's file is merged from: the base release, or the one `baseOverride` names.
    const fromVersion = override ? override.version : base.version
    let before = override ? override.entry : base.read(file)
    const after = target.read(file)
    const mine = app(file)
    const unknownBase = before?.unknown === true
    if (unknownBase) before = null
    const kitDiffPath = `${PACKAGE_DIFFS}/${rel}.diff`
    const kitDiff = (at = kitDiffPath) => {
      out.diffs.push({
        path: at,
        text: createFilePatch(
          rel,
          before ? latin1(before.bytes) : null,
          after ? latin1(after.bytes) : null
        ),
      })
      return at
    }
    /** A text conflict: the merge, markers and all, written over the app's file. */
    const markers = (why, bytes) => {
      const kind = mine.kind !== before.kind ? mine.kind : after.kind
      out.writes.push({ path: rel, entry: { kind: kind === 'symlink' ? 'file' : kind, bytes } })
      out.conflicts.push({
        path: rel,
        kind: 'conflict',
        base: fromVersion,
        why,
        diff: kitDiff(`${CONFLICTS_DIR}/${rel}.diff`),
      })
    }
    /**
     * The app's file kept as it is: the kit's side (the merge, when there is one, the kit's diff and
     * the release's file) beside the report. Nothing records it: the release's change is not
     * offered again by a later upgrade.
     */
    const keep = (why, conflictBytes = null) => {
      const conflictPath = conflictBytes ? `${CONFLICTS_DIR}/${rel}.conflict` : null
      if (conflictBytes) out.diffs.push({ path: conflictPath, bytes: conflictBytes })
      const kitPath = after ? `${CONFLICTS_DIR}/${rel}.new` : null
      if (after) out.diffs.push({ path: kitPath, bytes: after.bytes })
      out.conflicts.push({
        path: rel,
        kind: 'conflict-kept',
        base: fromVersion,
        why,
        diff: kitDiff(`${CONFLICTS_DIR}/${rel}.diff`),
        ...(conflictPath ? { conflict: conflictPath } : {}),
        ...(kitPath ? { kit: kitPath } : {}),
      })
    }
    if (unknownBase) {
      // The release it came from cannot be read: nothing to merge from.
      if (mine && after && mine.kind !== 'directory' && sameBytes(mine.bytes, after.bytes)) continue
      if (!mine && !after) continue
      keep('the release it came from cannot be read, so it was not merged')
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
      keep('a folder in the app where the release has a file')
      continue
    }
    if (sameBytes(mine.bytes, after.bytes)) {
      // Already the release's file (an exec bit aside): nothing to merge.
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
      const kit = `${PACKAGE_DIFFS}/${rel}.new`
      out.diffs.push({ path: kit, bytes: after.bytes })
      out.appFileThere.push({ path: rel, kit })
      continue
    }
    if (mine.kind === 'symlink' || after.kind === 'symlink' || before.kind === 'symlink') {
      keep('a symbolic link on one side: not merged')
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
    // A merge that would not be written clean, of a change the release already makes (an app that
    // backported it): the release's file is the result, rather than the app's file kept whole and
    // every other change of the release to it lost.
    const cleanMerge = merged.state === 'clean' && !broke.twice.length && !broke.unparsable
    if (!cleanMerge && merged.state !== 'binary' && changeInRelease(before, mine, after)) {
      out.writes.push({ path: rel, entry: after })
      out.notes.push({
        path: rel,
        note: `the app's change is already in the release: the release's file was taken (every line the app added or removed since ${fromVersion} is so in ${target.version} too)`,
      })
      continue
    }
    const duplicates = broke.twice.length
      ? `the merge ${duplicatesText(broke.twice)} outside any conflict marker, more than either side has (the same block placed twice: keep one)`
      : null
    if (merged.state === 'clean' && duplicates) {
      keep(duplicates, merged.bytes)
      continue
    }
    if (merged.state === 'clean' && broke.unparsable) {
      keep(`the merge does not parse, though each side does: ${broke.unparsable}`, merged.bytes)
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
      keep('not text: not merged')
      continue
    }
    markers(
      duplicates ? `both changed the same lines; ${duplicates}` : 'both changed the same lines',
      merged.bytes
    )
  }
  return out
}
