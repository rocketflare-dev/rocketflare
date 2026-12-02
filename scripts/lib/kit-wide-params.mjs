/**
 * The wide-parameter measure (docs/plans/hybrid-kit-1-0-step-6.md §6, "The measure"): how many
 * functions in each kit package still take the app's WHOLE database or the app's WHOLE config.
 * Kit repository only (`kitOnly`); reported and checked by `pnpm kit:boundaries`.
 *
 * A package function should take the narrowest view it reads: its package's database view
 * (`KitDatabase`, `AiDatabase`, `AgentsDatabase`, `McpDatabase`) and its package's config slice
 * (`CoreConfig`, `AiConfig`, `AgentsConfig`, `McpConfig`). `Database` and `AppConfig` are the
 * app's types; a package function naming them can be handed nothing narrower, so a package that
 * holds a narrow handle has to cast to call it. This counts what is left, per package and per
 * type:
 *
 * - **A function** is a declaration, an expression, an arrow, a class method, a constructor or an
 *   accessor WITH A BODY. A type-level signature (a function type, a method signature in an
 *   interface, an overload) is not counted: it is a contract other code implements (a unit hook
 *   handed the app's database stays `Database` by design), and the function implementing it is
 *   counted where it is written.
 * - **Names the type** means a parameter's type annotation refers to it anywhere inside:
 *   `db: Database`, `{ db }: { db: Database }`, `Pick<AppConfig, 'X'>`, `AppConfig['X']`,
 *   `cfg: AppConfig | null`. A function with several such parameters counts once.
 * - **The type** is recognised by its import: a local name bound by `import { Database }` /
 *   `import { AppConfig }` (renamed or not) from any module, or named inline by an import type
 *   (`import('@/db/client').Database`). A file that declares its own type of
 *   that name is not counted for it. A type alias of the whole type (`type PluginConfig =
 *   AppConfig`) is not followed: such an alias is a published name, counted by hand when retyped.
 * - **Carriers do not count**: an interface field or a variable typed `Database` is not a
 *   parameter (`c.get('db')`, `JobContext.db`, the handle `openDatabase` returns).
 *
 * Ceilings (`CEILINGS`, below) may only fall, like the boundary baselines: a package above its
 * ceiling fails, and so does one below it, until the ceiling is lowered to the new number in the
 * same commit. They are numbers in this file, not a baseline file (step 6 §6).
 */

import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { analyse } from './kit-boundaries.mjs'
import { KIT_PACKAGES } from './kit-packages.mjs'

/** The two wide types, by the name they are exported under. */
export const WIDE_TYPES = Object.freeze(['Database', 'AppConfig'])

/**
 * The most functions each package may hold that name each wide type. Lower a number when a slice
 * retypes functions; never raise one.
 */
export const CEILINGS = Object.freeze({
  Database: Object.freeze({
    'kit-tools': 10,
    'kit-testkit': 22,
    'kit-evals': 4,
  }),
  AppConfig: Object.freeze({
    'kit-platform-cloudflare': 6,
    'kit-tools': 1,
    'kit-testkit': 1,
    'kit-evals': 3,
  }),
})

const FUNCTION_NODES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

const CODE = /\.(?:tsx?|mts|cts)$/

/** Local names bound to each wide type by an import, minus names the file declares itself. */
function wideNames(program) {
  const names = new Map()
  const declared = new Set()
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const s of stmt.specifiers ?? []) {
        if (s.type !== 'ImportSpecifier') continue
        const imported = s.imported.type === 'Identifier' ? s.imported.name : s.imported.value
        if (WIDE_TYPES.includes(imported)) names.set(s.local.name, imported)
      }
    }
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (
      decl &&
      (decl.type === 'TSTypeAliasDeclaration' || decl.type === 'TSInterfaceDeclaration')
    ) {
      declared.add(decl.id.name)
    }
  }
  for (const d of declared) names.delete(d)
  return names
}

/** The wide types a node (a type annotation) refers to. */
function referenced(node, names, out = new Set()) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const n of node) referenced(n, names, out)
    return out
  }
  if (node.type === 'TSTypeReference' && node.typeName?.type === 'Identifier') {
    const hit = names.get(node.typeName.name)
    if (hit) out.add(hit)
  }
  // `import('…').Database`: the type named inline, with no import line to bind it.
  if (
    node.type === 'TSImportType' &&
    node.qualifier?.type === 'Identifier' &&
    WIDE_TYPES.includes(node.qualifier.name)
  ) {
    out.add(node.qualifier.name)
  }
  for (const key in node) {
    if (key === 'parent') continue
    const v = node[key]
    if (v && typeof v === 'object') referenced(v, names, out)
  }
  return out
}

function paramAnnotations(params) {
  const out = []
  for (const p of params ?? []) {
    const node = p.type === 'TSParameterProperty' ? p.parameter : p
    const target = node.type === 'AssignmentPattern' ? node.left : node
    if (target?.typeAnnotation) out.push(target.typeAnnotation)
    if (target?.type === 'RestElement' && target.argument?.typeAnnotation) {
      out.push(target.argument.typeAnnotation)
    }
  }
  return out
}

/**
 * Every function with a body in one source text whose parameters name a wide type:
 * `[{ name, line, types }]`, `types` sorted.
 */
export function wideFunctions(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const names = wideNames(program)
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const found = []
  const visit = (node, label) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n, label)
      return
    }
    if (FUNCTION_NODES.has(node.type) && node.body) {
      const types = new Set()
      for (const a of paramAnnotations(node.params)) referenced(a, names, types)
      if (types.size > 0) {
        found.push({
          name: node.id?.name ?? label ?? '(anonymous)',
          line: lineOf(node.start),
          types: [...types].sort(),
        })
      }
    }
    for (const key in node) {
      if (key === 'parent' || key === 'typeAnnotation' || key === 'returnType') continue
      const v = node[key]
      if (!v || typeof v !== 'object') continue
      const childLabel =
        node.type === 'VariableDeclarator' && node.id?.type === 'Identifier'
          ? node.id.name
          : (node.type === 'MethodDefinition' || node.type === 'Property') &&
              node.key?.type === 'Identifier'
            ? node.key.name
            : label
      visit(v, childLabel)
    }
  }
  visit(program, null)
  return found
}

/**
 * The measure over one checkout: for each wide type, the count per kit package (every package
 * listed, zeros included) and the functions themselves (`{ file, name, line, group }`).
 */
export function measureWideParams(repoRoot, { files } = {}) {
  const placed = files ?? analyse(repoRoot).files
  const counts = Object.fromEntries(
    WIDE_TYPES.map(t => [t, Object.fromEntries(KIT_PACKAGES.map(p => [p.id, 0]))])
  )
  const functions = Object.fromEntries(WIDE_TYPES.map(t => [t, []]))
  for (const { file, kind, group } of placed) {
    if (kind !== 'package' || !CODE.test(file) || file.endsWith('.d.ts')) continue
    const text = fs.readFileSync(path.join(repoRoot, file), 'utf8')
    for (const fn of wideFunctions(file, text)) {
      for (const t of fn.types) {
        counts[t][group] += 1
        functions[t].push({ file, name: fn.name, line: fn.line, group })
      }
    }
  }
  return { counts, functions }
}

/** The total of one type's per-package counts. */
export const total = byPackage => Object.values(byPackage).reduce((a, b) => a + b, 0)

/**
 * Compare a measure with the ceilings: `[{ type, group, count, ceiling, problem }]`, where
 * `problem` is `over` (a new wide parameter) or `under` (retyped: lower the ceiling).
 */
export function compareCeilings(counts, ceilings = CEILINGS) {
  const out = []
  for (const type of WIDE_TYPES) {
    for (const [group, count] of Object.entries(counts[type])) {
      const ceiling = ceilings[type]?.[group] ?? 0
      if (count > ceiling) out.push({ type, group, count, ceiling, problem: 'over' })
      else if (count < ceiling) out.push({ type, group, count, ceiling, problem: 'under' })
    }
  }
  return out
}

/** One line per package with a count or a ceiling, for the type: `kit-core 203`. */
export function formatMeasure(counts) {
  const lines = []
  for (const type of WIDE_TYPES) {
    const parts = Object.entries(counts[type])
      .filter(([, n]) => n > 0)
      .map(([g, n]) => `${g} ${n}`)
    lines.push(
      `${type}: ${total(counts[type])} function(s) take it${parts.length ? ` (${parts.join(', ')})` : ''}`
    )
  }
  return lines
}
