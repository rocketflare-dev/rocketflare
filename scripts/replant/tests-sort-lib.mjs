/**
 * The replant's rules for tests (docs/plans/hybrid-kit-1-0-phase-b4.md Part 5.3, decision R11;
 * docs/plans/hybrid-kit-1-0.md §18 "Roles"): what happens to each kit test a copy changed, to its
 * own tests, and to the test helpers they import. Pure but for the parser: texts and lookups in,
 * verdicts and texts out. The command is `./tests-sort.mjs`.
 *
 * A kit test the copy changed, by its home (`scripts/lib/test-homes.json`, carried on the
 * inventory's record), the first rule that holds deciding:
 *
 *   1. no home known                     an item, with the three texts
 *   2. an app home (scaffold, conformance, example), present in the 1.0 tree
 *                                        the copy's version is the app's file; an item to reconcile
 *                                        it with 1.0's, with the three texts
 *      an app home the 1.0 tree lacks (its example is not in the replant)
 *                                        dropped, with a line
 *   3. kit-only (the kit's own default composition)
 *                                        dropped, with a line naming what holds it in the app
 *   4. a package home, and the test pins the kit's makeup that 1.0 made app data (the role matrix,
 *      the nav and Home, the registries: `MAKEUP_PINS`)
 *                                        dropped, with a line naming the seam that holds it now;
 *                                        when the copy's whole change is new blocks, those are
 *                                        the app's and are extracted as in 6 first
 *   5. a package home, and the copy's version imports a sealed kit file it edited
 *                                        an item linked to that edit's item: the test travels
 *                                        with its edit
 *   6. a package home, and the copy added whole `describe`/`it`/`test` blocks (a title the kit's
 *      file at the pin does not have)    those blocks extracted, through the parser, to an own
 *                                        test file beside the old path (`<name>.app.test.ts`);
 *                                        anything else the copy changed is an item
 *   7. a package home, anything else     an item, with the three texts
 *
 * "The three texts" are the kit's file at the pin (in the copy's names), the copy's, and 1.0's,
 * written beside the replant's state. A kit test the copy did not change is dropped: it lives in
 * its package now.
 *
 * Kit repository only (`kitOnly`).
 */
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { importSpecifiers } from '../../packages/kit-tools/src/repository/source-roots.mjs'

/**
 * Kit tests that pin the kit's own makeup, which 1.0 made the app's data: a copy changed them to
 * match its own makeup, so its change has a seam in 1.0, and the test is dropped. By 0.x path, then
 * by name.
 */
export const MAKEUP_PINS = Object.freeze([
  {
    re: /^apps\/web\/tests\/config\/(permissions|domain-roles)\.test\.ts$|(^|\/)(abilities|roles?|role-matrix)[^/]*\.test\.[cm]?[jt]sx?$/,
    seam: 'the role matrix: in 1.x it is app data, cells in `src/kit.ts` (`withCells`) and roles in `APP_ROLES` (`packages/shared/src/units.ts`); `pnpm web roles:table` and the roles conformance suite hold it',
  },
  {
    re: /^apps\/web\/tests\/ui\/(sidenav|navigation-entries|assembly-nav|assembly-units|home)\.test\.tsx?$|(^|\/)(nav|navigation|side-?nav|user-menu)[^/]*\.test\.[cm]?[jt]sx?$/,
    seam: "the nav and the Home page: in 1.x they are the app's, its units' nav entries (`src/app-ui.ts`) and its own pages",
  },
  {
    re: /^apps\/web\/tests\/config\/(prompt-keys|event-names)-registry\.test\.ts$|(^|\/)[^/]*registr(y|ies)[^/]*\.test\.[cm]?[jt]sx?$/,
    seam: 'the registries (jobs, crons, tools, prompts, events): in 1.x the app registers its own through its domain (`defineDomain` in `src/<slug>/`)',
  },
])

/** The makeup seam a test path pins, or null. */
export const makeupPinOf = p => MAKEUP_PINS.find(m => m.re.test(p))?.seam ?? null

/**
 * The documented public replacement of a test kit module an app's test may no longer import
 * (`packages/kit-testkit/README.md`, "What an app's test drives the kit's engines with"). Keyed by
 * the module's 1.0 export key.
 */
export const TESTKIT_REPLACEMENTS = Object.freeze({
  './internal/agent-runs': '@testkit/fixtures/agent-runs',
  './internal/agent-directory': '@testkit/fixtures/agent-runs',
})

// ---- imports ------------------------------------------------------------------------------------

const MOCKS = /vi\.(?:mock|doMock|unmock|importActual|importMock)\(\s*['"]([^'"]+)['"]/g
const EXTENSIONS = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '.js',
  '/index.ts',
  '/index.tsx',
  '/index.mjs',
]

/** Every module a file names: static, dynamic and `vi.mock`-style. */
export function specifiersOf(code, file) {
  let found = []
  try {
    found = importSpecifiers(code, file).map(s => s.specifier)
  } catch {
    found = []
  }
  return [...new Set([...found, ...[...code.matchAll(MOCKS)].map(m => m[1])])]
}

/**
 * The 0.x kit file a specifier names from `from`, or null: the 0.x aliases (`@/` → `apps/web/src/`,
 * `@testkit/` → `apps/web/tests/kit/`, `@<scope>/shared/` → `packages/shared/src/`) and relative
 * paths, against the pin's files.
 */
export function resolveAtPin(spec, from, { has, scope }) {
  let base = null
  if (spec.startsWith('@/')) base = `apps/web/src/${spec.slice(2)}`
  else if (spec.startsWith('@testkit/'))
    base = `apps/web/tests/kit/${spec.slice('@testkit/'.length)}`
  else if (spec.startsWith(`@${scope}/shared/`))
    base = `packages/shared/src/${spec.slice(`@${scope}/shared/`.length)}`
  else if (spec.startsWith('@rocketflare/shared/'))
    base = `packages/shared/src/${spec.slice('@rocketflare/shared/'.length)}`
  else if (spec.startsWith('.'))
    base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
  if (base === null) return null
  const stripped = base.replace(/\.(?:js|mjs)$/, '')
  for (const b of [base, stripped]) for (const e of EXTENSIONS) if (has(b + e)) return b + e
  return null
}

/**
 * A test's text with its import moves folded away: `{ names, rest }`, `names` the sorted local
 * names its import declarations bind (a split, merged, reordered or re-pointed import binds the
 * same names), `rest` the text without those declarations and with every module a `vi.mock`-style
 * call or a dynamic `import()` names blanked. Null when the text does not parse.
 */
export function importFold(code, file) {
  let parsed
  try {
    parsed = parseSync(file, code, { sourceType: 'module' })
  } catch {
    return null
  }
  if (parsed.errors.length) return null
  const names = []
  const cuts = []
  for (const s of parsed.program.body) {
    if (s.type !== 'ImportDeclaration') continue
    for (const sp of s.specifiers ?? []) names.push(sp.local?.name ?? '')
    if (!s.specifiers?.length) names.push('(side effect)')
    cuts.push([s.start, s.end])
  }
  let rest = ''
  let at = 0
  for (const [a, b] of cuts) {
    rest += code.slice(at, a)
    at = b
  }
  rest += code.slice(at)
  rest = rest
    .replace(MOCKS_BLANK, (_, call) => `${call}''`)
    .replace(/\bimport\(\s*(['"])[^'"]*\1/g, "import(''")
  return { names: names.sort(), rest }
}

const MOCKS_BLANK = /(vi\.(?:mock|doMock|unmock|importActual|importMock)\(\s*)['"][^'"]+['"]/g

/**
 * Whether a copy of a kit test differs from the kit's text at the pin only mechanically: both
 * already through the normaliser (the pin's rename, then Biome), nothing is left once the import
 * moves are folded (`importFold`) and the whitespace too (`fold`, the normaliser's
 * `whitespaceFold`). Such a copy carries no intent of the app's, so 1.x's own test holds it.
 */
export function mechanicalOnly(copyNormal, kitNormal, file, fold) {
  if (copyNormal === kitNormal) return true
  const c = importFold(copyNormal, file)
  const k = importFold(kitNormal, file)
  if (!c || !k) return false
  return c.names.join('\0') === k.names.join('\0') && fold(c.rest) === fold(k.rest)
}

const isTestFile = p => /\.(test|spec|eval)\.[cm]?[jt]sx?$/.test(p)

/**
 * The test helpers an own test imports that 1.0 does not offer it: `[{ specifier, was, now,
 * why, replacement }]`. A helper is a kit file under `apps/web/tests/` at the pin that is not a test
 * itself. Its 1.0 home (`home(old)` → path or null) decides: an app file → fine; a public test kit
 * entry → fine (the import rewriter points the test at it); a kit-internal or private module, a
 * package's test file, or gone → listed, with the documented replacement where there is one.
 * `rewritable` counts the fine ones that moved.
 */
export function helperImports(code, file, { pinHas, scope, home, testkitExports }) {
  const problems = []
  let rewritable = 0
  for (const spec of specifiersOf(code, file)) {
    const was = resolveAtPin(spec, file, { has: pinHas, scope })
    if (!was?.startsWith('apps/web/tests/') || isTestFile(was)) continue
    const now = home(was)
    if (now === null) {
      problems.push({ specifier: spec, was, now: null, why: 'gone in 1.x', replacement: null })
      continue
    }
    const pkg = /^packages\/(kit-[a-z-]+)\/(.*)$/.exec(now)
    if (!pkg) {
      if (now !== was) rewritable += 1
      continue
    }
    if (pkg[2].startsWith('tests/')) {
      problems.push({
        specifier: spec,
        was,
        now,
        why: `now a test file of ${pkg[1]}: an app's test cannot import it`,
        replacement: null,
      })
      continue
    }
    const module = pkg[2].startsWith('src/')
      ? `./${pkg[2]
          .slice(4)
          .replace(/\.(?:tsx?|mts|mjs|js)$/, '')
          .replace(/\/index$/, '')}`
      : null
    const exportsKeys = pkg[1] === 'kit-testkit' ? testkitExports : null
    const tier =
      module && exportsKeys
        ? !exportsKeys.includes(module)
          ? 'private'
          : /(^|\/)internal(\/|$)/.test(module)
            ? 'kit-internal'
            : 'public'
        : 'outside the test kit'
    if (tier === 'public') {
      rewritable += 1
      continue
    }
    problems.push({
      specifier: spec,
      was,
      now,
      why:
        tier === 'kit-internal'
          ? "now kit-internal: an app's test may import only the test kit's public entries"
          : tier === 'private'
            ? 'now private to the test kit: reach it through its front doors (`@testkit/integration`, `@testkit/unit`)'
            : `now in ${pkg[1]}, not a test kit entry`,
      replacement: module ? (TESTKIT_REPLACEMENTS[module] ?? null) : null,
    })
  }
  return { problems, rewritable }
}

// ---- added test blocks --------------------------------------------------------------------------

const TEST_FNS = new Set(['describe', 'it', 'test', 'suite'])

/** `{ fn, title, body }` for a `describe`/`it`/`test` statement (with `.each`, `.skip`…), else null. */
function testCall(stmt, src) {
  if (stmt.type !== 'ExpressionStatement' || stmt.expression.type !== 'CallExpression') return null
  const call = stmt.expression
  let base = call.callee
  while (base && (base.type === 'MemberExpression' || base.type === 'CallExpression'))
    base = base.type === 'MemberExpression' ? base.object : base.callee
  if (base?.type !== 'Identifier' || !TEST_FNS.has(base.name)) return null
  const first = call.arguments[0]
  if (!first) return null
  const title =
    first.type === 'Literal' && typeof first.value === 'string'
      ? first.value
      : src.slice(first.start, first.end)
  const fnArg = [...call.arguments]
    .reverse()
    .find(a => a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression')
  const body = fnArg?.body?.type === 'BlockStatement' ? fnArg.body : null
  return { fn: base.name, title, body }
}

const normCode = s => s.replace(/\s+/g, ' ').trim()

/** The test blocks of a program, by title path: path → `{ text, describe, support: Set }`. */
function indexTests(statements, src, prefix, out) {
  const support = new Set()
  for (const s of statements) {
    const t = testCall(s, src)
    if (!t) {
      if (s.type !== 'ImportDeclaration') support.add(normCode(src.slice(s.start, s.end)))
      continue
    }
    const p = `${prefix}\u0000${t.title}`
    out.set(p, {
      text: normCode(src.slice(s.start, s.end)),
      describe: t.fn === 'describe' || t.fn === 'suite',
      children: [],
    })
    if (t.body) indexTests(t.body.body, src, p, out)
  }
  out.set(`${prefix}\u0000#support`, { support })
  return out
}

const lineStart = (src, at) => src.lastIndexOf('\n', at - 1) + 1
const show = p => p.split('\u0000').filter(Boolean).join(' › ')

/**
 * The copy's own test blocks in a kit test file it changed: `{ added: [title path], other: [what],
 * text }`. `added` are whole blocks whose title the kit's file (at the pin, in the copy's names)
 * does not have at that place; `text` is an own test file holding them, with the file's imports
 * (pruned to what they use), its top-level setup and the `describe` blocks that enclose them, or
 * null when there is none. `other` lists every other change (a kit block changed or removed, kit
 * setup changed): what extraction leaves for a person.
 */
export function extractAddedBlocks(copyCode, kitCode, file) {
  const parse = code => parseSync(file, code, { sourceType: 'module' })
  const c = parse(copyCode)
  const k = parse(kitCode)
  if (c.errors.length || k.errors.length) {
    return { added: [], other: ['the file does not parse'], text: null }
  }
  const kit = indexTests(k.program.body, kitCode, '', new Map())
  const added = []
  const other = []

  const walk = (statements, prefix) => {
    const pieces = []
    let addedHere = 0
    const supportHere = []
    const seen = new Set()
    const kitSupport = kit.get(`${prefix}\u0000#support`)?.support ?? new Set()
    const copySupport = new Set()
    for (const s of statements) {
      const t = testCall(s, copyCode)
      const from = s.type === 'ImportDeclaration' ? s.start : lineStart(copyCode, s.start)
      const text = copyCode.slice(from, s.end)
      if (!t) {
        if (s.type === 'ImportDeclaration') {
          pieces.push({ kind: 'import', node: s, text })
          continue
        }
        const n = normCode(copyCode.slice(s.start, s.end))
        copySupport.add(n)
        if (!kitSupport.has(n)) supportHere.push(n)
        pieces.push({ kind: 'support', node: s, text })
        continue
      }
      const p = `${prefix}\u0000${t.title}`
      seen.add(p)
      const known = kit.get(p)
      if (!known) {
        added.push(show(p))
        addedHere += 1
        pieces.push({ kind: 'added', text })
        continue
      }
      if ((t.fn === 'describe' || t.fn === 'suite') && t.body) {
        const inner = walk(t.body.body, p)
        if (inner.added > 0) {
          const head = copyCode.slice(from, t.body.start + 1)
          const tail = copyCode.slice(t.body.end - 1, s.end)
          const body = inner.pieces
            .filter(x => x.kind !== 'import')
            .map(x => x.text)
            .join('\n\n')
          pieces.push({ kind: 'wrapper', text: `${head}\n${body}\n${tail}` })
          addedHere += inner.added
        }
        continue
      }
      if (normCode(copyCode.slice(s.start, s.end)) !== known.text) other.push(`changed: ${show(p)}`)
    }
    for (const [p, v] of kit) {
      if (v.support || seen.has(p)) continue
      const parent = p.slice(0, p.lastIndexOf('\u0000'))
      if (parent === prefix) other.push(`removed: ${show(p)}`)
    }
    for (const n of kitSupport)
      if (!copySupport.has(n))
        other.push(`kit setup changed${prefix ? ` in ${show(prefix)}` : ''}: ${n.slice(0, 80)}`)
    if (addedHere === 0)
      for (const n of supportHere)
        other.push(`setup added${prefix ? ` in ${show(prefix)}` : ''}: ${n.slice(0, 80)}`)
    return {
      pieces: pieces.filter(x => x.kind !== 'support' || addedHere > 0 || prefix === ''),
      added: addedHere,
    }
  }

  const top = walk(c.program.body, '')
  if (top.added === 0) return { added, other, text: null }
  // Top level: the imports and setup, then only the blocks that hold the copy's own.
  let support = top.pieces.filter(x => x.kind === 'support')
  const blocks = top.pieces.filter(x => x.kind === 'added' || x.kind === 'wrapper').map(x => x.text)
  // Drop top-level declarations nothing kept uses, until none is left to drop.
  for (;;) {
    const rest = [...support.map(x => x.text), ...blocks].join('\n')
    const unused = support.find(x => {
      const names = declaredNames(x.node)
      if (names.length === 0) return false
      const others = [...support.filter(y => y !== x).map(y => y.text), ...blocks].join('\n')
      return names.every(n => !new RegExp(`\\b${escapeRe(n)}\\b`).test(others))
    })
    if (!unused || !rest) break
    support = support.filter(x => x !== unused)
  }
  const body = [...support.map(x => x.text), ...blocks].join('\n\n')
  const imports = top.pieces
    .filter(x => x.kind === 'import')
    .map(x => pruneImport(x.node, copyCode, body))
    .filter(Boolean)
  return { added, other, text: `${[imports.join('\n'), body].filter(Boolean).join('\n\n')}\n` }
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function declaredNames(node) {
  if (node.type === 'VariableDeclaration')
    return node.declarations.flatMap(d => (d.id.type === 'Identifier' ? [d.id.name] : []))
  if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id)
    return [node.id.name]
  if (node.type === 'TSTypeAliasDeclaration' || node.type === 'TSInterfaceDeclaration')
    return [node.id.name]
  return []
}

/** An import declaration keeping only the names `body` uses; null when it keeps none. */
function pruneImport(node, src, body) {
  const specs = node.specifiers ?? []
  if (specs.length === 0) return src.slice(node.start, node.end) // a side-effect import
  const used = specs.filter(s => new RegExp(`\\b${escapeRe(s.local.name)}\\b`).test(body))
  if (used.length === 0) return null
  if (used.length === specs.length) return src.slice(node.start, node.end)
  const def = used.find(s => s.type === 'ImportDefaultSpecifier')
  const ns = used.find(s => s.type === 'ImportNamespaceSpecifier')
  const named = used.filter(s => s.type === 'ImportSpecifier').map(s => src.slice(s.start, s.end))
  const typeOnly = node.importKind === 'type' ? 'type ' : ''
  const parts = [
    def ? def.local.name : null,
    ns ? `* as ${ns.local.name}` : null,
    named.length ? `{ ${named.join(', ')} }` : null,
  ].filter(Boolean)
  return `import ${typeOnly}${parts.join(', ')} from ${src.slice(node.source.start, node.source.end)}`
}

/** The own test file the copy's blocks go to: `<dir>/<name>.app.test.<ext>` beside the old path. */
export function extractedPathOf(old) {
  const m = /^(.*)\.(test|spec)\.([cm]?[jt]sx?)$/.exec(old)
  return m ? `${m[1]}.app.test.${m[3]}` : `${old}.app.test.ts`
}
