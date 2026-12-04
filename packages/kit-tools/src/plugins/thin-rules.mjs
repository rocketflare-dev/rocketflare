/**
 * The thin-route and thin-page rules (`.claude/rules/api.md` "Routes are thin", the UI rule's
 * thin pages), shared by the kit's own measure (`pnpm kit:thin-pages`, kit repository only) and
 * `pnpm plugin check` (`./plugin-shape.mjs`), which holds a plugin's routes and pages to the same
 * rules. What makes a page fat is `pageReasons`' list of reasons; what makes a route fat is
 * `routeReasons`'. Pure: no I/O but `walkFiles`.
 */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// The parser, loaded on first use rather than at the top, so `pnpm plugin` still loads in a
// checkout with no `node_modules` (as `./surface.mjs` does). Only a parse needs it installed.
const require = createRequire(import.meta.url)
let cachedParseSync = null
const parseSync = (...args) => {
  cachedParseSync ??= require('oxc-parser').parseSync
  return cachedParseSync(...args)
}

import { kitFile } from '../repository/kit-files.mjs'
import { APP_SOURCE } from '../repository/source-roots.mjs'

/** The folder measured. The plan's pages are the kit's; a domain's or plugin's are its own. */
export const PAGES_ROOT = `${APP_SOURCE}/ui/pages/`
/** The source scanned for importers of a page file (tests excluded on purpose). */
export const SOURCE_ROOT = `${APP_SOURCE}/`
/** The route table: importing a page from it is what a page is for, not reuse. */
export const ROUTE_TABLE = `${APP_SOURCE}/ui/App.tsx`

export const REASONS = Object.freeze(['api', 'query', 'access', 'state', 'hook', 'logic', 'widget'])

/**
 * The UI's transports and cache, where the `api` and `query` rules look: kit-ui's modules, named
 * by key (`./kit-files.mjs`) so the rules find them wherever the package sits. A page's import
 * is compared with these after it resolves, so a path that names no file here would let every
 * server call through: `kitFile` throws instead.
 */
const API_KEYS = [
  'kit-ui/api/api-client',
  'kit-ui/streams/sse',
  'kit-ui/streams/aguiStream',
  'kit-ui/streams/runAguiStream',
  'kit-ui/streams/internal/websocketClient',
]
const QUERY_KEYS = ['kit-ui/api/query-keys', 'kit-ui/api/queryClient']
/**
 * What a transport exports that calls nothing: reading an error, raising a toast. A page may
 * import these; anything else of an API module is a server call.
 */
const PASSIVE_BY_KEY = [
  [
    'kit-ui/api/api-client',
    new Set(['ApiError', 'isApiError', 'parseErrorBody', 'showToast', 'showErrorToast']),
  ],
  ['kit-ui/streams/aguiStream', new Set(['AiNotConfiguredError', 'isAiNotConfigured'])],
]

let uiModules = null
/** `{ api, passive, query }`: the files of the modules above, resolved once, on first use. */
export function kitUiModules() {
  uiModules ??= {
    api: API_KEYS.map(key => kitFile(key)),
    passive: new Map(PASSIVE_BY_KEY.map(([key, names]) => [kitFile(key), names])),
    query: QUERY_KEYS.map(key => kitFile(key)),
  }
  return uiModules
}

/**
 * Where the page rule looks, for one tree. The kit's own pages are judged with these; a plugin's
 * pages (`./plugin-shape.mjs`) with its own: its transport is `api` from the plugin UI entry, its
 * pages folder is its own, and its route table is its UI entry.
 */
export const KIT_PAGE_RULES = Object.freeze({
  pagesRoot: PAGES_ROOT,
  sourceRoot: SOURCE_ROOT,
  routeTable: ROUTE_TABLE,
  /** `(target, names) → true` when this value import calls the server. */
  callsServer: (target, names) => {
    const { api, passive } = kitUiModules()
    return api.includes(target) && [...names].some(n => !(passive.get(target) ?? new Set()).has(n))
  },
  /** `(target) → true` when this value import holds the query cache. */
  holdsCache: target => kitUiModules().query.includes(target),
})

export const ROLE_LITERALS = new Set(['owner', 'admin', 'member', 'support'])
export const ACCESS_CALLS = new Set(['can', 'cannot', 'isAdminLevel'])
export const LIMITS = Object.freeze({
  effects: 2,
  states: 7,
  logicLines: 25,
  importers: 2,
  helperLines: 5,
})

export const CODE = /\.(ts|tsx|mts|js|jsx|mjs)$/
export const IGNORE = /(\.d\.ts|\.md)$/

export function walkFiles(abs, out = []) {
  if (!fs.existsSync(abs)) return out
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(abs, entry.name)
    if (entry.isDirectory()) walkFiles(full, out)
    else if (CODE.test(entry.name) && !IGNORE.test(entry.name)) out.push(full)
  }
  return out
}

export const rel = (root, abs) => path.relative(root, abs).split(path.sep).join('/')

/** Every node under `node`, depth first, with its parent. */
export function visit(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) visit(child, fn, parent)
    return
  }
  if (typeof node.type === 'string') fn(node, parent)
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue
    const value = node[key]
    if (value && typeof value === 'object')
      visit(value, fn, typeof node.type === 'string' ? node : parent)
  }
}

const calleeName = callee => {
  if (!callee) return null
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && !callee.computed) return callee.property?.name ?? null
  if (callee.type === 'ChainExpression') return calleeName(callee.expression)
  return null
}

const unwrap = n => {
  let node = n
  while (
    node &&
    (node.type === 'ChainExpression' ||
      node.type === 'ParenthesizedExpression' ||
      node.type === 'TSNonNullExpression' ||
      node.type === 'TSAsExpression')
  ) {
    node = node.expression
  }
  return node
}

const isRoleRef = n => {
  const node = unwrap(n)
  if (!node) return false
  if (node.type === 'Identifier') return node.name === 'role'
  if (node.type === 'MemberExpression' && !node.computed) return node.property?.name === 'role'
  return false
}

const isRoleLiteral = n => {
  const node = unwrap(n)
  return node?.type === 'Literal' && typeof node.value === 'string' && ROLE_LITERALS.has(node.value)
}

/** `x.role === 'owner'` (any equality operator, either side). */
function isRoleComparison(node) {
  if (node?.type !== 'BinaryExpression') return false
  if (!['===', '!==', '==', '!='].includes(node.operator)) return false
  return (
    (isRoleRef(node.left) && isRoleLiteral(node.right)) ||
    (isRoleRef(node.right) && isRoleLiteral(node.left))
  )
}

/** One access term: a role comparison, `can(…)`-style call, or `isGlobalAdmin`. */
function isAccessTerm(n) {
  const node = unwrap(n)
  if (!node) return false
  if (isRoleComparison(node)) return true
  if (node.type === 'UnaryExpression' && node.operator === '!') return isAccessTerm(node.argument)
  if (node.type === 'CallExpression') return ACCESS_CALLS.has(calleeName(node.callee) ?? '')
  if (node.type === 'Identifier') return node.name === 'isGlobalAdmin'
  if (node.type === 'MemberExpression' && !node.computed) {
    return node.property?.name === 'isGlobalAdmin'
  }
  return false
}

/** The operands of a chain of `&&` / `||`, flattened. */
function logicalOperands(node, out = []) {
  const n = unwrap(node)
  if (n?.type === 'LogicalExpression' && (n.operator === '&&' || n.operator === '||')) {
    logicalOperands(n.left, out)
    logicalOperands(n.right, out)
  } else out.push(n)
  return out
}

const isComponentName = name => /^[A-Z]/.test(name)
const isHookName = name => /^use[A-Z0-9]/.test(name)

/** Top-level functions: `function f`, `const f = () =>`, `const f = function`, exported or not. */
export function topLevelFunctions(program) {
  const out = []
  for (const stmt of program.body) {
    const decl =
      stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportDefaultDeclaration'
        ? stmt.declaration
        : stmt
    if (!decl) continue
    if (decl.type === 'FunctionDeclaration' && decl.id?.name) {
      out.push({ name: decl.id.name, start: decl.start, end: decl.end })
    } else if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        const init = unwrap(d.init)
        if (
          d.id?.type === 'Identifier' &&
          init &&
          (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')
        ) {
          out.push({ name: d.id.name, start: d.start, end: d.end })
        }
      }
    }
  }
  return out
}

/**
 * What one file exports that counts as reusable: a component, a hook, or a function of
 * `LIMITS.helperLines` lines or more (a one-line path builder is data, not a widget). Never data
 * or types. `text` gives line numbers.
 */
function exportedCode(program, text) {
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const fns = new Set(
    topLevelFunctions(program)
      .filter(
        f =>
          isComponentName(f.name) ||
          isHookName(f.name) ||
          lineOf(f.end) - lineOf(f.start) + 1 >= LIMITS.helperLines
      )
      .map(f => f.name)
  )
  const names = []
  for (const stmt of program.body) {
    if (stmt.type === 'ExportDefaultDeclaration') {
      names.push('default')
    } else if (stmt.type === 'ExportNamedDeclaration' && stmt.exportKind !== 'type') {
      const d = stmt.declaration
      if (d?.type === 'FunctionDeclaration' && fns.has(d.id?.name)) names.push(d.id.name)
      else if (d?.type === 'VariableDeclaration') {
        for (const v of d.declarations) if (fns.has(v.id?.name)) names.push(v.id.name)
      } else if (!d && !stmt.source) {
        for (const s of stmt.specifiers ?? []) {
          if (s.exportKind !== 'type' && fns.has(s.local?.name)) names.push(s.exported?.name)
        }
      }
    }
  }
  return new Set(names)
}

/** Value imports of a file: `{ specifier, names: Set<string> }` (`default`, `*` or the name). */
export function valueImports(program) {
  const out = []
  visit(program, node => {
    if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
      const names = new Set()
      for (const s of node.specifiers ?? []) {
        if (s.importKind === 'type') continue
        if (s.type === 'ImportDefaultSpecifier') names.add('default')
        else if (s.type === 'ImportNamespaceSpecifier') names.add('*')
        else names.add(s.imported?.name ?? s.imported?.value)
      }
      // A side-effect import (`import './x'`) has no specifiers and still loads the module.
      if (names.size > 0 || (node.specifiers ?? []).length === 0) {
        out.push({ specifier: node.source.value, names })
      }
    } else if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
      node.source &&
      node.exportKind !== 'type'
    ) {
      out.push({ specifier: node.source.value, names: new Set(['*']) })
    } else if (node.type === 'ImportExpression' && node.source?.type === 'Literal') {
      out.push({ specifier: node.source.value, names: new Set(['*']) })
    }
  })
  return out
}

export function parse(file, text) {
  const result = parseSync(file, text, { sourceType: 'module' })
  if (result.errors?.length) {
    throw new Error(`${file}: ${result.errors[0].message ?? 'parse error'}`)
  }
  return result.program
}

/**
 * The fat reasons of one page file, each with its evidence. `importers` are reuse sites. A page is
 * layout and choices: route params, composition, wiring of its components and hooks, copy. It is
 * FAT, one reason per kind, when:
 *
 * - `api`     it talks to the server itself: imports the API client's callers (anything of
 *             kit-ui's `api/api-client` but its error type and toasts), a stream or socket
 *             transport (kit-ui's `streams/sse`, `streams/aguiStream`, `streams/runAguiStream`,
 *             `streams/websocketClient`, `@ag-ui/*`), or calls `fetch` / `new EventSource` / `new WebSocket`. Server calls
 *             live in a resource hook.
 *             Reading an error (`ApiError`, `isAiNotConfigured`) or raising a toast is not.
 * - `query`   it defines cache behaviour: a value import from `@tanstack/react-query`, or of the
 *             query keys or the module-level client (kit-ui's `api/query-keys`, `api/queryClient`). Queries,
 *             mutations and invalidation live in a resource hook.
 * - `access`  it decides who may do what: a comparison of a `role` with a tenant role literal
 *             (`owner`, `admin`, `member`, `support`), or one expression combining two or more
 *             access terms (`can(…)`, `cannot(…)`, `isAdminLevel(…)`, `isGlobalAdmin`, a role
 *             comparison). A single `can('update', 'Member')` deciding what to SHOW is a choice and
 *             stays; a rule built from several is a policy, and lives in a hook a test can pin.
 * - `state`   it runs a state machine: a `useReducer`, two or more effects (`useEffect`,
 *             `useLayoutEffect`), or seven or more `useState` cells in the file.
 * - `hook`    it declares a hook (`function useX`, `const useX =`) at the top level. Hooks live in
 *             `ui/hooks` or beside the component that owns them in `ui/components`.
 * - `logic`   its top-level functions that are neither components nor hooks span 25 lines or more:
 *             rules, models and formatting a page should call, not hold.
 * - `widget`  it exports a component, a hook or a function of five lines or more that other code
 *             reuses: imported (a value import) by two or more files other than `ui/App.tsx`, or
 *             by any file outside the pages folder. Tests do not count as importers. A page's own
 *             parts, imported by that page alone, are its layout and stay.
 *
 * A file with no reason is THIN. Thresholds are heuristics, stated so a verdict can be argued
 * with. Types (`import type`, a `.ts` file of types or plain data) never make a page fat. `rules`
 * says where the pages are and what their transport is (`KIT_PAGE_RULES` for the kit's own; a
 * plugin's: `./plugin-shape.mjs`).
 */
export function pageReasons({
  file,
  text,
  program,
  resolve,
  importers = [],
  rules = KIT_PAGE_RULES,
}) {
  const prog = program ?? parse(file, text)
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const found = new Map()
  const add = (reason, why) => {
    const list = found.get(reason) ?? []
    if (!list.includes(why)) list.push(why)
    found.set(reason, list)
  }

  for (const imp of valueImports(prog)) {
    const spec = imp.specifier
    const target = resolve(file, spec)
    const to = target?.file ?? null
    // An error type, an error reader or a toast is not a server call: only the callers are.
    if (to && rules.callsServer(to, imp.names)) add('api', `imports ${spec}`)
    if (spec.startsWith('@ag-ui/')) add('api', `imports ${spec}`)
    if (to && rules.holdsCache(to)) add('query', `imports ${spec}`)
    if (spec === '@tanstack/react-query') {
      add('query', `imports ${[...imp.names].sort().join(', ')} from ${spec}`)
    }
  }

  let states = 0
  let effects = 0
  const accessSeen = new Set()
  visit(prog, (node, parent) => {
    if (node.type === 'CallExpression') {
      const name = calleeName(node.callee)
      if (name === 'fetch' && node.callee.type === 'Identifier') {
        add('api', `calls fetch (line ${lineOf(node.start)})`)
      }
      if (name === 'useState') states++
      if (name === 'useEffect' || name === 'useLayoutEffect') effects++
      if (name === 'useReducer') add('state', `useReducer (line ${lineOf(node.start)})`)
    }
    if (node.type === 'NewExpression') {
      const name = calleeName(node.callee)
      if (name === 'EventSource' || name === 'WebSocket') {
        add('api', `new ${name} (line ${lineOf(node.start)})`)
      }
    }
    if (isRoleComparison(node)) {
      accessSeen.add(node.start)
      add('access', `role comparison (line ${lineOf(node.start)})`)
    }
    if (
      node.type === 'LogicalExpression' &&
      !(parent?.type === 'LogicalExpression') &&
      logicalOperands(node).filter(isAccessTerm).length >= 2
    ) {
      add('access', `combined access rule (line ${lineOf(node.start)})`)
    }
  })
  if (effects >= LIMITS.effects) add('state', `${effects} effects`)
  if (states >= LIMITS.states) add('state', `${states} useState cells`)

  let logicLines = 0
  const helpers = []
  for (const fn of topLevelFunctions(prog)) {
    if (isHookName(fn.name)) {
      add('hook', `declares ${fn.name}`)
    } else if (!isComponentName(fn.name)) {
      logicLines += lineOf(fn.end) - lineOf(fn.start) + 1
      helpers.push(fn.name)
    }
  }
  if (logicLines >= LIMITS.logicLines) {
    add('logic', `${logicLines} lines of helpers (${helpers.join(', ')})`)
  }

  const reusable = exportedCode(prog, text)
  if (reusable.size > 0) {
    const byFile = new Map()
    for (const i of importers) {
      if (i.file === rules.routeTable) continue
      const names = byFile.get(i.file) ?? new Set()
      for (const n of i.names) names.add(n)
      byFile.set(i.file, names)
    }
    const reusers = [...byFile].map(([f, names]) => ({ file: f, names }))
    const outside = reusers.filter(i => !i.file.startsWith(rules.pagesRoot))
    const using = reusers.filter(i => [...i.names].some(n => n === '*' || reusable.has(n)))
    const outsideUsing = outside.filter(i => [...i.names].some(n => n === '*' || reusable.has(n)))
    if (using.length >= LIMITS.importers || outsideUsing.length > 0) {
      add('widget', `reused by ${using.map(i => i.file.replace(rules.sourceRoot, '')).join(', ')}`)
    }
  }

  return REASONS.filter(r => found.has(r)).map(r => ({ reason: r, why: found.get(r) }))
}

// ---------------------------------------------------------------- thin routes

/** Why a route file is fat, in report order. */
export const ROUTE_REASONS = Object.freeze(['query', 'guard', 'access', 'logic', 'long'])
export const ROUTE_LIMITS = Object.freeze({ helperLines: 25, handlerLines: 40 })

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'on'])
const DB_METHODS = new Set([
  'select',
  'selectDistinct',
  'insert',
  'update',
  'delete',
  'execute',
  'transaction',
])
const GUARD_CALLS = new Set(['guardPermission', 'guardOwner'])
const LEVEL_CALLS = new Set(['isAdminLevel', 'isOwnerLevel', 'seesAllRows'])
const ACCESS_FLAGS = new Set(['isAdmin', 'isOwner', 'isGlobalAdmin'])

const isDbHandle = node => {
  const n = unwrap(node)
  if (n?.type === 'Identifier') return n.name === 'db' || n.name === 'tx'
  if (n?.type === 'MemberExpression' && !n.computed) return n.property?.name === 'db'
  return false
}

/** `x` of `x.get(…).post(…)`: the object a chain of route registrations starts from. */
const chainRoot = node => {
  let n = node
  while (n?.type === 'CallExpression' && n.callee?.type === 'MemberExpression') n = n.callee.object
  return n
}

/** A router made in this file: `createRouter()`, `new Hono()`, either chained. */
const isRouterInit = node => {
  const root = chainRoot(unwrap(node))
  if (root?.type === 'CallExpression') return calleeName(root.callee) === 'createRouter'
  if (root?.type === 'NewExpression') return calleeName(root.callee) === 'Hono'
  return false
}

/**
 * The thin-route rule, over one source file. The kit's own routes are held to it by review
 * (`.claude/rules/api.md` "Routes are thin"); measured by it, they are thin but for the protocol
 * routers (AG-UI, MCP, OAuth, identity events, the socket) and the health ping. A route file is one that makes a router
 * (`createRouter()`, `new Hono()`); anything else answers `null`. A handler reads the request,
 * calls one service and answers, so a file is FAT, one reason per kind, when:
 *
 * - `query`   it queries itself: a value import from `drizzle-orm`, the kit's tables
 *             (`@/db/schema/kit`) or a `db/` schema module, or a call of `select`, `insert`,
 *             `update`, `delete`, `execute` or `transaction` on `db`, `tx` or `x.db`, or of
 *             `rows()` / `transaction()`;
 * - `guard`   it makes the access check itself: `ctx.guard(…)`, `ctx.can(…)`, `guardPermission`,
 *             `guardOwner`. The check belongs in the service the route calls, which takes the
 *             request's context and asserts its own action, so a rewritten route cannot drop it;
 * - `access`  it decides by role: a comparison of a `role` with a role's name, a read of
 *             `isAdmin` / `isOwner` / `isGlobalAdmin`, or `isAdminLevel` / `isOwnerLevel` /
 *             `seesAllRows`;
 * - `logic`   its top-level functions that register no handler span 25 lines or more;
 * - `long`    one handler spans 40 lines or more.
 *
 * `handlers` lists each registration (`router.get('/x', …)`, whatever the path is written as: a
 * string, a template literal, a constant, `on(method, path, …)`) with `fat`: a `query`, `guard` or
 * `access` finding inside it, or its length. Thresholds are heuristics, stated so a verdict can be
 * argued with, as the page rule's are.
 */
export function routeReasons({ file, text, program }) {
  const prog = program ?? parse(file, text)
  const lineOf = offset => text.slice(0, offset).split('\n').length
  const routers = new Set()
  visit(prog, node => {
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      if (isRouterInit(node.init)) routers.add(node.id.name)
    }
  })
  if (routers.size === 0) return null

  const found = new Map()
  const at = []
  const add = (reason, why, offset) => {
    const list = found.get(reason) ?? []
    if (!list.includes(why)) list.push(why)
    found.set(reason, list)
    if (offset !== undefined) at.push(offset)
  }

  // A handler is a registration whatever its path is written as: a string, a template literal
  // (`${BASE}/notes`), a constant, or any other expression (named by its source text).
  const constants = new Map()
  visit(prog, node => {
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      constants.set(node.id.name, node.init)
    }
  })
  const routePath = (arg, seen = new Set()) => {
    const n = unwrap(arg)
    if (!n) return null
    if (n.type === 'Literal') return typeof n.value === 'string' ? n.value : null
    if (n.type === 'TemplateLiteral') {
      return n.quasis
        .map((q, i) => {
          const e = n.expressions[i]
          if (!e) return q.value.cooked ?? q.value.raw
          const inner = routePath(e, seen)
          return (q.value.cooked ?? q.value.raw) + (inner ?? `\${${text.slice(e.start, e.end)}}`)
        })
        .join('')
    }
    if (n.type === 'Identifier' && constants.has(n.name) && !seen.has(n.name)) {
      seen.add(n.name)
      return routePath(constants.get(n.name), seen) ?? n.name
    }
    if (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') return null
    return text.slice(n.start, n.end)
  }

  const handlers = []
  visit(prog, node => {
    if (node.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression') return
    const method = node.callee.property?.name
    if (!ROUTE_METHODS.has(method)) return
    const root = chainRoot(node.callee.object)
    const fromRouter =
      (root?.type === 'Identifier' && routers.has(root.name)) ||
      ((root?.type === 'CallExpression' || root?.type === 'NewExpression') && isRouterInit(root))
    if (!fromRouter) return
    // `on(method, path, …)`; every other method `(path, …)`.
    const path = routePath(node.arguments[method === 'on' ? 1 : 0])
    if (path === null) return
    const fn = [...node.arguments]
      .reverse()
      .find(a => a?.type === 'ArrowFunctionExpression' || a?.type === 'FunctionExpression')
    handlers.push({
      method,
      path,
      line: lineOf(node.start),
      lines: fn ? lineOf(fn.end) - lineOf(fn.start) + 1 : 0,
      start: fn?.start ?? node.start,
      end: fn?.end ?? node.end,
    })
  })

  for (const imp of prog.body.filter(s => s.type === 'ImportDeclaration')) {
    if (imp.importKind === 'type') continue
    const values = (imp.specifiers ?? []).filter(s => s.importKind !== 'type')
    if (values.length === 0) continue
    const spec = imp.source.value
    if (spec === 'drizzle-orm' || spec.startsWith('drizzle-orm/')) {
      add('query', `imports ${values.map(s => s.local?.name).join(', ')} from ${spec}`)
    } else if (spec === '@/db/schema/kit' || /(^|\/)db(\/schema)?(\/|$)/.test(spec)) {
      add('query', `imports tables from ${spec}`)
    }
  }

  visit(prog, node => {
    if (node.type === 'CallExpression') {
      const name = calleeName(node.callee)
      const line = lineOf(node.start)
      if (node.callee?.type === 'MemberExpression') {
        if (DB_METHODS.has(name) && isDbHandle(node.callee.object)) {
          add('query', `db.${name} (line ${line})`, node.start)
        }
        if (name === 'guard' || name === 'can') {
          add('guard', `.${name}(…) (line ${line})`, node.start)
        }
      } else if (node.callee?.type === 'Identifier') {
        if (name === 'rows' || name === 'transaction') {
          add('query', `${name}(…) (line ${line})`, node.start)
        }
        if (GUARD_CALLS.has(name)) add('guard', `${name} (line ${line})`, node.start)
      }
      if (LEVEL_CALLS.has(name)) add('access', `${name} (line ${line})`, node.start)
    }
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      ACCESS_FLAGS.has(node.property?.name)
    ) {
      add('access', `${node.property.name} (line ${lineOf(node.start)})`, node.start)
    }
    if (isRoleComparison(node)) {
      add('access', `role comparison (line ${lineOf(node.start)})`, node.start)
    }
  })

  const holdsHandler = fn => handlers.some(h => h.start >= fn.start && h.end <= fn.end)
  let helperLines = 0
  const helpers = []
  for (const fn of topLevelFunctions(prog)) {
    if (holdsHandler(fn)) continue
    helperLines += lineOf(fn.end) - lineOf(fn.start) + 1
    helpers.push(fn.name)
  }
  if (helperLines >= ROUTE_LIMITS.helperLines) {
    add('logic', `${helperLines} lines of helpers (${helpers.join(', ')})`)
  }
  for (const h of handlers.filter(x => x.lines >= ROUTE_LIMITS.handlerLines)) {
    add('long', `${h.method.toUpperCase()} ${h.path} is ${h.lines} lines`)
  }

  return {
    handlers: handlers.map(({ start, end, ...h }) => ({
      ...h,
      fat: h.lines >= ROUTE_LIMITS.handlerLines || at.some(o => o >= start && o <= end),
    })),
    reasons: ROUTE_REASONS.filter(r => found.has(r)).map(r => ({ reason: r, why: found.get(r) })),
  }
}
