/**
 * The `with:` rule for kit packages (docs/plans/hybrid-kit-1-0-step-6.md §6, "The `with:` rule").
 *
 * A package types its database as its own view (`KitDatabase<S>`, `db/client.ts`), whose schema is
 * the package's slice and the slices below it. A `with:` over a relation that is not declared in
 * one of those slices still compiles on the view, and the field comes back typed `never`: drizzle
 * accepts the key and the result is unusable, so the compiler never says so. That includes the
 * relation PARTS (`db/schema/pkg/<package>-relations.ts`): they are spread into the shell's one
 * `relations()` call per table, so they exist on the app's `Database` and on no package's view.
 *
 * So a `db.query.<table>.findFirst|findMany({ with: … })` in a package file may name, at every
 * level, only a relation a `relations(<table>, …)` call declares in a file of the same package or
 * a lower one. Read without a type checker, so it is a rule about NAMES:
 *
 * - a declaration is `relations(<identifier>, … => ({ <key>: one|many(<identifier>, …), … }))`;
 *   the table is the first identifier (the export `db.query` names it by), the relation the key,
 *   and its target the identifier `one`/`many` is called with;
 * - a use is a call of `findFirst` or `findMany` on `<anything>.query.<table>` with an object
 *   argument holding `with`; nested `with:` objects are followed through the target table;
 * - `with: { x: true }` and `with: { x: { … } }` both name `x`; a spread or computed key is
 *   reported as unreadable rather than passed.
 *
 * Pure but for the caller's reading of files; `oxc-parser` only.
 */
import { parseSync } from 'oxc-parser'

const FINDERS = new Set(['findFirst', 'findMany'])

function parse(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  return program
}

function each(node, fn) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) each(n, fn)
    return
  }
  fn(node)
  for (const key in node) {
    if (key === 'parent') continue
    const v = node[key]
    if (v && typeof v === 'object') each(v, fn)
  }
}

const keyName = p =>
  p.type === 'Property' && !p.computed
    ? p.key.type === 'Identifier'
      ? p.key.name
      : p.key.type === 'Literal'
        ? String(p.key.value)
        : null
    : null

/** The object an arrow or function returns, if it returns one literally. */
function returnedObject(fn) {
  if (!fn || !['ArrowFunctionExpression', 'FunctionExpression'].includes(fn.type)) return null
  let body = fn.body
  if (body?.type === 'ParenthesizedExpression') body = body.expression
  if (body?.type === 'ObjectExpression') return body
  if (body?.type === 'BlockStatement') {
    const ret = body.body.find(s => s.type === 'ReturnStatement')
    let arg = ret?.argument
    if (arg?.type === 'ParenthesizedExpression') arg = arg.expression
    if (arg?.type === 'ObjectExpression') return arg
  }
  return null
}

/** Every relation a file declares: `[{ table, name, target }]` (`target` null when unread). */
export function declaredRelations(file, text) {
  const out = []
  each(parse(file, text), node => {
    if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier') return
    if (node.callee.name !== 'relations') return
    const [table, config] = node.arguments
    if (table?.type !== 'Identifier') return
    const obj = returnedObject(config)
    for (const p of obj?.properties ?? []) {
      const name = keyName(p)
      if (!name) continue
      const call = p.value
      const target =
        call?.type === 'CallExpression' && call.arguments[0]?.type === 'Identifier'
          ? call.arguments[0].name
          : null
      out.push({ table: table.name, name, target })
    }
  })
  return out
}

/**
 * Every `with:` path a file's `db.query` calls name: `[{ table, path, line }]`, one per relation
 * named at any depth (`path` is the chain of relation names from `table`). A key that cannot be
 * read (a spread, a computed key, a `with` that is not an object literal) is `{ table, path,
 * line, unreadable: true }`.
 */
export function withUses(file, text) {
  const out = []
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const walkWith = (table, prefix, withNode, line) => {
    if (withNode?.type !== 'ObjectExpression') {
      out.push({ table, path: prefix, line, unreadable: true })
      return
    }
    for (const p of withNode.properties) {
      const name = keyName(p)
      if (!name) {
        out.push({ table, path: prefix, line, unreadable: true })
        continue
      }
      const path = [...prefix, name]
      out.push({ table, path, line })
      if (p.value?.type === 'ObjectExpression') {
        const nested = p.value.properties.find(q => keyName(q) === 'with')
        if (nested) walkWith(table, path, nested.value, line)
      }
    }
  }
  each(parse(file, text), node => {
    if (node.type !== 'CallExpression') return
    const callee = node.callee
    if (callee?.type !== 'MemberExpression' || callee.computed) return
    if (!FINDERS.has(callee.property?.name)) return
    const tableAccess = callee.object
    if (tableAccess?.type !== 'MemberExpression' || tableAccess.computed) return
    const query = tableAccess.object
    if (query?.type !== 'MemberExpression' || query.computed || query.property?.name !== 'query')
      return
    const arg = node.arguments[0]
    if (arg?.type !== 'ObjectExpression') return
    const withProp = arg.properties.find(p => keyName(p) === 'with')
    if (withProp) walkWith(tableAccess.property.name, [], withProp.value, lineOf(node.start))
  })
  return out
}

/**
 * The rule over a set of package files. `files`: `[{ file, text, rank }]`, `rank` the package's
 * place in the order (lowest first); `declarations`: `[{ file, text, rank }]`, every file whose
 * `relations()` calls may be visible to a package (a package's own schema files; the shell's are
 * passed with `rank: Infinity`, so they are never visible). Answers the violations:
 * `[{ file, line, table, path, reason }]`.
 */
export function withViolations({ files, declarations }) {
  const relations = []
  for (const d of declarations) {
    for (const r of declaredRelations(d.file, d.text)) relations.push({ ...r, rank: d.rank })
  }
  const out = []
  const seen = new Set()
  for (const f of files) {
    for (const use of withUses(f.file, f.text)) {
      if (use.unreadable) {
        out.push({ ...use, file: f.file, reason: 'a `with:` the guard cannot read' })
        continue
      }
      let table = use.table
      let reason = null
      let bad = []
      for (const name of use.path) {
        bad = [...bad, name]
        const rel = relations.find(r => r.table === table && r.name === name && r.rank <= f.rank)
        if (!rel) {
          const elsewhere = relations.some(r => r.table === table && r.name === name)
          reason = elsewhere
            ? `\`${table}.${name}\` is declared only above this package (or by the shell)`
            : `\`${table}.${name}\` is declared by no relations() call this package can see`
          break
        }
        table = rel.target
      }
      const key = `${f.file}:${use.line}:${use.table}.${bad.join('.')}`
      if (reason && !seen.has(key)) {
        seen.add(key)
        out.push({ file: f.file, line: use.line, table: use.table, path: bad, reason })
      }
    }
  }
  return out
}
