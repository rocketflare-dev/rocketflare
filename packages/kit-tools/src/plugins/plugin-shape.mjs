/**
 * The shape a plugin takes before it is split into a sealed engine and copied examples
 * (docs/CONCEPTS.md §16, "The shape before the split"). `pnpm plugin check` reports each finding as a WARNING:
 * nothing here changes its exit code, because a released plugin cannot satisfy a rule
 * retroactively. The same rules become failures when the plugins move into packages.
 *
 * Each rule is the kit's own, applied to a plugin's trees:
 *
 * - `fat-route`   the thin-route rule (`routeReasons`, `./thin-rules.mjs`) over every source file
 *                 of the plugin that makes a router;
 * - `fat-page`    the thin-pages rule (`pageReasons`, the same one `pnpm kit:thin-pages` holds the
 *                 kit's pages to) over the plugin's pages: each file a `lazy(() => import(…))` of
 *                 its UI tree loads (but its blocks: `ui/components/`, `ui/hooks/`, `ui/lib/`),
 *                 and every file under its `ui/pages/`. A plugin's transport is
 *                 `api` from `@/plugins/api/ui`; its route table is its `ui/index.ts`;
 * - `platform`    a binding the KIT declares read off an env object (`./binding-reads.mjs`, the
 *                 boundary lint's rule; the plugin's own `plugin.json` bindings are its to read),
 *                 an import of `cloudflare:*`, or `caches.default` / `caches.open`;
 * - `role-name`   a role compared or listed by name (`=== 'owner'`, `eq(col, 'admin')`,
 *                 `['member', 'admin']`), which an app's added role never matches
 *                 (.claude/skills/rf-how-do-i/roles.md §9);
 * - `actorless`   a call of a plugin-API function that has an `…As` form taking the actor
 *                 (`recordActivity` → `recordActivityAs`), when the name is not already reported
 *                 as deprecated;
 * - `deprecated-member`  a deprecated member the ledger rows cannot show by name: the UI request
 *                 options `showSuccessToast` / `successMessage` (only as an option of the kit's
 *                 `api` client, never a field of the plugin's own).
 *
 * Test files (under `tests/`, or `*.test.*` / `*.spec.*`) are not judged: a test sets up bindings,
 * names roles and drives routes on purpose. Pure: sources in, findings out.
 */

import { readBindings } from './binding-reads.mjs'
import {
  CODE,
  pageReasons,
  parse,
  ROUTE_LIMITS,
  routeReasons,
  valueImports,
} from './thin-rules.mjs'

/** The rules, in report order. */
export const SHAPE_RULES = Object.freeze([
  'fat-route',
  'fat-page',
  'platform',
  'role-name',
  'actorless',
  'deprecated-member',
])

/** The plugin UI entry a page imports its transport from. */
const PLUGIN_UI_ENTRY = '@/plugins/api/ui'
const PLUGIN_UI_FILE = 'apps/web/src/plugins/api/ui.ts'

const ROLE_NAMES = ['owner', 'admin', 'member', 'support']
const DEPRECATED_MEMBERS = Object.freeze([
  {
    name: 'showSuccessToast',
    option: true,
    fix: 'delete it: the kit shows errors only, so a success needs no toast',
  },
  {
    name: 'successMessage',
    option: true,
    fix: 'delete it: the kit shows errors only, so a success needs no toast',
  },
])

/**
 * The rules a manifest may record an exception to (`shapeExceptions`), each with the field that says what
 * it is about: a file of the plugin, or a tool by the name the check gives it.
 */
export const EXCEPTION_KEYS = Object.freeze({
  'role-name': 'file',
  'vendor-credential': 'file',
  'unasked-change': 'tool',
  'connect-tab': 'file',
})
export const EXCEPTABLE_RULES = Object.freeze(Object.keys(EXCEPTION_KEYS))

const EXCEPTION_EXAMPLES = EXCEPTABLE_RULES.map(
  rule => `{ "rule": "${rule}", "${EXCEPTION_KEYS[rule]}": "…", "reason": "…" }`
).join(' or ')

/**
 * The TYPE problems of a manifest's `shapeExceptions`, as `pluginManifestProblems` reports every
 * field (`{ field, problem, fix }`): a list of `{ rule, file | tool, reason }`, `rule` one of
 * `EXCEPTABLE_RULES`, `reason` one line. What a rule misreads, or a choice it asks a reason for, is
 * declared once, and `plugin check` shows it as a note instead of a finding on every run.
 */
export function shapeExceptionProblems(m) {
  if (m?.shapeExceptions === undefined) return []
  const fix = `set "shapeExceptions" to a list of ${EXCEPTION_EXAMPLES}`
  if (!Array.isArray(m.shapeExceptions)) {
    return [
      { field: 'shapeExceptions', problem: 'declares shapeExceptions as other than a list', fix },
    ]
  }
  const out = []
  for (const e of m.shapeExceptions) {
    const about = Object.hasOwn(EXCEPTION_KEYS, e?.rule ?? '') ? e[EXCEPTION_KEYS[e.rule]] : null
    const ok =
      typeof about === 'string' &&
      about.trim() !== '' &&
      typeof e.reason === 'string' &&
      e.reason.trim() !== '' &&
      !/\n/.test(e.reason) &&
      e.reason.length <= 200
    if (!ok) {
      out.push({
        field: 'shapeExceptions',
        problem: `carries the entry ${JSON.stringify(e)}`,
        fix: `${fix}, the reason on one line of at most 200 characters`,
      })
    }
  }
  return out
}

/** The recorded exceptions of a manifest that parse, as `{ rule, file, reason }`. */
export const shapeExceptionsOf = m =>
  Array.isArray(m?.shapeExceptions) && shapeExceptionProblems(m).length === 0
    ? m.shapeExceptions
    : []

/**
 * The folders a plugin's own code is in, in an app: its package's `src/`, and what its record's `paths` lay
 * into the app (`apps/web/src/plugins/<id>/**`). Not the package's pristine `scaffold/`, nor its skills.
 */
export const ownSourceDirs = (packageDir, paths) => [
  `${packageDir}/src`,
  ...(paths ?? [])
    .filter(p => p.startsWith('apps/'))
    .map(p => p.replace(/\/\*\*$/, ''))
    .filter(p => !p.includes('*')),
]

/** A test file is never judged by these rules. */
export const isTestFile = file =>
  /(^|\/)tests\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)

/**
 * Comments out, strings kept (a `//` inside a URL string stays), so prose never counts. A block
 * comment keeps its line breaks, so an offset in the result is on the source's line.
 */
const code = text =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ''))
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length

/** `a/b/../c` → `a/c`, POSIX. */
function normalise(p) {
  const out = []
  for (const part of p.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

/** A relative specifier against the plugin's own files, probing the usual extensions. */
function resolveIn(files, importer, specifier) {
  if (specifier === PLUGIN_UI_ENTRY) return PLUGIN_UI_FILE
  if (!specifier.startsWith('.')) return null
  const dir = importer.split('/').slice(0, -1).join('/')
  const base = normalise(`${dir}/${specifier}`)
  for (const ext of ['', '.ts', '.tsx', '.mts', '/index.ts', '/index.tsx']) {
    if (files.has(base + ext)) return base + ext
  }
  return null
}

/**
 * Every shape finding for one plugin, each `{ severity: 'warn', rule, file, line, problem, fix }`.
 *
 * `sources`: `[{ file, text }]`, repo-relative, the plugin's own files (any tree). `kitBindings`:
 * the binding names the kit declares (`bindingNames`); `ownBindings`: the ones this plugin's
 * `plugin.json` declares, which it may read. `actorForms`: `[{ entry, symbol, replacement }]`, a
 * name the plugin imports whose entry also has an `…As` form.
 */
export function shapeProblems(
  pluginId,
  sources,
  { kitBindings = new Set(), ownBindings = new Set(), actorForms = [] } = {}
) {
  const out = []
  const warn = (rule, file, line, problem, fix) =>
    out.push({ severity: 'warn', rule, pluginId, file, line, problem, fix })
  const judged = sources.filter(s => CODE.test(s.file) && !/\.d\.ts$/.test(s.file))
  const files = new Set(judged.map(s => s.file))
  const programs = new Map()
  const programOf = s => {
    if (!programs.has(s.file)) {
      try {
        programs.set(s.file, parse(s.file, s.text))
      } catch {
        programs.set(s.file, null)
      }
    }
    return programs.get(s.file)
  }
  const uiRoot = `apps/web/src/plugins/${pluginId}/ui/`
  const routeTable = [`${uiRoot}index.ts`, `${uiRoot}index.tsx`].find(f => files.has(f)) ?? null

  // Pages: what the UI tree loads lazily (but its components), and everything under `ui/pages/`.
  // A loader (`load: () => import(…)`, a route's, Home card's or header item's) loads lazily too.
  const pages = new Set(judged.filter(s => s.file.startsWith(`${uiRoot}pages/`)).map(s => s.file))
  // Which file loads each page lazily: that file is the page's route table, whether it is the UI
  // entry itself, the mount the entry imports its routes from (`scaffold.mounts.ui`) or the
  // scaffold's UI assembly beside the `ui/` folder (`ui.ts`, `scaffold.assembly.ui`).
  const uiAssembly = [`${uiRoot.slice(0, -1)}.ts`, `${uiRoot.slice(0, -1)}.tsx`]
  const loaders = new Map()
  for (const s of judged.filter(x => x.file.startsWith(uiRoot) || uiAssembly.includes(x.file))) {
    for (const m of code(s.text).matchAll(
      /(?:lazy\(\s*|\bload\s*:\s*)(?:async\s*)?\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/g
    )) {
      const target = resolveIn(files, s.file, m[1])
      // A lazily loaded COMPONENT (`ui/components/`) is a block the plugin keeps, not a page.
      if (target && !/\/ui\/(components|hooks|lib)\//.test(target)) {
        pages.add(target)
        if (!loaders.has(target)) loaders.set(target, s.file)
      }
    }
  }
  // Who imports what, inside the plugin (tests excluded): the page rule's `widget` reason.
  const importers = new Map()
  for (const s of judged.filter(x => !isTestFile(x.file))) {
    const program = programOf(s)
    if (!program) continue
    for (const imp of valueImports(program)) {
      const target = resolveIn(files, s.file, imp.specifier)
      if (!target || target === s.file || target === PLUGIN_UI_FILE) continue
      const list = importers.get(target) ?? []
      list.push({ file: s.file, names: imp.names })
      importers.set(target, list)
    }
  }
  const pageRules = {
    pagesRoot: `${uiRoot}pages/`,
    sourceRoot: `apps/web/src/plugins/${pluginId}/`,
    routeTable,
    callsServer: (target, names) => target === PLUGIN_UI_FILE && names.has('api'),
    holdsCache: () => false,
  }

  for (const s of judged) {
    if (isTestFile(s.file)) continue
    const program = programOf(s)
    if (!program) continue

    const route = routeReasons({ file: s.file, text: s.text, program })
    if (route && route.reasons.length > 0) {
      const fat = route.handlers.filter(h => h.fat)
      warn(
        'fat-route',
        s.file,
        fat[0]?.line ?? null,
        `is a fat route: ${route.reasons.map(r => `${r.reason} (${r.why.slice(0, 2).join('; ')}${r.why.length > 2 ? `; +${r.why.length - 2}` : ''})`).join(', ')}; ${fat.length} of ${route.handlers.length} handlers`,
        'move the query, the access check and the helpers into a service of the plugin the route calls with the request context whole (`ctx`), so the service asserts its own action; a handler reads the request, calls one service and answers' +
          ` (under ${ROUTE_LIMITS.handlerLines} lines)`
      )
    }

    if (pages.has(s.file)) {
      const reasons = pageReasons({
        file: s.file,
        text: s.text,
        program,
        resolve: (importer, specifier) => {
          const file = resolveIn(files, importer, specifier)
          return file ? { file } : null
        },
        importers: importers.get(s.file) ?? [],
        rules: { ...pageRules, routeTable: loaders.get(s.file) ?? routeTable },
      })
      if (reasons.length > 0) {
        warn(
          'fat-page',
          s.file,
          null,
          `is a fat page: ${reasons.map(r => `${r.reason} (${r.why.slice(0, 2).join('; ')})`).join(', ')}`,
          'move server calls and cache handling into a hook of the plugin (`ui/hooks/`), reusable parts into a component (`ui/components/`) that imports only declared entries; a page is layout and choices'
        )
      }
    }

    const reads = readBindings(program, kitBindings, offset => lineAt(s.text, offset)).filter(
      r => !ownBindings.has(r.name)
    )
    const stripped = code(s.text)
    const cf = [...stripped.matchAll(/from\s+['"](cloudflare:[\w-]+)['"]/g)].map(m => m[1])
    const caches = [...stripped.matchAll(/\bcaches\.(default|open)\b/g)].map(m => `caches.${m[1]}`)
    if (reads.length + cf.length + caches.length > 0) {
      warn(
        'platform',
        s.file,
        reads[0]?.line ?? null,
        `uses the platform directly: ${[...reads.map(r => `reads ${r.name}${r.typeOnly ? ' (type)' : ''} off env`), ...cf.map(c => `imports ${c}`), ...caches].join(', ')}`,
        "go through the context (`ctx.platform`, `ctx.storage()`, `ctx.enqueue`) where the kit offers one; a plugin reads only the bindings its own plugin.json declares, and a capability the context lacks is the kit's gap to report"
      )
    }

    const uses = roleUses(program, s.text)
    if (uses.comparisons.length + uses.lists.length > 0) {
      const first = Math.min(...uses.comparisons, ...uses.lists)
      warn(
        'role-name',
        s.file,
        lineAt(s.text, first),
        `names roles: ${uses.comparisons.length} comparison(s) with a role's name, ${uses.lists.length} list(s) of role names — an app's added role matches none of them`,
        "ask the matrix instead: `ctx.can(action, subject)`, the plugin's own `grants`, `ctx.isAdmin` / `seesAllRows` for row visibility (.claude/skills/rf-how-do-i/roles.md §9)"
      )
    }

    for (const form of actorForms) {
      const locals = importedLocals(program, form.entry, form.symbol)
      let calls = 0
      let first = null
      for (const local of locals) {
        for (const m of stripped.matchAll(new RegExp(`(?<![\\w$.])${local}\\s*\\(`, 'g'))) {
          calls++
          first ??= m.index
        }
      }
      if (calls > 0) {
        warn(
          'actorless',
          s.file,
          lineAt(stripped, first),
          `calls ${form.symbol} (${calls}×), which records no actor`,
          `call ${form.replacement}(…, ctx.actor) on a kit that has it`
        )
      }
    }

    const options = requestOptionKeys(program)
    for (const m of DEPRECATED_MEMBERS) {
      const hits = m.option
        ? (options.get(m.name) ?? []).map(index => ({ index }))
        : [...stripped.matchAll(m.re)]
      if (hits.length > 0) {
        warn(
          'deprecated-member',
          s.file,
          lineAt(s.text, hits[0].index),
          `uses ${m.name} (${hits.length}×), which is deprecated`,
          m.fix
        )
      }
    }
  }
  return out
}

/** The entries the kit's UI request client is imported from. */
const REQUEST_CLIENT_ENTRIES = new Set([
  PLUGIN_UI_ENTRY,
  '@/plugins/api/ui-kit',
  '@/plugins/api/ui-wiring',
  '@/ui/lib/api-client',
])
const REQUEST_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'upload'])

/**
 * The keys of the kit's REQUEST OPTIONS a source writes: `name → [offsets]` for every property of
 * an object literal that is the options of a call of the kit's client (`api.post(url, body, {…})`,
 * `api` imported from the kit's UI entry, under any local name), of an object constant such a call
 * is passed, or of an object typed `ApiRequestOptions`. The same names anywhere else (a field of
 * the plugin's own contract, a form's text) are the plugin's own and are not counted.
 */
function requestOptionKeys(program) {
  const clients = new Set()
  const optionTypes = new Set()
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || !REQUEST_CLIENT_ENTRIES.has(stmt.source?.value)) {
      continue
    }
    for (const sp of stmt.specifiers ?? []) {
      if (sp.type !== 'ImportSpecifier') continue
      const imported = sp.imported?.name ?? sp.imported?.value
      if (imported === 'api' && sp.importKind !== 'type') clients.add(sp.local.name)
      if (imported === 'ApiRequestOptions') optionTypes.add(sp.local.name)
    }
  }
  const objects = new Set()
  const constants = new Map()
  const named = []
  const typeName = t => {
    const n = t?.typeAnnotation ?? t
    return n?.type === 'TSTypeReference' ? (n.typeName?.name ?? null) : null
  }
  const walk = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) walk(n)
      return
    }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
      const init = node.init?.type === 'TSAsExpression' ? node.init.expression : node.init
      if (init?.type === 'ObjectExpression') {
        constants.set(node.id.name, init)
        if (optionTypes.has(typeName(node.id.typeAnnotation))) objects.add(init)
      }
    }
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.object?.type === 'Identifier' &&
      clients.has(node.callee.object.name) &&
      REQUEST_METHODS.has(node.callee.property?.name)
    ) {
      // `get(url, options)`; every other method `(url | target, body, options)`.
      const a = node.arguments[node.callee.property.name === 'get' ? 1 : 2]
      if (a?.type === 'ObjectExpression') objects.add(a)
      else if (a?.type === 'Identifier') named.push(a.name)
    }
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
      const value = node[key]
      if (value && typeof value === 'object') walk(value)
    }
  }
  walk(program)
  for (const name of named) {
    const obj = constants.get(name)
    if (obj) objects.add(obj)
  }
  const out = new Map()
  for (const obj of objects) {
    for (const p of obj.properties) {
      if (p.type !== 'Property' || p.computed) continue
      const key = p.key?.name ?? p.key?.value
      if (typeof key !== 'string') continue
      out.set(key, [...(out.get(key) ?? []), p.key.start])
    }
  }
  return out
}

/**
 * Where a source NAMES ROLES: `{ comparisons, lists }`, each a list of source offsets. A string
 * `'owner' | 'admin' | 'member' | 'support'` counts only when the code around it is about a role —
 * the other side of a comparison, another argument of the call it is passed to, the receiver of
 * `.includes`, or the name it is bound to (a property key, a variable) mentions `role`:
 * `m.role === 'admin'`, `eq(t.role, 'owner')`, `inArray(t.role, ['admin', 'member'])`,
 * `ROLES.includes(x)`, `roles: ['admin', 'member']`, `role: z.enum([...])`, and an SQL template
 * whose text names a role column. The same words as a plugin's own values (an audience label, a
 * stored measure name) are not roles, and are left alone. A list is two or more of the names.
 */
export function roleUses(program, text) {
  const comparisons = []
  const lists = []
  const src = node => (node ? text.slice(node.start, node.end) : '')
  const ROLE_WORD = /role/i
  const isRoleString = n => n?.type === 'Literal' && ROLE_NAMES.includes(n.value)
  const roleList = n => n?.type === 'ArrayExpression' && n.elements.filter(isRoleString).length >= 2
  // The context a value sits in: the nearest name or operand that says what it is.
  const aboutRole = (node, parents) => {
    let child = node
    for (let i = parents.length - 1, depth = 0; i >= 0 && depth < 4; i--, depth++) {
      const p = parents[i]
      switch (p.type) {
        case 'BinaryExpression':
        case 'LogicalExpression':
          if (ROLE_WORD.test(src(p.left === child ? p.right : p.left))) return true
          break
        case 'CallExpression':
        case 'NewExpression':
          if (ROLE_WORD.test(src(p.callee))) return true
          if (p.arguments.some(a => a !== child && ROLE_WORD.test(src(a)))) return true
          break
        case 'MemberExpression':
          // `['admin', 'member'].includes(m.role)`: the call's arguments are read one level up.
          break
        case 'Property':
          return ROLE_WORD.test(String(p.key?.name ?? p.key?.value ?? ''))
        case 'VariableDeclarator':
          return ROLE_WORD.test(p.id?.name ?? '')
        case 'AssignmentExpression':
          return ROLE_WORD.test(src(p.left))
        case 'ExpressionStatement':
        case 'ReturnStatement':
        case 'BlockStatement':
        case 'ArrowFunctionExpression':
        case 'FunctionDeclaration':
          return false
      }
      child = p
    }
    return false
  }
  const SQL_ROLE = new RegExp(`(?:[!=]?=|<>|\\bIN\\s*\\()\\s*'(?:${ROLE_NAMES.join('|')})'`, 'i')
  const parents = []
  const walk = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) walk(n)
      return
    }
    if (isRoleString(node)) {
      const parent = parents.at(-1)
      const inList = parent?.type === 'ArrayExpression'
      const compared = parent?.type === 'BinaryExpression' && /^[!=]==?$/.test(parent.operator)
      const argument =
        (parent?.type === 'CallExpression' || parent?.type === 'NewExpression') &&
        parent.arguments.includes(node)
      if ((compared || argument) && !inList && aboutRole(node, parents)) {
        comparisons.push(node.start)
      }
    }
    if (roleList(node) && aboutRole(node, parents)) lists.push(node.start)
    if (node.type === 'TemplateLiteral' && ROLE_WORD.test(src(node))) {
      if (node.quasis.some(q => SQL_ROLE.test(q.value?.raw ?? ''))) comparisons.push(node.start)
    }
    parents.push(node)
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
      const value = node[key]
      if (value && typeof value === 'object') walk(value)
    }
    parents.pop()
  }
  walk(program)
  return { comparisons, lists }
}

/** The local names `symbol` is imported under from `entry` (`import { a as b }` → `b`). */
function importedLocals(program, entry, symbol) {
  const out = []
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.source?.value !== entry) continue
    for (const s of stmt.specifiers ?? []) {
      if (s.type !== 'ImportSpecifier') continue
      const imported = s.imported?.name ?? s.imported?.value
      if (imported === symbol && s.importKind !== 'type') out.push(s.local.name)
    }
  }
  return out
}
