/**
 * The wide-parameter measure: how many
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
 * - **Carrier fields do not count**: an interface field or a variable typed `Database` is not a
 *   parameter (`c.get('db')`, `JobContext.db`, the handle `openDatabase` returns).
 *
 * The rule: none, outside the named carriers (`CARRIERS`, below), and outside the packages whose
 * code is an app's once copied (`APP_CODE_PACKAGES`: the examples, typed as an app domain is). Every kit package takes its own
 * view and slice, so a function that names a wide type is either a CARRIER in function form (it
 * hands the app's handle or config on to app or plugin code typed against the app's whole type: a
 * unit's seed hook, a plugin's public-site declaration), listed by file and name with its reason,
 * or it is unretyped and fails. An entry that no longer matches a function fails too, so the list
 * cannot outlive what it names. `pnpm kit:boundaries` reports each entry.
 */

import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { analyse } from './kit-boundaries.mjs'
import { APP_CODE_PACKAGES, KIT_PACKAGES } from './kit-packages.mjs'

/** The two wide types, by the name they are exported under. */
export const WIDE_TYPES = Object.freeze(['Database', 'AppConfig'])

/**
 * The functions that take a wide type BY DESIGN: each hands the app's database or config on to
 * code written against the app's whole type, so a narrower parameter would only move the widening
 * to an `asAppDatabase` / `asAppConfig` call over a handle that was the app's all along. Matched by
 * type, file and function name. Add one only with the callee that needs the whole type named.
 */
export const CARRIERS = Object.freeze([
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-ai/src/chat/chat-turn.ts',
    name: 'chatToolsFor',
    reason:
      "hands the stream's (or the approval route's) database to every unit's `tools(ctx)` builder (`AgentToolContext.db`), which a plugin or domain writes against its own tables",
  }),
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-tools/src/seed/seed-features.ts',
    name: 'runPluginSeedHooks',
    reason:
      "hands the app's database to every unit's `hooks.seed` / `hooks.seedDemo` (`SeedUnit`), which a plugin or domain writes against its own tables",
  }),
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-tools/src/seed/seed.ts',
    name: 'seedDemo',
    reason:
      "writes kit-core, kit-ai and kit-agents rows, then hands the same handle to every unit's `hooks.seedDemo` through `runPluginSeedHooks`",
  }),
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-testkit/src/internal/events.ts',
    name: 'deliverEvents',
    reason:
      "`@testkit/integration`: hands the test's handle to the real jobs consumer as `createDb`, so every subscriber's handler (a plugin's, an app's) receives it as `JobContext.db`",
  }),
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-testkit/src/internal/events.ts',
    name: 'runQueuedJobs',
    reason:
      "`@testkit/integration`: hands the test's handle to the real jobs consumer as `createDb`, so a queued job of any one type (a webhook's `integrations.inbox`, a plugin's own) runs as it does in production",
  }),
  Object.freeze({
    type: 'Database',
    file: 'packages/kit-testkit/src/internal/events.ts',
    name: 'runQueued',
    reason:
      "`@testkit/integration`: hands the test's handle to the real jobs consumer as `createDb`, so a queued job of any one type (a webhook's `integrations.inbox`, a plugin's own) runs as it does in production",
  }),
  Object.freeze({
    type: 'AppConfig',
    file: 'packages/kit-tools/src/dev/agent-replay.ts',
    name: 'borrowModels',
    reason:
      "hands the app's config to the app's own platform builder (`ReplayApp.platform`, the entry's `kit.platform`), which may read any of it",
  }),
  Object.freeze({
    type: 'AppConfig',
    file: 'packages/kit-testkit/src/fixtures/plugins.ts',
    name: 'publicSiteClaims',
    reason:
      "hands the app's config to each plugin's `publicSites.hosts(config)` and `csp(host, config, path)`, declared on the plugin type against `AppConfig`",
  }),
])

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
    // An example is an app domain's code, typed against the app's whole database as one is.
    if (APP_CODE_PACKAGES.includes(group)) continue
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

const carrierKey = ({ type, file, name }) => `${type} ${file}#${name}`

/**
 * Hold a measure's functions to the carriers: `[{ type, file, name, line?, group?, problem }]`,
 * where `problem` is `unjustified` (a function not in the list: type it with its package's view
 * or slice) or `stale` (an entry no function matches: remove it).
 */
export function compareCarriers(functions, carriers = CARRIERS) {
  const listed = new Set(carriers.map(carrierKey))
  const found = new Set()
  const out = []
  for (const type of WIDE_TYPES) {
    for (const fn of functions[type] ?? []) {
      const key = carrierKey({ type, ...fn })
      found.add(key)
      if (!listed.has(key)) out.push({ type, ...fn, problem: 'unjustified' })
    }
  }
  for (const c of carriers) {
    if (!found.has(carrierKey(c))) {
      out.push({ type: c.type, file: c.file, name: c.name, problem: 'stale' })
    }
  }
  return out
}

/** One line per type: `Database: 3 function(s) take it (kit-tools 2, kit-testkit 1), 3 named carrier(s)`. */
export function formatMeasure(counts, carriers = CARRIERS) {
  const lines = []
  for (const type of WIDE_TYPES) {
    const parts = Object.entries(counts[type])
      .filter(([, n]) => n > 0)
      .map(([g, n]) => `${g} ${n}`)
    const named = carriers.filter(c => c.type === type).length
    lines.push(
      `${type}: ${total(counts[type])} function(s) take it${parts.length ? ` (${parts.join(', ')})` : ''}, ${named} named carrier(s)`
    )
  }
  return lines
}
