/**
 * Removing the kit's EXAMPLES from a checkout — `pnpm examples` (`packages/kit-tools/bin/examples.mjs`).
 *
 * An example is demo content an app deletes or replaces: each is a `kind: "example"` surface in
 * `.rocketflare.json` (an anchor, its `paths`, its `registries`), and the reference plugin the kit
 * vendors (`exampleIdsOf`, `./units.mjs`). Removing one is three things, and the manifest says all
 * three, so an app's own example, or a later kit's, is removed the same way:
 *
 *   1. delete its `paths` (globs);
 *   2. apply its `remove.edits` — the lines in files it does NOT own that name it: a registry
 *      entry, an import, a re-export, a declaration only it used;
 *   3. run its `remove.run` commands (a generated file that listed it), then print its
 *      `remove.steps` — what only a person can do — and the migration that drops its tables.
 *
 * A plugin surface is not edited here: `pnpm plugin remove` owns its barrels and its surface, and
 * the command delegates to it. A surface whose `remove` is `{ keep: "<why>" }` is listed and never
 * removed (`--all` passes it by; naming it is refused with the reason).
 *
 * An `optional-feature` surface with a `remove` recipe (chat, knowledge) is removed the same way,
 * but only by name: it is a capability the app ships, not demo content, so `--all` never takes it.
 * Its tables live in a kit package rather than in its `paths`, so its recipe lists them
 * (`remove.tables`) for the migration step.
 *
 * **Feature flags.** A surface that registers feature flags lists their keys (`remove.flags`). Code
 * alone cannot forget them: a seed or an admin wrote `feature_flags` and `tenant_feature_overrides`
 * rows for them, in every database the app runs on. So `--apply` writes a data migration
 * (`writeFlagMigration`, `<n>_<migration name>-flags.sql`) that deletes those rows, and it reaches
 * every environment the way any migration does (`pnpm db:migrate`, the deploy's `db:migrate:ci`).
 *
 * **Examples copied from a package.** A surface with `copyFrom` (`packages/kit-examples/src/<id>`)
 * is wired nowhere until `pnpm examples add` copies it (`../examples-add.mjs`). Its `paths` are the
 * copy's destinations and its recipe is `wiring` rather than `remove`: the same edits, read both
 * ways — `add` inserts them (`insertEdit`), `remove` takes them out (`applyEdit`). Removing one
 * names every copied file that differs from the package's version (`plan.edited`).
 *
 * **The edit vocabulary.** Each edit names one `file` and exactly one of:
 *
 *   - `import: "import { a } from './x'"` — the import statement: removing it removes its names
 *     from every import list (as `specifiers`), inserting it adds the line after the last import;
 *   - `lines: [text…]` — remove every line whose trimmed text equals one of them;
 *   - `from` + `to` — remove the lines from the first whose trimmed text starts with `from` through
 *     the first one at or after it that starts with `to`;
 *   - `statements: [name…]` — remove the top-level declaration of each name (a `const`, function,
 *     type or interface, exported or not) with the comments directly above it, and every top-level
 *     statement that is a call chain on it (`members.command('list')…`);
 *   - `specifiers: [name…]` — remove each name from every `import { … }` / `export { … }` list;
 *     a statement left with none goes whole;
 *   - `entries: [key…]` + `in: name` — remove each element from the array or object literal bound
 *     to `name` (a `const`, or a property): an array element that is the key as a string, an
 *     identifier or a member path (`KIT_NAV.chat`), a tuple whose first element is the key
 *     (`['/api/chat', chatRouter]`), an object whose `id` is the key (`{ id: 'chat', … }`), or an
 *     object member keyed by it;
 *   - `routes: [path…]` — remove each JSX element whose `path` attribute is one of them
 *     (`<Route path="/chat" … />`), with a JSX comment directly before it.
 *
 * `insertEdit` applies only `import`, `lines` (appended at the end of the file) and `entries` into
 * an array; each is idempotent too, a line or an element already there is left alone.
 *
 * The last five read the file with the parser the boundary check uses (`oxc-parser`), never a
 * regex, so a re-wrapped list or a reformatted declaration still matches. Every edit is
 * idempotent: a target already gone is reported, never an error, so a half-removed example (or one
 * an app trimmed by hand) finishes cleanly. A TypeScript file left with no import or export at all
 * gets `export {}`, or it is a script rather than a module and its importers stop compiling.
 *
 * The strings are written in the KIT's vocabulary. In a renamed copy (`manifest.app` set) they are
 * translated with the rename's own replacements before they are matched, exactly as `kit:upgrade`
 * translates a kit diff.
 *
 * Everything here is pure apart from reading and writing under the root it is handed, so the
 * behaviour suite (`packages/kit-tools/tests/config/examples-lib.test.ts`) drives it over fixture trees.
 * `examples-lib.d.mts` beside this file is the hand-written type surface (no `allowJs`).
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pruneSnapshots } from '../../database/internal/rolling-snapshot.mjs'
import { containedPath, repoPathProblem } from '../../repository/repo-paths.mjs'
import { applyReplacements, deriveNames } from '../../setup/internal/rename-lib.mjs'
import { globToRegExp } from '../../upgrade/internal/upgrade-lib.mjs'
import { exampleCopy, isEdited } from '../example-copies.mjs'
import { exampleIdsOf, tableDefinitions } from './units.mjs'

const require = createRequire(import.meta.url)

/** @type {import('oxc-parser') | null} */
let oxc = null

/** The parser, loaded on first use: `pnpm examples list` reads no source. */
function parseModule(file, text) {
  oxc ??= require('oxc-parser')
  const result = oxc.parseSync(file, text, { sourceType: 'module' })
  if (result.errors.length > 0) {
    throw new Error(`${file} does not parse: ${result.errors[0].message}`)
  }
  return { program: result.program, comments: result.comments ?? [] }
}

/** The edit kinds, as the key that marks each. `from` carries `to` with it. */
export const EDIT_KINDS = Object.freeze([
  'import',
  'lines',
  'from',
  'statements',
  'specifiers',
  'entries',
  'routes',
])

/** Source files the parser reads; any other file takes only `lines` and `from`/`to` edits. */
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/
const TS_MODULE = /\.(?:tsx?|mts|cts)$/

/** Directories never walked when a glob is expanded. */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.wrangler', '.turbo', '.upgrade'])

// ---------------------------------------------------------------- the manifest side

/**
 * The example surfaces of a manifest, in manifest order: every `kind: "example"` surface, and the
 * plugin surfaces the kit vendors as its reference (`exampleIdsOf`).
 */
export function exampleSurfaces(manifest) {
  const ids = exampleIdsOf(manifest)
  return (manifest?.surfaces ?? []).filter(s => ids.has(s.id))
}

/** An optional feature the command can remove by name: it carries a `remove` recipe. */
const removableFeature = s => s?.kind === 'optional-feature' && s.remove !== undefined

/** An example `pnpm examples add` copies from a package: it names its `copyFrom`. */
export const isCopied = s => typeof s?.copyFrom === 'string' && s.copyFrom !== ''

/** The recipe the command reads for a surface: its `wiring` (an added example), else its `remove`. */
export const recipeOf = s => s?.wiring ?? s?.remove

/** The edit kinds `insertEdit` applies: all a `wiring` recipe may hold. */
export const INSERT_KINDS = Object.freeze(['import', 'lines', 'entries'])

/**
 * Every surface the command can remove by name, in manifest order: the examples, and the optional
 * features that carry a recipe (never taken by `--all`).
 */
export function removableSurfaces(manifest) {
  const ids = exampleIdsOf(manifest)
  return (manifest?.surfaces ?? []).filter(s => ids.has(s.id) || removableFeature(s))
}

/** The surfaces another one needs (`requires.surfaces`). */
export const requiredBy = surface =>
  Array.isArray(surface?.requires?.surfaces) ? surface.requires.surfaces : []

/** What is wrong with one surface's `remove` block — empty when it is good (or absent). */
export function recipeProblems(surface) {
  const wiring = surface?.wiring !== undefined
  const copied = isCopied(surface)
  const id = surface?.id ?? '?'
  if (wiring && surface?.remove !== undefined)
    return [`${id}: has both wiring and remove — an added example's wiring is its recipe both ways`]
  if (copied && !wiring) return [`${id}: copyFrom needs a wiring recipe (what add inserts)`]
  if (wiring && !copied) return [`${id}: wiring is for an example added from a package (copyFrom)`]
  const remove = recipeOf(surface)
  if (remove === undefined) return []
  const at = `${id}: ${wiring ? 'wiring' : 'remove'}`
  if (!remove || typeof remove !== 'object' || Array.isArray(remove))
    return [`${at} is not an object`]
  const problems = []
  if (copied && !/^packages\/kit-examples\/src\/[a-z][a-z0-9-]*$/.test(surface.copyFrom))
    problems.push(`${id}: copyFrom must be packages/kit-examples/src/<id>`)
  const known = new Set(
    wiring
      ? ['edits', 'run', 'steps', 'flags']
      : ['keep', 'edits', 'run', 'steps', 'tables', 'flags']
  )
  for (const k of Object.keys(remove)) if (!known.has(k)) problems.push(`${at}.${k} is not a key`)
  if ('keep' in remove) {
    if (typeof remove.keep !== 'string' || remove.keep.trim() === '')
      problems.push(`${at}.keep must be the sentence saying why`)
    if ('edits' in remove || 'run' in remove)
      problems.push(`${at}: a kept surface has no edits or commands`)
  }
  for (const k of ['run', 'steps', 'tables', 'flags']) {
    if (k in remove && !isStringList(remove[k])) problems.push(`${at}.${k} must be strings`)
  }
  for (const table of Array.isArray(remove.tables) ? remove.tables : []) {
    if (typeof table === 'string' && !/^[a-z][a-z0-9_]*$/.test(table))
      problems.push(`${at}.tables: '${table}' is not a table name`)
  }
  for (const flag of Array.isArray(remove.flags) ? remove.flags : []) {
    if (typeof flag === 'string' && !FLAG_KEY.test(flag))
      problems.push(`${at}.flags: '${flag}' is not a feature flag key`)
  }
  for (const command of remove.run ?? []) {
    if (
      typeof command === 'string' &&
      !/^node packages\/kit-tools\/bin\/[\w.-]+\.mjs(?: [\w=./-]+)*$/.test(command)
    )
      problems.push(
        `${at}.run: '${command}' is not \`node packages/kit-tools/bin/<command>.mjs [args]\``
      )
  }
  if ('edits' in remove) {
    if (!Array.isArray(remove.edits)) problems.push(`${at}.edits must be a list`)
    else
      for (const [i, edit] of remove.edits.entries()) {
        const editAt = `${at}.edits[${i}]`
        const own = editProblems(edit, editAt)
        problems.push(...own)
        if (wiring && own.length === 0 && !INSERT_KINDS.some(k => k in edit))
          problems.push(`${editAt}: add cannot insert it (wiring holds ${INSERT_KINDS.join(', ')})`)
      }
  }
  return problems
}

/** A feature flag key as a recipe may name it: also what keeps the migration's SQL literal safe. */
const FLAG_KEY = /^[a-z0-9][a-z0-9_.-]*$/

const isStringList = v => Array.isArray(v) && v.every(s => typeof s === 'string' && s !== '')

/** What is wrong with one edit. */
export function editProblems(edit, at = 'edit') {
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)) return [`${at} is not an object`]
  const problems = []
  const fileProblem = typeof edit.file === 'string' ? repoPathProblem(edit.file) : 'is missing'
  if (fileProblem) problems.push(`${at}.file ${fileProblem}`)
  const kinds = EDIT_KINDS.filter(k => k in edit)
  if (kinds.length !== 1) {
    problems.push(
      `${at} needs exactly one of ${EDIT_KINDS.join(', ')} (has ${kinds.join(', ') || 'none'})`
    )
    return problems
  }
  const [kind] = kinds
  const allowed = new Set([
    'file',
    kind,
    ...(kind === 'from' ? ['to'] : []),
    ...(kind === 'entries' ? ['in'] : []),
  ])
  for (const k of Object.keys(edit))
    if (!allowed.has(k)) problems.push(`${at}.${k} is not a key here`)
  if (kind === 'from') {
    if (typeof edit.from !== 'string' || edit.from.trim() === '')
      problems.push(`${at}.from must be text`)
    if (typeof edit.to !== 'string' || edit.to.trim() === '') problems.push(`${at}.to must be text`)
  } else if (kind === 'import') {
    if (typeof edit.import !== 'string' || importedNames(edit.import) === null)
      problems.push(`${at}.import must be one line: import { name… } from '<specifier>'`)
  } else if (!isStringList(edit[kind])) problems.push(`${at}.${kind} must be a list of strings`)
  if (kind === 'entries' && (typeof edit.in !== 'string' || edit.in === ''))
    problems.push(`${at}.in must name the list`)
  if (
    kind !== 'lines' &&
    kind !== 'from' &&
    typeof edit.file === 'string' &&
    !SOURCE_FILE.test(edit.file)
  )
    problems.push(`${at}: ${kind} edits read source files only`)
  return problems
}

/** One import statement on one line: `import { a, b as c } from './x'` (`type` allowed). */
const IMPORT_LINE = /^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+(['"])([^'"\n]+)\2;?$/

/** The local names an `import` edit's statement binds, or null when it is not one. */
export function importedNames(statement) {
  const m = typeof statement === 'string' ? IMPORT_LINE.exec(statement.trim()) : null
  if (!m) return null
  const names = (m[1] ?? '')
    .split(',')
    .map(s => s.trim().replace(/^type\s+/, ''))
    .filter(Boolean)
    .map(s => s.split(/\s+as\s+/).pop())
  return names.length && names.every(n => /^[A-Za-z_$][\w$]*$/.test(n)) ? names : null
}

/** The copy's names, or null in the kit (nothing to translate). */
export function namesOf(manifest) {
  const app = manifest?.app
  if (!app?.slug) return null
  return deriveNames(app.slug, app.display, app.domain ? { domain: app.domain } : {})
}

/** One edit with its strings translated into the copy's names (`null` = the kit: unchanged). */
export function translateEdit(edit, names) {
  if (!names) return edit
  const t = s => (typeof s === 'string' ? applyReplacements(s, names).text : s)
  const out = {}
  for (const [k, v] of Object.entries(edit))
    out[k] = k === 'file' ? v : Array.isArray(v) ? v.map(t) : t(v)
  return out
}

// ---------------------------------------------------------------- applying edits to text

/** `[start, end)` widened to whole lines when nothing else shares them. */
function wholeLines(text, start, end) {
  let s = start
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--
  let e = end
  while (e < text.length && (text[e] === ' ' || text[e] === '\t' || text[e] === ';')) e++
  const startsLine = s === 0 || text[s - 1] === '\n'
  const endsLine = e === text.length || text[e] === '\n'
  if (startsLine && endsLine) return [s, Math.min(e + 1, text.length)]
  return [start, end]
}

/** The start of `node` moved back over the comments directly above it (no blank line between). */
function withLeadingComments(text, comments, start, floor = 0) {
  // Comments above the first statement are the file's own header, never one statement's.
  if (floor === HEADER) return start
  let pos = start
  for (;;) {
    const c = [...comments].reverse().find(x => x.end <= pos && x.start >= floor)
    if (!c) return pos
    const between = text.slice(c.end, pos)
    if (!/^\s*$/.test(between) || (between.match(/\n/g) ?? []).length > 1) return pos
    // A trailing comment of the line above (`a, // x`) belongs to that line, not to this node.
    const lineStart = text.lastIndexOf('\n', c.start - 1) + 1
    if (!/^\s*$/.test(text.slice(lineStart, c.start))) return pos
    pos = c.start
  }
}

/** The floor of a file's first statement: the comments above it are the file's header. */
const HEADER = -1

/** Remove `ranges` (`[start, end)`, possibly overlapping) from `text`. */
function cut(text, ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const merged = []
  for (const r of sorted) {
    const last = merged.at(-1)
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([...r])
  }
  let out = text
  for (const [s, e] of merged.reverse()) out = out.slice(0, s) + out.slice(e)
  return out
}

/**
 * The ranges that remove the items at `remove` (indices) from a comma-separated list whose first
 * item may start at `floor`. Each maximal run of neighbours goes as one range: up to the next kept
 * item's start, or, for a run that ends the list, from the previous kept item's end (taking the
 * comma between them). Everything removed takes the trailing comma with it.
 */
function listRanges(text, comments, items, remove, floor) {
  const n = items.length
  if (n > 0 && remove.size === n) {
    let end = items[n - 1].end
    const after = text.slice(end).match(/^\s*,/)
    if (after) end += after[0].length
    return [[withLeadingComments(text, comments, items[0].start, floor), end]]
  }
  const ranges = []
  let i = 0
  while (i < n) {
    if (!remove.has(i)) {
      i++
      continue
    }
    let j = i
    while (j + 1 < n && remove.has(j + 1)) j++
    const before = i > 0 ? items[i - 1].end : floor
    if (j < n - 1) {
      ranges.push([
        withLeadingComments(text, comments, items[i].start, before),
        withLeadingComments(text, comments, items[j + 1].start, items[j].end),
      ])
    } else {
      ranges.push([items[i - 1].end, items[j].end])
    }
    i = j + 1
  }
  return ranges
}

const nameOfKey = key =>
  key?.type === 'Identifier' ? key.name : key?.type === 'Literal' ? String(key.value) : null

/**
 * The key of an array element an `entries` edit matches: a string, an identifier, a member path
 * (`KIT_NAV.chat`), a tuple's first element (`['/api/chat', chatRouter]`), an object's `id`.
 */
function elementKey(item) {
  if (item.type === 'Literal') return String(item.value)
  if (item.type === 'Identifier') return item.name
  if (item.type === 'MemberExpression' || item.type === 'StaticMemberExpression') {
    const object = item.object?.type === 'Identifier' ? item.object.name : elementKey(item.object)
    return !item.computed && object && item.property?.type === 'Identifier'
      ? `${object}.${item.property.name}`
      : null
  }
  if (item.type === 'ArrayExpression') {
    const first = item.elements[0]
    return first?.type === 'Literal' && typeof first.value === 'string' ? first.value : null
  }
  if (item.type === 'ObjectExpression') {
    const id = item.properties.find(
      p => p.type === 'Property' && !p.computed && nameOfKey(p.key) === 'id'
    )
    return id?.value?.type === 'Literal' && typeof id.value.value === 'string'
      ? id.value.value
      : null
  }
  return null
}

/** A JSX element's string `path` attribute (`<Route path="/chat" …>`), or null. */
function jsxPath(element) {
  for (const attr of element.openingElement?.attributes ?? []) {
    if (attr.type !== 'JSXAttribute' || attr.name?.name !== 'path') continue
    const v = attr.value
    if (v?.type === 'Literal' && typeof v.value === 'string') return v.value
    if (v?.type === 'JSXExpressionContainer' && v.expression?.type === 'Literal')
      return String(v.expression.value)
  }
  return null
}

/** `{/* … *\/}`: a JSX child that holds only a comment. */
const isJsxComment = node =>
  node.type === 'JSXExpressionContainer' && node.expression?.type === 'JSXEmptyExpression'

/** The names a top-level statement declares. */
function declaredNames(node) {
  const decl =
    node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration'
      ? node.declaration
      : node
  if (!decl) return []
  if (decl.type === 'VariableDeclaration') {
    return decl.declarations.flatMap(d => (d.id?.type === 'Identifier' ? [d.id.name] : []))
  }
  return decl.id?.type === 'Identifier' ? [decl.id.name] : []
}

/** The identifier at the root of a call/member chain (`members.command('x').action(…)` → members). */
function chainRoot(expr) {
  let e = expr
  for (;;) {
    if (!e) return null
    if (e.type === 'Identifier') return e.name
    if (e.type === 'CallExpression') e = e.callee
    else if (e.type === 'MemberExpression' || e.type === 'StaticMemberExpression') e = e.object
    else if (e.type === 'ChainExpression' || e.type === 'AwaitExpression')
      e = e.expression ?? e.argument
    else return null
  }
}

/** Unwrap `x as const`, `x satisfies T`, `(x)` to the literal underneath. */
function literalOf(node) {
  let n = node
  while (
    n &&
    [
      'TSAsExpression',
      'TSSatisfiesExpression',
      'TSTypeAssertion',
      'ParenthesizedExpression',
      'TSNonNullExpression',
    ].includes(n.type)
  ) {
    n = n.expression
  }
  return n?.type === 'ArrayExpression' || n?.type === 'ObjectExpression' ? n : null
}

/** Visit every node. */
function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node.type === 'string' && visit(node) === false) return
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const value = node[key]
    if (value && typeof value === 'object') walk(value, visit)
  }
}

/** The literal bound to `name`: a declarator's initializer, or a property's value. First match. */
function listNamed(program, name) {
  let found = null
  walk(program, node => {
    if (found) return false
    if (
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.id.name === name
    ) {
      found = literalOf(node.init)
    } else if (node.type === 'Property' && !node.computed && nameOfKey(node.key) === name) {
      found = literalOf(node.value)
    }
    return undefined
  })
  return found
}

/** One edit over `text`: `{ text, found }` — `found` lists what it matched (empty = already gone). */
export function applyEdit(file, text, edit) {
  if ('import' in edit) {
    const names = importedNames(edit.import)
    if (!names) throw new Error(`${file}: '${edit.import}' is not an import statement`)
    return applyEdit(file, text, { file, specifiers: names, imports: true })
  }
  if ('lines' in edit) {
    const wanted = new Set(edit.lines.map(l => l.trim()))
    const lines = text.split('\n')
    const kept = lines.filter(l => !wanted.has(l.trim()))
    const found = lines.filter(l => wanted.has(l.trim())).map(l => l.trim())
    return { text: kept.join('\n'), found }
  }
  if ('from' in edit) {
    const lines = text.split('\n')
    const from = edit.from.trim()
    const to = edit.to.trim()
    const i = lines.findIndex(l => l.trim().startsWith(from))
    if (i === -1) return { text, found: [] }
    const j = lines.findIndex((l, k) => k >= i && l.trim().startsWith(to))
    if (j === -1) throw new Error(`${file}: found "${from}" but no line after it starting "${to}"`)
    lines.splice(i, j - i + 1)
    return { text: lines.join('\n'), found: [`${from} … ${to}`] }
  }
  const { program, comments } = parseModule(file, text)
  const ranges = []
  const found = []
  if ('statements' in edit) {
    const names = new Set(edit.statements)
    let floor = HEADER
    for (const node of program.body) {
      const declares = declaredNames(node)
      const hit =
        declares.find(n => names.has(n)) ??
        (node.type === 'ExpressionStatement' && names.has(chainRoot(node.expression))
          ? chainRoot(node.expression)
          : null)
      if (hit) {
        if (declares.length > 1)
          throw new Error(
            `${file}: the statement declaring ${hit} declares ${declares.join(', ')} too`
          )
        found.push(hit)
        ranges.push(
          wholeLines(text, withLeadingComments(text, comments, node.start, floor), node.end)
        )
      }
      floor = node.end
    }
  } else if ('specifiers' in edit) {
    const names = new Set(edit.specifiers)
    let floor = HEADER
    for (const node of program.body) {
      const isList =
        node.type === 'ImportDeclaration' ||
        (!edit.imports && node.type === 'ExportNamedDeclaration' && !node.declaration)
      if (isList && node.specifiers?.length) {
        const specs = node.specifiers
        const hits = new Set()
        for (const [i, s] of specs.entries()) {
          const local = s.local?.name ?? s.local?.value
          const other = s.imported?.name ?? s.exported?.name ?? s.exported?.value
          if (names.has(local) || names.has(other)) {
            hits.add(i)
            found.push(local)
          }
        }
        if (hits.size === specs.length) {
          ranges.push(
            wholeLines(text, withLeadingComments(text, comments, node.start, floor), node.end)
          )
        } else if (hits.size > 0) {
          ranges.push(...listRanges(text, comments, specs, hits, node.start))
        }
      }
      floor = node.end
    }
  } else if ('entries' in edit) {
    const list = listNamed(program, edit.in)
    if (!list) throw new Error(`${file}: no array or object literal named ${edit.in}`)
    const keys = new Set(edit.entries)
    const items = list.type === 'ArrayExpression' ? list.elements.filter(Boolean) : list.properties
    const hits = new Set()
    for (const [i, item] of items.entries()) {
      const key =
        list.type === 'ArrayExpression'
          ? elementKey(item)
          : item.type === 'Property' && !item.computed
            ? nameOfKey(item.key)
            : null
      if (key !== null && keys.has(key)) {
        hits.add(i)
        found.push(key)
      }
    }
    if (hits.size > 0) ranges.push(...listRanges(text, comments, items, hits, list.start + 1))
  } else if ('routes' in edit) {
    const paths = new Set(edit.routes)
    walk(program, node => {
      const children =
        node.type === 'JSXElement' || node.type === 'JSXFragment' ? node.children : null
      if (!children) return undefined
      let previous = null
      for (const child of children) {
        if (child.type === 'JSXText' && /^\s*$/.test(child.value)) continue
        const routePath = child.type === 'JSXElement' ? jsxPath(child) : null
        if (routePath !== null && paths.has(routePath)) {
          found.push(routePath)
          const start = previous && isJsxComment(previous) ? previous.start : child.start
          ranges.push(wholeLines(text, start, child.end))
        }
        previous = child
      }
      return undefined
    })
  }
  return { text: ranges.length ? cut(text, ranges) : text, found }
}

/** An entry as `insertEdit` writes it: an identifier or member path as code, anything else quoted. */
const entryText = key => (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(key) ? key : `'${key}'`)

/**
 * `applyEdit`'s counterpart for `pnpm examples add`: one `import`, `lines` or `entries` edit put
 * into `text`, laid out so that `applyEdit` of the same edit gives `text` back byte for byte.
 * `{ text, added }` — `added` lists what went in (empty = already there). An import goes after the
 * last import, a line at the end of the file, an entry at the end of the array (on its own line
 * when the array is one element a line).
 */
export function insertEdit(file, text, edit) {
  if ('lines' in edit) {
    const have = new Set(text.split('\n').map(l => l.trim()))
    const missing = [...new Set(edit.lines.map(l => l.trim()))].filter(l => !have.has(l))
    if (missing.length === 0) return { text, added: [] }
    const base = text === '' || text.endsWith('\n') ? text : `${text}\n`
    return { text: `${base}${missing.join('\n')}\n`, added: missing }
  }
  if ('import' in edit) {
    const names = importedNames(edit.import)
    if (!names) throw new Error(`${file}: '${edit.import}' is not an import statement`)
    const { program } = parseModule(file, text)
    const imports = program.body.filter(n => n.type === 'ImportDeclaration')
    const bound = new Set(imports.flatMap(n => (n.specifiers ?? []).map(s => s.local?.name)))
    const already = names.filter(n => bound.has(n))
    if (already.length === names.length) return { text, added: [] }
    if (already.length)
      throw new Error(`${file}: ${already.join(', ')} is imported already, from somewhere else`)
    const line = edit.import.trim()
    const last = imports.at(-1)
    if (last) {
      const nl = text.indexOf('\n', last.end)
      const at = nl === -1 ? text.length : nl
      return { text: `${text.slice(0, at)}\n${line}${text.slice(at)}`, added: [line] }
    }
    const first = program.body[0]
    const at = first ? text.lastIndexOf('\n', first.start - 1) + 1 : text.length
    return { text: `${text.slice(0, at)}${line}\n\n${text.slice(at)}`, added: [line] }
  }
  if ('entries' in edit) {
    const { program } = parseModule(file, text)
    const list = listNamed(program, edit.in)
    if (!list) throw new Error(`${file}: no array or object literal named ${edit.in}`)
    if (list.type !== 'ArrayExpression')
      throw new Error(`${file}: ${edit.in} is not an array — add inserts into arrays only`)
    const items = list.elements.filter(Boolean)
    const have = new Set(items.map(elementKey).filter(k => k !== null))
    const missing = [...new Set(edit.entries)].filter(k => !have.has(k))
    if (missing.length === 0) return { text, added: [] }
    const add = missing.map(entryText)
    const insert = (at, s) => ({ text: text.slice(0, at) + s + text.slice(at), added: missing })
    const last = items.at(-1)
    if (!last) return insert(list.start + 1, add.join(', '))
    const trailing = /^\s*,/.exec(text.slice(last.end, list.end - 1))
    const lineStart = text.lastIndexOf('\n', last.start - 1) + 1
    const indent = text.slice(lineStart, last.start)
    if (trailing && lineStart > list.start && /^[ \t]*$/.test(indent)) {
      return insert(last.end + trailing[0].length, add.map(a => `\n${indent}${a},`).join(''))
    }
    if (trailing) return insert(last.end + trailing[0].length, add.map(a => ` ${a},`).join(''))
    return insert(last.end, add.map(a => `, ${a}`).join(''))
  }
  throw new Error(`${file}: add inserts only ${INSERT_KINDS.join(', ')} edits`)
}

/**
 * The imports the edits orphaned: a name `before` used outside its import and `after` no longer
 * does (`import { z } from 'zod'` once the last schema went). An import that was already unused
 * before is not the removal's business and stays.
 */
export function dropOrphanImports(file, before, after) {
  if (!SOURCE_FILE.test(file)) return after
  const usedOutsideImports = text => {
    const { program } = parseModule(file, text)
    let rest = text
    for (const node of [...program.body].reverse()) {
      if (node.type === 'ImportDeclaration') rest = rest.slice(0, node.start) + rest.slice(node.end)
    }
    return name => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(rest)
  }
  const importedNames = text => {
    const { program } = parseModule(file, text)
    return program.body
      .filter(n => n.type === 'ImportDeclaration')
      .flatMap(n => (n.specifiers ?? []).map(s => s.local?.name))
      .filter(Boolean)
  }
  const wasUsed = usedOutsideImports(before)
  const isUsed = usedOutsideImports(after)
  const orphans = importedNames(after).filter(name => wasUsed(name) && !isUsed(name))
  if (orphans.length === 0) return after
  return applyEdit(file, after, { file, specifiers: orphans, imports: true }).text
}

/** A TypeScript file with no top-level import or export is a script: give it the marker back. */
export function keepModule(file, text) {
  if (!TS_MODULE.test(file)) return text
  const { program } = parseModule(file, text)
  const isModule = program.body.some(
    n => /^(?:Import|Export)/.test(n.type) || n.type === 'TSExportAssignment'
  )
  if (isModule) return text
  return `${text.replace(/\n*$/, '\n')}export {}\n`
}

/** Collapse the runs of blank lines a removal leaves (Biome would, but a plan should read clean). */
const tidy = text => text.replace(/\n{3,}/g, '\n\n')

// ---------------------------------------------------------------- files on disk

/** The fixed directory a glob starts in (`a/b/**` → `a/b`), or the path itself. */
function globBase(glob) {
  const parts = glob.split('/')
  const i = parts.findIndex(p => p.includes('*'))
  return i === -1 ? glob : parts.slice(0, i).join('/')
}

/** Every file under `rel` (a file is itself), skipping dependency and build directories. */
function filesUnder(root, rel) {
  const abs = path.join(root, rel)
  let stat
  try {
    stat = fs.lstatSync(abs)
  } catch {
    return []
  }
  if (stat.isFile() || stat.isSymbolicLink()) return [rel]
  if (!stat.isDirectory()) return []
  const out = []
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
    out.push(...filesUnder(root, rel ? `${rel}/${entry.name}` : entry.name))
  }
  return out
}

/** The files under `root` the globs name, sorted. */
export function filesMatching(root, globs) {
  const out = new Set()
  for (const glob of globs) {
    if (repoPathProblem(globBase(glob) || 'x')) continue
    const re = globToRegExp(glob)
    for (const f of filesUnder(root, globBase(glob))) if (re.test(f)) out.add(f)
  }
  return [...out].sort()
}

const present = (root, surface) =>
  typeof surface.anchor === 'string' && fs.existsSync(path.join(root, surface.anchor))

// ---------------------------------------------------------------- the list

/**
 * Every example and where it stands: `present` (its anchor is on disk), `removed`, or `keep` (its
 * `remove` says the command leaves it). `needs` = the examples it requires, `neededBy` the present
 * surfaces (of any kind) that require it.
 */
export function listExamples(root, manifest) {
  const surfaces = manifest?.surfaces ?? []
  return removableSurfaces(manifest).map(s => {
    const here = present(root, s)
    return {
      id: s.id,
      kind: s.kind,
      label: s.label ?? '',
      state: s.remove?.keep
        ? 'keep'
        : isCopied(s)
          ? here
            ? 'added'
            : 'not-added'
          : here
            ? 'present'
            : 'removed',
      needs: requiredBy(s),
      neededBy: surfaces
        .filter(o => present(root, o) && requiredBy(o).includes(s.id))
        .map(o => o.id),
      keep: s.remove?.keep ?? null,
      recipe: s.kind === 'plugin' || recipeOf(s) !== undefined,
    }
  })
}

/** `pnpm examples list`, as text. */
export function renderList(rows) {
  const width = Math.max(...rows.map(r => r.id.length), 10)
  const out = ['Examples in this checkout — demo content an app adds, deletes or replaces', '']
  const features = rows.filter(r => r.kind === 'optional-feature')
  for (const r of rows) {
    if (r.kind === 'optional-feature') continue
    const state = r.state === 'not-added' ? 'not added' : r.state
    const tag = r.kind === 'plugin' && r.state !== 'keep' ? `${state} (plugin)` : state
    out.push(`  ${tag.padEnd(17)} ${r.id.padEnd(width)}  ${r.label}`)
    if (r.needs.length)
      out.push(`  ${''.padEnd(17)} ${''.padEnd(width)}  needs ${r.needs.join(', ')}`)
    if (r.state === 'keep') out.push(`  ${''.padEnd(17)} ${''.padEnd(width)}  kept: ${r.keep}`)
    else if (!r.recipe && r.state === 'present')
      out.push(
        `  ${''.padEnd(17)} ${''.padEnd(width)}  no removal recipe in .rocketflare.json — .claude/skills/rf-adapt/adapting.md §2`
      )
  }
  if (features.length) {
    out.push('', 'Features this checkout can remove — by name only, never by --all', '')
    for (const r of features) {
      out.push(`  ${r.state.padEnd(17)} ${r.id.padEnd(width)}  ${r.label}`)
      if (r.needs.length)
        out.push(`  ${''.padEnd(17)} ${''.padEnd(width)}  needs ${r.needs.join(', ')}`)
    }
  }
  const removable = rows.filter(r => r.state === 'present' || r.state === 'added')
  const addable = rows.filter(r => r.state === 'not-added')
  out.push('')
  if (addable.length)
    out.push(
      'Add:    pnpm examples add <id…> | --all      (copies it in as the app’s own domain; --apply does it)'
    )
  out.push(
    removable.length
      ? 'Remove: pnpm examples remove <id…> | --all   (prints the plan; --apply does it)'
      : 'Nothing left to remove.'
  )
  return `${out.join('\n')}\n`
}

// ---------------------------------------------------------------- the plan

/**
 * What removing the requested examples would do, nothing written. `request` is `{ ids, all }`.
 *
 * `refused` holds every reason the plan cannot be applied (an unknown id, a kept surface named, a
 * dependent left behind, an example with no recipe, an edit that cannot be read); the rest is the
 * plan itself: the plugins handed to `pnpm plugin remove`, the files deleted, the files rewritten
 * (`before`/`after` text and what each edit matched), the tables a migration will drop, the
 * commands run after, and the steps left for a person. `edited` names each file of an added
 * example (`copyFrom`) the deletes take that is not the package's version as `add` wrote it:
 * `{ file, why: 'edited' | 'not-copied' }` (`format` is the app's Biome, `formatText`).
 */
export function planRemoval(root, manifest, request, { format = null } = {}) {
  const examples = exampleSurfaces(manifest)
  const byId = new Map(removableSurfaces(manifest).map(s => [s.id, s]))
  const refused = []
  const absent = []
  const kept = []
  const wanted = []
  if (request.all) {
    for (const s of examples) {
      if (s.remove?.keep) kept.push({ id: s.id, reason: s.remove.keep })
      else if (present(root, s)) wanted.push(s.id)
      else absent.push(s.id)
    }
  } else {
    for (const id of request.ids ?? []) {
      const s = byId.get(id)
      if (!s) {
        const known = [...byId.keys()].join(', ')
        refused.push(
          `'${id}' is not an example or a removable feature of this checkout (${known || 'none'})`
        )
      } else if (s.remove?.keep) {
        refused.push(`'${id}' is kept, not removed: ${s.remove.keep}`)
      } else if (!present(root, s)) absent.push(id)
      else if (!wanted.includes(id)) wanted.push(id)
    }
  }
  const selected = new Set(wanted)
  // A present surface that needs one being removed, and is not removed in the same call.
  for (const id of wanted) {
    const left = (manifest?.surfaces ?? []).filter(
      o => !selected.has(o.id) && present(root, o) && requiredBy(o).includes(id)
    )
    if (left.length) {
      const names = left.map(o => o.id)
      refused.push(
        `'${id}' is needed by ${names.join(', ')}, which would be left behind — remove ${names.length > 1 ? 'them' : 'it'} in the same call (pnpm examples remove ${[...names, id].join(' ')})`
      )
    }
  }
  const surfaces = wanted.map(id => byId.get(id))
  for (const s of surfaces) {
    if (s.kind !== 'plugin' && recipeOf(s) === undefined) {
      refused.push(
        `'${s.id}' has no removal recipe in .rocketflare.json (a copy made before the kit had one) — run pnpm kit:upgrade, which records it, or remove it by hand (.claude/skills/rf-adapt/adapting.md §2)`
      )
    }
    for (const p of recipeProblems(s)) refused.push(p)
  }

  const plugins = surfaces.filter(s => s.kind === 'plugin').map(s => s.id)
  const owned = surfaces.filter(s => s.kind !== 'plugin')
  const deletes = filesMatching(
    root,
    owned.flatMap(s => s.paths ?? [])
  )
  const deleting = new Set(deletes)
  const names = namesOf(manifest)

  // Every edit, grouped by file in the order the surfaces list them.
  const byFile = new Map()
  for (const s of owned) {
    for (const raw of recipeOf(s)?.edits ?? []) {
      const edit = translateEdit(raw, names)
      if (deleting.has(edit.file)) continue
      if (!byFile.has(edit.file)) byFile.set(edit.file, [])
      byFile.get(edit.file).push({ surface: s.id, edit })
    }
  }
  const writes = []
  for (const [file, edits] of byFile) {
    const abs = path.join(root, file)
    if (!fs.existsSync(abs)) {
      writes.push({
        file,
        gone: true,
        before: null,
        after: null,
        results: edits.map(e => ({ ...e, found: [] })),
      })
      continue
    }
    const before = fs.readFileSync(abs, 'utf8')
    let text = before
    const results = []
    try {
      for (const e of edits) {
        const r = applyEdit(file, text, e.edit)
        text = r.text
        results.push({ ...e, found: r.found })
      }
      if (text !== before) text = keepModule(file, tidy(dropOrphanImports(file, before, text)))
    } catch (error) {
      refused.push(error instanceof Error ? error.message : String(error))
      continue
    }
    writes.push({ file, gone: false, before, after: text, results })
  }

  const pluginFiles = filesMatching(
    root,
    surfaces.filter(s => s.kind === 'plugin').flatMap(s => s.paths ?? [])
  )
  const tables = [
    ...new Set([
      ...tableDefinitions(
        root,
        [...deletes, ...pluginFiles].filter(f => SOURCE_FILE.test(f))
      ).map(t => t.name),
      // A feature's tables are a kit package's, named by its recipe.
      ...owned.flatMap(s => s.remove?.tables ?? []),
    ]),
  ].sort()
  const run = [...new Set(owned.flatMap(s => recipeOf(s)?.run ?? []))]
  const steps = [...new Set(owned.flatMap(s => recipeOf(s)?.steps ?? []))]
  const flags = [...new Set(owned.flatMap(s => recipeOf(s)?.flags ?? []))].sort()
  const edited = editedSinceAdded(root, owned.filter(isCopied), deletes, names, format)
  return {
    ids: wanted,
    features: surfaces.filter(removableFeature).map(s => s.id),
    plugins,
    absent,
    kept,
    refused,
    deletes,
    edited,
    writes,
    tables,
    flags,
    run,
    steps,
  }
}

/**
 * The files among `deletes` that are not what `pnpm examples add` wrote for these surfaces: edited
 * since (`edited`), or never copied — the app's own file under the example's paths (`not-copied`).
 */
function editedSinceAdded(root, surfaces, deletes, names, format) {
  if (surfaces.length === 0) return []
  const copied = new Map()
  for (const s of surfaces)
    for (const f of exampleCopy(root, s, names).files) copied.set(f.to, f.text)
  const mine = surfaces.flatMap(s => (s.paths ?? []).map(globToRegExp))
  const out = []
  for (const file of deletes) {
    if (!mine.some(re => re.test(file))) continue
    const text = copied.get(file)
    if (text === undefined) {
      out.push({ file, why: 'not-copied' })
      continue
    }
    const current = fs.readFileSync(path.join(root, file), 'utf8')
    if (isEdited(current, text, format ? t => format(file, t) : undefined))
      out.push({ file, why: 'edited' })
  }
  return out
}

/** A one-line account of an edit, for the plan. */
export function describeEdit(edit) {
  if ('import' in edit) return `import \`${edit.import}\``
  if ('lines' in edit) return `line ${edit.lines.map(l => `\`${l}\``).join(', ')}`
  if ('from' in edit) return `block \`${edit.from}\` … \`${edit.to}\``
  if ('statements' in edit) return `declaration ${edit.statements.join(', ')}`
  if ('specifiers' in edit) return `import/export ${edit.specifiers.join(', ')}`
  if ('routes' in edit) return `route ${edit.routes.map(r => `\`${r}\``).join(', ')}`
  return `${edit.in} entr${edit.entries.length > 1 ? 'ies' : 'y'} ${edit.entries.join(', ')}`
}

/** The directories the deletes empty completely, else the files: what the plan prints. */
function summariseDeletes(root, deletes) {
  const set = new Set(deletes)
  // The highest directory every file of which goes.
  const whole = new Set()
  for (const f of deletes) {
    let dir = path.posix.dirname(f)
    let best = null
    while (dir !== '.' && dir !== '') {
      const all = filesUnder(root, dir)
      if (all.length > 0 && all.every(x => set.has(x))) best = dir
      else break
      dir = path.posix.dirname(dir)
    }
    if (best) whole.add(best)
  }
  const tops = [...whole].filter(d => ![...whole].some(o => o !== d && d.startsWith(`${o}/`)))
  const count = d => deletes.filter(f => f.startsWith(`${d}/`)).length
  const lines = tops.map(d => `${d}/  (${count(d)} file${count(d) === 1 ? '' : 's'})`)
  for (const f of deletes) if (!tops.some(d => f.startsWith(`${d}/`))) lines.push(f)
  return lines.sort()
}

/** The migration name the plan proposes for examples alone. */
export const MIGRATION_NAME = 'remove-examples'

/** The migration name for a plan: a feature's removal names the feature. */
export const migrationName = plan =>
  plan.features?.length ? `remove-${plan.features.join('-')}` : MIGRATION_NAME

/** The name of the data migration that deletes a plan's feature flags. */
export const flagMigrationName = plan => `${migrationName(plan)}-flags`

/** Where the app's migrations are (drizzle.config.ts `out`). */
export const MIGRATIONS_DIR = 'apps/web/migrations'

/**
 * The SQL that deletes `flags` from the database: every organisation's override, then the flag's
 * platform row (the overrides cascade from it too; deleting them first does not lean on that).
 */
export function flagCleanupSql(flags) {
  for (const f of flags) if (!FLAG_KEY.test(f)) throw new Error(`'${f}' is not a feature flag key`)
  const list = flags.map(f => `'${f}'`).join(', ')
  return [
    `-- The feature flags of what \`pnpm examples remove\` took out (${flags.join(', ')}): the code no`,
    "-- longer registers them, so their rows go too, every organisation's overrides with them.",
    `DELETE FROM "tenant_feature_overrides" WHERE "flag_key" IN (${list});--> statement-breakpoint`,
    `DELETE FROM "feature_flags" WHERE "key" IN (${list});`,
    '',
  ].join('\n')
}

/**
 * Write the plan's flag cleanup as the next migration under `MIGRATIONS_DIR`, as
 * `drizzle-kit generate --custom` writes one: the SQL file, its journal entry, and a snapshot that
 * copies the previous one (the schema is unchanged, so the next `db:generate` still diffs from it
 * and writes the DROP TABLEs), which it then replaces. Answers the file written, or null: no flags, no migrations folder,
 * or a migration of that name already there (a removal finished by a second run).
 */
export function writeFlagMigration(root, plan, { now = Date.now(), uuid = randomUUID } = {}) {
  if (!plan.flags?.length) return null
  const dir = path.join(root, MIGRATIONS_DIR)
  const journalFile = path.join(dir, 'meta', '_journal.json')
  if (!fs.existsSync(journalFile)) return null
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'))
  const name = flagMigrationName(plan)
  if (journal.entries.some(e => e.tag.replace(/^\d+_/, '') === name)) return null
  const last = journal.entries.at(-1)
  const idx = last ? last.idx + 1 : 0
  const tag = `${String(idx).padStart(4, '0')}_${name}`
  const prevFile = last && path.join(dir, 'meta', `${last.tag.split('_')[0]}_snapshot.json`)
  if (!prevFile || !fs.existsSync(prevFile)) {
    throw new Error(
      `no snapshot for ${last?.tag ?? 'an empty journal'}: run pnpm db:generate --custom --name ${name} and paste in:\n${flagCleanupSql(plan.flags)}`
    )
  }
  const { id: prevId, prevId: _ignored, ...rest } = JSON.parse(fs.readFileSync(prevFile, 'utf8'))
  const snapshot = { id: uuid(), prevId, ...rest }
  fs.writeFileSync(path.join(dir, `${tag}.sql`), flagCleanupSql(plan.flags))
  fs.writeFileSync(
    path.join(dir, 'meta', `${tag.split('_')[0]}_snapshot.json`),
    JSON.stringify(snapshot, null, 2)
  )
  journal.entries.push({
    idx,
    version: last?.version ?? journal.version,
    when: now,
    tag,
    breakpoints: true,
  })
  fs.writeFileSync(journalFile, JSON.stringify(journal, null, 2))
  pruneSnapshots(dir)
  return `${MIGRATIONS_DIR}/${tag}.sql`
}

/** The plan as the person reads it. `applied` = after `--apply` (the follow-ups only). */
export function renderPlan(root, plan, { applied = false, verbose = false } = {}) {
  const out = []
  if (plan.refused.length) {
    out.push('Refused — nothing written:', ...plan.refused.map(r => `  ✖ ${r}`), '')
    return `${out.join('\n')}\n`
  }
  if (plan.ids.length === 0) {
    out.push('Nothing to remove.')
    if (plan.absent.length) out.push(`Already gone: ${plan.absent.join(', ')}`)
    for (const k of plan.kept) out.push(`Kept: ${k.id} — ${k.reason}`)
    return `${out.join('\n')}\n`
  }
  out.push(`${applied ? 'Removed' : 'Remove'} ${plan.ids.join(', ')}`, '')
  if (plan.absent.length) out.push(`Already gone: ${plan.absent.join(', ')}`, '')
  if (plan.kept.length) {
    out.push('Kept (the command never removes these)')
    for (const k of plan.kept) out.push(`  ${k.id} — ${k.reason}`)
    out.push('')
  }
  if (!applied) {
    if (plan.plugins.length) {
      out.push(
        'Handed to pnpm plugin remove (its own plan: its files, the barrel lines, the surface)'
      )
      for (const id of plan.plugins) out.push(`  pnpm plugin remove ${id} --apply`)
      out.push('')
    }
    if (plan.deletes.length) {
      out.push(`Deletes (${plan.deletes.length} files)`)
      for (const l of summariseDeletes(root, plan.deletes)) out.push(`  ${l}`)
      out.push('')
    }
    if (plan.edited?.length) {
      out.push('Among them, not the package’s version (git keeps them: read before you apply)')
      for (const e of plan.edited)
        out.push(
          `  ${e.file} — ${e.why === 'edited' ? 'edited since it was added' : 'not copied by add: the app’s own file'}`
        )
      out.push('')
    }
    const changed = plan.writes.filter(w => !w.gone && w.before !== w.after)
    if (changed.length || plan.writes.some(w => w.gone)) {
      out.push('Edits (the lines that name them in files they do not own)')
      for (const w of plan.writes) {
        if (w.gone) {
          out.push(`  ${w.file} — not on disk, nothing to edit`)
          continue
        }
        if (!verbose) {
          const gone = w.results.filter(r => !r.found.length).length
          const count = `${w.results.length} edit${w.results.length === 1 ? '' : 's'}`
          out.push(`  ${w.file} — ${count}${gone ? `, ${gone} already gone` : ''}`)
          continue
        }
        out.push(`  ${w.file}`)
        for (const r of w.results) {
          out.push(`    ${describeEdit(r.edit)}${r.found.length ? '' : '  (already gone)'}`)
        }
      }
      out.push('')
    }
    if (plan.run.length) {
      out.push('Then runs')
      for (const c of plan.run) out.push(`  ${c}`)
      out.push('')
    }
    if (plan.flags?.length) {
      out.push(
        'Then writes a migration (the rows a seed or an admin set, in every database it runs on)',
        `  ${MIGRATIONS_DIR}/<next>_${flagMigrationName(plan)}.sql — deletes the feature flags ${plan.flags.join(', ')} and every organisation's override of them`,
        ''
      )
    }
  }
  out.push('Then, by hand')
  let n = 1
  if (plan.tables.length) {
    out.push(
      `  ${n++}. pnpm db:generate --name ${migrationName(plan)}   # read the SQL: DROP TABLE ${plan.tables.join(', ')}`,
      `  ${n++}. pnpm db:migrate${plan.flags?.length ? `   # also deletes the flags ${plan.flags.join(', ')}` : ''}`
    )
  } else if (plan.flags?.length) {
    out.push(`  ${n++}. pnpm db:migrate   # deletes the flags ${plan.flags.join(', ')}`)
  }
  for (const s of plan.steps) out.push(`  ${n++}. ${s}`)
  out.push(`  ${n++}. pnpm gate`)
  if (!applied) out.push('', 'Nothing written. Re-run with --apply to remove them.')
  return `${out.join('\n')}\n`
}

// ---------------------------------------------------------------- writing

/**
 * Write a plan's own part — the deletes and the edits — under `root`, then remove the directories
 * the deletes emptied. The plugins (`pnpm plugin remove`), the `run` commands and the formatting
 * are the caller's. Returns the files rewritten.
 */
export function writePlan(root, plan) {
  if (plan.refused.length) throw new Error(`the plan was refused: ${plan.refused[0]}`)
  const dirs = new Set()
  for (const rel of plan.deletes) {
    fs.rmSync(containedPath(root, rel), { force: true })
    dirs.add(path.posix.dirname(rel))
  }
  const written = []
  for (const w of plan.writes) {
    if (w.gone || w.after === w.before) continue
    fs.writeFileSync(containedPath(root, w.file), w.after)
    written.push(w.file)
  }
  // Deepest first, and up the tree while each directory is empty.
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    let d = dir
    while (d && d !== '.') {
      const abs = path.join(root, d)
      if (!fs.existsSync(abs) || fs.readdirSync(abs).length > 0) break
      fs.rmdirSync(abs)
      d = path.posix.dirname(d)
    }
  }
  return written
}
