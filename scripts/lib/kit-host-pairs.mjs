/**
 * The host-pair measure (docs/plans/hybrid-kit-1-0-step-8.md §4, "One carrier instead of two"):
 * how many functions in each kit package still take the app's units and its contracts as two
 * SEPARATE parameters, where one `host` (`HostSlice<K>`, `platform/host.ts`) carries both. Kit
 * repository only (`kitOnly`); reported and checked by `pnpm kit:boundaries`, beside the
 * wide-parameter measure (`./kit-wide-params.mjs`).
 *
 * Two lists travelling as two parameters can come from two compositions (units of one app,
 * contracts of another, or contracts built from a subset of the units); one host value cannot.
 *
 * - **A function** is a declaration, an expression, an arrow, a class method or a constructor
 *   WITH A BODY, as in the wide-parameter measure; exported or not.
 * - **A pair** is two of its top-level parameters, one the units and one the contracts. A
 *   parameter is the units when it is named `units` or its annotation names `CoreUnit`, `Unit` or
 *   `ContractUnit` in an array type; the contracts when it is named `contracts` or its
 *   annotation names `KitContracts`, `KitContractsSlice` or an alias ending in `Contracts`. A
 *   destructured parameter (`{ units, contracts }`) is ONE parameter: a host, not a pair.
 *
 * The rule: none in a package, outside the named exceptions (`PAIR_EXCEPTIONS`) and the packages
 * whose count is still a ceiling (`PAIR_CEILINGS`, the ones not yet moved). An exception that no
 * longer matches a function fails, and so does a ceiling above its package's count or at zero, so
 * neither list outlives what it names.
 */

import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { kitFile } from '../../packages/kit-tools/src/repository/kit-files.mjs'
import { analyse } from './kit-boundaries.mjs'
import { KIT_PACKAGES } from './kit-packages.mjs'

/**
 * Functions that keep the pair BY DESIGN, matched by file and name: `{ file, name, reason }`. Add
 * one only with the reason the two lists cannot travel as one value there. None today.
 */
export const PAIR_EXCEPTIONS = Object.freeze([])

/**
 * Packages not yet moved to one host: their count today is a ceiling, never to rise, and the
 * entry is removed when the package reaches zero. None today: every package takes one host.
 */
export const PAIR_CEILINGS = Object.freeze({})

const FUNCTION_NODES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

const CODE = /\.(?:tsx?|mts|cts)$/
const UNIT_TYPES = new Set(['CoreUnit', 'Unit', 'ContractUnit'])
const CONTRACT_TYPE = /^(?:KitContracts|KitContractsSlice|[A-Z][A-Za-z]*Contracts)$/

function typeNames(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const n of node) typeNames(n, out)
    return out
  }
  if (node.type === 'TSTypeReference') {
    const name =
      node.typeName?.type === 'Identifier'
        ? node.typeName.name
        : node.typeName?.right?.type === 'Identifier'
          ? node.typeName.right.name
          : null
    if (name) out.add(name)
  }
  for (const key in node) {
    if (key === 'parent') continue
    const v = node[key]
    if (v && typeof v === 'object') typeNames(v, out)
  }
  return out
}

/** What a top-level parameter is: `'units'`, `'contracts'` or `null`. */
function roleOf(param) {
  const node = param.type === 'TSParameterProperty' ? param.parameter : param
  const target = node.type === 'AssignmentPattern' ? node.left : node
  if (target?.type !== 'Identifier') return null
  if (target.name === 'units') return 'units'
  if (target.name === 'contracts') return 'contracts'
  const names = typeNames(target.typeAnnotation)
  const annotation = target.typeAnnotation?.typeAnnotation
  const isArray =
    annotation?.type === 'TSArrayType' ||
    (annotation?.type === 'TSTypeOperator' && annotation.typeAnnotation?.type === 'TSArrayType')
  if (isArray && [...names].some(n => UNIT_TYPES.has(n))) return 'units'
  if ([...names].some(n => CONTRACT_TYPE.test(n))) return 'contracts'
  return null
}

/**
 * Every function with a body in one source text taking the units and the contracts as two
 * separate parameters: `[{ name, line, exported }]`.
 */
export function pairFunctions(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const exportedNames = new Set()
  for (const stmt of program.body) {
    if (stmt.type === 'ExportNamedDeclaration' && !stmt.declaration) {
      for (const s of stmt.specifiers ?? []) {
        if (s.local?.type === 'Identifier') exportedNames.add(s.local.name)
      }
    }
  }
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const found = []
  const visit = (node, label, exported) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n, label, exported)
      return
    }
    if (FUNCTION_NODES.has(node.type) && node.body) {
      const roles = new Set((node.params ?? []).map(roleOf).filter(Boolean))
      if (roles.has('units') && roles.has('contracts')) {
        const name = node.id?.name ?? label ?? '(anonymous)'
        found.push({
          name,
          line: lineOf(node.start),
          exported: exported || exportedNames.has(name),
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
      // Exported: a top-level `export function` / `export const f = …`, not what is nested in it.
      const childExported =
        node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration'
          ? true
          : node.type === 'Program' ||
              node.type === 'VariableDeclaration' ||
              node.type === 'VariableDeclarator'
            ? exported
            : false
      visit(v, childLabel, childExported)
    }
  }
  visit(program, null, false)
  return found
}

/**
 * The measure over one checkout: the count per kit package (every package listed, zeros
 * included) and the functions (`{ file, name, line, exported, group }`).
 */
export function measureHostPairs(repoRoot, { files } = {}) {
  const placed = files ?? analyse(repoRoot).files
  const counts = Object.fromEntries(KIT_PACKAGES.map(p => [p.id, 0]))
  const functions = []
  for (const { file, kind, group } of placed) {
    if (kind !== 'package' || !CODE.test(file) || file.endsWith('.d.ts')) continue
    const text = fs.readFileSync(path.join(repoRoot, file), 'utf8')
    for (const fn of pairFunctions(file, text)) {
      counts[group] += 1
      functions.push({ file, group, ...fn })
    }
  }
  return { counts, functions }
}

const exceptionKey = ({ file, name }) => `${file}#${name}`

/**
 * Hold a measure to the lists: `[{ file?, name?, group, problem, … }]`, `problem` one of
 * `unjustified` (a pair in a package with no ceiling, not an exception: take one `host`),
 * `over-ceiling` (a package above its ceiling), `stale` (an exception no function matches) or
 * `stale-ceiling` (a ceiling above its package's count, or a ceiling of zero: lower it, or remove
 * it at zero).
 */
export function comparePairs(
  { counts, functions },
  { exceptions = PAIR_EXCEPTIONS, ceilings = PAIR_CEILINGS } = {}
) {
  const listed = new Set(exceptions.map(exceptionKey))
  const found = new Set()
  const out = []
  const counted = Object.fromEntries(Object.keys(counts).map(g => [g, 0]))
  for (const fn of functions) {
    const key = exceptionKey(fn)
    found.add(key)
    if (listed.has(key)) continue
    counted[fn.group] += 1
    if (!(fn.group in ceilings)) out.push({ ...fn, problem: 'unjustified' })
  }
  for (const [group, ceiling] of Object.entries(ceilings)) {
    const n = counted[group] ?? 0
    if (n > ceiling) out.push({ group, count: n, ceiling, problem: 'over-ceiling' })
    else if (n < ceiling || ceiling === 0) {
      out.push({ group, count: n, ceiling, problem: 'stale-ceiling' })
    }
  }
  for (const e of exceptions) {
    if (!found.has(exceptionKey(e))) out.push({ ...e, problem: 'stale' })
  }
  return out
}

/** One line: `Host pairs: 5 function(s) (kit-ui 5), 5 named exception(s), ceilings: none`. */
export function formatPairs(
  counts,
  { exceptions = PAIR_EXCEPTIONS, ceilings = PAIR_CEILINGS } = {}
) {
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([g, n]) => `${g} ${n}`)
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const cs = Object.entries(ceilings).map(([g, n]) => `${g} ≤ ${n}`)
  return `Host pairs: ${total} function(s) take units and contracts apart${parts.length ? ` (${parts.join(', ')})` : ''}, ${exceptions.length} named exception(s), ceilings: ${cs.length ? cs.join(', ') : 'none'}`
}

const isOfCall = (node, name) =>
  node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === name

/**
 * Every place in one source text that hands the request's units and contracts on side by side:
 * a call whose arguments include `unitsOf(…)` and `contractsOf(…)`, or an object literal with
 * both as property values (a host built by hand). `[{ line, kind }]`, `kind` `call` or `object`.
 */
export function pairSites(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const found = []
  const both = nodes =>
    nodes.some(n => isOfCall(n, 'unitsOf')) && nodes.some(n => isOfCall(n, 'contractsOf'))
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n)
      return
    }
    if (node.type === 'CallExpression' && both(node.arguments ?? [])) {
      found.push({ line: lineOf(node.start), kind: 'call' })
    }
    if (node.type === 'ObjectExpression') {
      const values = (node.properties ?? []).filter(p => p.type === 'Property').map(p => p.value)
      if (both(values)) found.push({ line: lineOf(node.start), kind: 'object' })
    }
    for (const key in node) {
      if (key === 'parent') continue
      const v = node[key]
      if (v && typeof v === 'object') visit(v)
    }
  }
  visit(program)
  return found
}

/**
 * The one file that may build a host from the two request helpers, `hostOf` itself: by package and
 * subpath (`./kit-files.mjs`).
 */
export const HOST_OF_FILE = 'kit-core/http/middleware/host'

/**
 * The call sites over the kit's packages and the shell (an installed plugin's files are its own
 * repository's), `hostOf` excepted: `[{ file, group, line, kind }]`. The rule is none: a route
 * hands on `hostOf(c)`.
 */
export function measurePairSites(repoRoot, { files } = {}) {
  const placed = files ?? analyse(repoRoot).files
  const hostOf = kitFile(HOST_OF_FILE, { repoRoot })
  const out = []
  for (const { file, group } of placed) {
    if (!CODE.test(file) || file.endsWith('.d.ts')) continue
    const text = fs.readFileSync(path.join(repoRoot, file), 'utf8')
    if (file === hostOf) continue
    if (!text.includes('unitsOf') || !text.includes('contractsOf')) continue
    for (const site of pairSites(file, text)) out.push({ file, group, ...site })
  }
  return out
}
