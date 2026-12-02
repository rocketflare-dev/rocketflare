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
 *                 (docs/ROLES.md §9);
 * - `actorless`   a call of a plugin-API function that has an `…As` form taking the actor
 *                 (`recordActivity` → `recordActivityAs`), when the name is not already reported
 *                 as deprecated;
 * - `deprecated-member`  a deprecated member the ledger rows cannot show by name: the UI request
 *                 options `showSuccessToast` / `successMessage`, `api.postForm`, the CLI client's
 *                 `postForm`, and a `ServerPlugin`'s `uploadPaths` / `uploadLimits`.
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
const ROLE_RE = new RegExp(
  [
    `(?:[!=]==|\\bIN\\s*\\(|\\bincludes\\(|\\beq\\([^()]*?,)\\s*['"](?:${ROLE_NAMES.join('|')})['"]`,
    `['"](?:${ROLE_NAMES.join('|')})['"]\\s*[!=]==`,
  ].join('|'),
  'g'
)

const DEPRECATED_MEMBERS = Object.freeze([
  {
    name: 'showSuccessToast',
    re: /\bshowSuccessToast\s*:/g,
    fix: 'delete it: the kit shows errors only, so a success needs no toast',
  },
  {
    name: 'successMessage',
    re: /\bsuccessMessage\s*:/g,
    fix: 'delete it: the kit shows errors only, so a success needs no toast',
  },
  {
    name: 'api.postForm',
    re: /\bapi\s*\.\s*postForm\b/g,
    fix: 'upload through a declared upload target: `api.upload(target, file)` (`uploadTargets`)',
  },
  {
    name: 'uploadPaths',
    re: /(?<![.\w$])uploadPaths\s*:/g,
    fix: 'declare an upload target (`uploadTargets`): the kit presigns, checks and confirms the upload',
  },
  {
    name: 'uploadLimits',
    re: /(?<![.\w$])uploadLimits\s*:/g,
    fix: 'declare an upload target (`uploadTargets`) with its own size limit',
  },
  {
    name: 'postForm',
    re: /(?<!\bapi\s*)\.\s*postForm\s*[<(]/g,
    fix: "use the CLI client's `upload(target, file)` against an `uploadTargets` entry",
  },
])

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
  const pages = new Set(judged.filter(s => s.file.startsWith(`${uiRoot}pages/`)).map(s => s.file))
  // Which file loads each page lazily: that file is the page's route table, whether it is the UI
  // entry itself or the mount the entry imports its routes from (`scaffold.mounts.ui`).
  const loaders = new Map()
  for (const s of judged.filter(x => x.file.startsWith(uiRoot))) {
    for (const m of code(s.text).matchAll(
      /lazy\(\s*(?:async\s*)?\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/g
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

    const roles = [...stripped.matchAll(ROLE_RE)]
    let lists = 0
    let firstList = null
    for (const node of literalArrays(program)) {
      const named = node.elements.filter(
        e => e?.type === 'Literal' && typeof e.value === 'string' && ROLE_NAMES.includes(e.value)
      )
      if (named.length >= 2) {
        lists++
        firstList ??= node.start
      }
    }
    if (roles.length + lists > 0) {
      // Both on the source's line: `code` keeps every line break, and a list's offset is the
      // parser's, into the source itself.
      const lines = [
        ...(roles[0] ? [lineAt(stripped, roles[0].index)] : []),
        ...(firstList === null ? [] : [lineAt(s.text, firstList)]),
      ]
      warn(
        'role-name',
        s.file,
        lines.length > 0 ? Math.min(...lines) : null,
        `names roles: ${roles.length} comparison(s) with a role's name, ${lists} list(s) of role names — an app's added role matches none of them`,
        "ask the matrix instead: `ctx.can(action, subject)`, the plugin's own `grants`, `ctx.isAdmin` / `seesAllRows` for row visibility (docs/ROLES.md §9)"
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

    for (const m of DEPRECATED_MEMBERS) {
      const hits = [...stripped.matchAll(m.re)]
      if (hits.length > 0) {
        warn(
          'deprecated-member',
          s.file,
          lineAt(stripped, hits[0].index),
          `uses ${m.name} (${hits.length}×), which is deprecated`,
          m.fix
        )
      }
    }
  }
  return out
}

/** Every array literal in a program. */
function literalArrays(program) {
  const out = []
  const walk = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) walk(n)
      return
    }
    if (node.type === 'ArrayExpression') out.push(node)
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue
      const value = node[key]
      if (value && typeof value === 'object') walk(value)
    }
  }
  walk(program)
  return out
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
