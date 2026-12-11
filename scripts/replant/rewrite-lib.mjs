/**
 * The replant's import rewriter for a copy's own code, as pure functions over one file's text
 * (docs/plans/hybrid-kit-1-0-phase-b4.md, Part 3.2). `./rewrite.mjs` reads the copy and the
 * replant worktree and drives it; the maps it reads are `./maps.mjs`'s.
 *
 * For one own file, every module specifier (static imports and re-exports, `export *`, namespace
 * imports, `import()`, `import('…')` types, `vi.mock` and `require` paths: the literals
 * `specifierLiterals` finds) is resolved where the copy wrote it, at the pin, then:
 *
 * - a kit module that moved: its 1.0 package entry, or the scaffold file 1.0 keeps there;
 * - a split module: one declaration per 1.0 entry, by name;
 * - a renamed member: the new name at the import, and at every use in the file (through the
 *   AST: references only, never property keys or member names), refused where another binding
 *   of either name makes that unsafe;
 * - the copy's own module: the path it has in the 1.0 tree (R10 may move it);
 * - anything that cannot be rewritten: an ITEM, with a kind from `ITEM_KINDS`, the file, the line,
 *   the old specifier, the names and the candidates.
 *
 * Before any of that, the names the rename wrote into the copy and 1.0 gives back to the kit are
 * reversed (`reversalFor`): the package scope of the kit's packages, the fixed names (theme names,
 * the RLS role, the tooling switches, the signed-state label, the eval targets) and the span
 * attribute namespace, token by token as 1.0's own sources write it.
 *
 * A specifier is changed only when its module moved: an import of a scaffold file 1.0 keeps where
 * it was is left exactly as written. So a second run over rewritten text changes nothing.
 *
 * Kit repository only (`kitOnly`).
 */
import { parseSync } from 'oxc-parser'
import {
  applyReplacements,
  declarationsBySource,
  isRelative,
  namedSpecifierText,
  relativeSpecifier,
  requote,
  specifierLiterals,
} from '../../packages/kit-tools/src/repository/specifiers.mjs'
import { KIT } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import { itemId } from './classify.mjs'
import { publicFormsOf } from './public-forms.mjs'

/**
 * What an import item says of a name the symbol map found at no 1.0 home of its 0.x module
 * (`gone`). "Not exported anywhere" only when it is: a name with a known public form says that
 * form, and one a 1.0 entry exports elsewhere names those entries.
 */
export function goneDetail(name, answer) {
  if (answer?.replacement) return `\`${name}\` is gone in 1.x: ${answer.replacement}`
  const form = publicFormsOf([name])[0]
  if (form) return `\`${name}\` left its 0.x module in 1.x: ${form.use}`
  if (answer?.candidates?.length)
    return `\`${name}\` is not at its 0.x module's 1.x home; 1.x exports a \`${name}\` from ${answer.candidates.join(', ')}: check it is the same thing`
  return `\`${name}\` is not exported anywhere in 1.x`
}

/** The web app's alias of the test kit, which only its own files resolve. */
const TESTKIT_ALIAS = '@testkit/'

/**
 * The signature of an exported declaration `name` in `text`, whitespace folded: a function's or an
 * arrow's head (up to its body), a type's or an interface's whole text, and the text of every
 * exported type or interface of the same file the head names (an options type the copy widened).
 * Null when the file does not declare `name` itself. Two files' signatures compare equal when an
 * import of `name` is written against the same form.
 */
export function declarationSignature(file, text, name) {
  let program
  try {
    program = parseSync(file, text, { sourceType: 'module' }).program
  } catch {
    return null
  }
  const fold = t => t.replace(/\s+/g, ' ').trim()
  const types = new Map()
  let head = null
  for (const st of program.body) {
    const d = st.type === 'ExportNamedDeclaration' ? st.declaration : null
    if (!d) continue
    if (d.type === 'TSInterfaceDeclaration' || d.type === 'TSTypeAliasDeclaration') {
      types.set(d.id.name, fold(text.slice(d.start, d.end)))
      if (d.id.name === name) head = fold(text.slice(d.start, d.end))
    } else if (
      (d.type === 'FunctionDeclaration' || d.type === 'TSDeclareFunction') &&
      d.id?.name === name
    ) {
      head = fold(text.slice(d.start, d.body?.start ?? d.end))
    } else if (d.type === 'ClassDeclaration' && d.id?.name === name) {
      head = fold(text.slice(d.start, d.end))
    } else if (d.type === 'VariableDeclaration') {
      for (const v of d.declarations) {
        if (v.id?.name !== name) continue
        const init = v.init
        const body =
          init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')
            ? init.body.start
            : (init?.start ?? v.end)
        head = fold(text.slice(v.start, body))
      }
    }
  }
  if (head === null) return null
  const named = [...types].filter(([t]) => t !== name && new RegExp(`\\b${t}\\b`).test(head))
  return [head, ...named.map(([, t]) => t)].join('\n')
}

/**
 * The kinds of item the rewriter leaves, with the one sentence that says what to do (the plugin
 * conversion's `LEFT_KINDS`, for a copy's own code). Every item carries one.
 */
export const ITEM_KINDS = Object.freeze({
  internal:
    'the name is kit-internal in 1.x (another kit package may import it, an app may not): climb the ladder (the public form through the injected context, a seam, then an edit to the package file)',
  private:
    'the name lives in a module of a kit package that no entry exports, or is no longer exported at all: use its public form if the item names one, else climb the ladder',
  moved:
    "the kit file moved in 1.x to a place no package entry exports (a script into a package's `bin/`): import the name from the file the item names, by its path, as 1.x's own tests do, or carry what the import was for another way",
  gone: 'no 1.x module exports the name: use what replaced it (named on the item when the design or the API table names it), or move the code that needed it',
  'app-added-to-kit-module':
    'the copy added this name inside a kit file, and its own code imports it from there: move the symbol to the app file the item names (with the edit that added it), then point this import at it',
  signature:
    "the name is 1.x's, but the copy wrote this file against its own form of it (a name it added that 1.x now ships, or a kit declaration it changed): import 1.x's from the entry the item names and fit this file to 1.x's signature; an edit item that closes as obsolete does not change these callers",
  'ambiguous-split':
    'the module was split in 1.x and this import names it whole (a namespace import, `export *`, `import()`), or the name has several unrelated 1.x homes: import each member from the entry the item lists',
  'mock-of-sealed':
    'a test mocks a module that is now inside a kit package and not public: an app cannot resolve it to mock it; use the public test-kit helper the item names, or test through the public entry',
  'unsafe-rename':
    'the member was renamed in 1.x but another binding in the file shares the old or the new name: the import was aliased (`new as old`) so the file compiles; rename the uses by hand and drop the alias',
  deprecated:
    'the name still works in 1.x but is deprecated, and its replacement has a different shape: move to the replacement the item names when convenient',
  collision:
    'the own file sits where 1.x now has a file of its own: rename or move the own file, then run the rewriter again',
  unresolved:
    'the specifier names no file at the copy’s commit and no library: the import was already broken in the copy; fix or remove it',
  parse: 'the file does not parse, so nothing in it was rewritten: fix it and run again',
})

/**
 * The public test-kit helper that replaces a mock of a sealed module, by the 1.0 path prefix of
 * the mocked module. A mock that matches none gets the general advice of `mock-of-sealed`.
 */
export const MOCK_HELPERS = Object.freeze([
  [
    'packages/kit-core/src/jobs/',
    '`RecordingJobsQueue` (`@testkit/unit`), or `makeJobCtx` for one handler',
  ],
  ['packages/kit-platform-cloudflare/src/queue', '`RecordingJobsQueue` (`@testkit/unit`)'],
  ['packages/kit-platform-cloudflare/src/jobs', '`RecordingJobsQueue` (`@testkit/unit`)'],
  ['packages/kit-core/src/files/', '`MemoryStorage` (`@testkit/unit`)'],
  ['packages/kit-platform-cloudflare/src/storage', '`MemoryStorage` (`@testkit/unit`)'],
  [
    'packages/kit-ai/src/models/',
    '`scriptChatClient` or `FakeChatClient` (`@testkit/fixtures/ai`)',
  ],
  ['packages/kit-ai/src/chat/', '`scriptChatClient` or `FakeChatClient` (`@testkit/fixtures/ai`)'],
  ['packages/kit-core/src/email/', '`makeEmailCtx` (`@testkit/unit`)'],
  ['packages/kit-platform-cloudflare/src/email', '`makeEmailCtx` (`@testkit/unit`)'],
  ['packages/kit-platform-cloudflare/src/mailer', '`makeEmailCtx` (`@testkit/unit`)'],
  [
    'packages/kit-agents/src/runs/',
    '`RecordingRunEngine` (`@testkit/unit`), or `runAgent` (`@testkit/integration`)',
  ],
  ['packages/kit-platform-cloudflare/src/runs', '`RecordingRunEngine` (`@testkit/unit`)'],
  ['packages/kit-platform-cloudflare/src/agent-run', '`RecordingRunEngine` (`@testkit/unit`)'],
  [
    'packages/kit-core/src/db/',
    '`setupTestDatabase` (`@testkit/integration`): the real test database',
  ],
  ['packages/kit-platform-cloudflare/src/database', '`setupTestDatabase` (`@testkit/integration`)'],
  [
    'packages/kit-core/src/http/middleware/',
    '`MemoryRateLimiter` or `MemoryLocks` (`@testkit/unit`)',
  ],
  ['packages/kit-ui/src/components/shell/', '`renderWithProviders` (`@testkit/integration`)'],
])

/** The helper for a mocked 1.0 file, or null. */
export function mockHelperFor(file) {
  if (!file) return null
  return MOCK_HELPERS.find(([prefix]) => file.startsWith(prefix))?.[1] ?? null
}

// ---------------------------------------------------------------- names back to the kit's

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * What to reverse in a copy's own text: `{ scope, fixed, namespace }`.
 *
 * - `scope`: `@<slug>/` before a kit package (`shared`, `kit-*`, `plugin-*`) goes back to
 *   `@rocketflare/`; the app's own packages (`web`, `cli`, `evals`) keep the app's scope;
 * - `fixed`: `[the name as the pin's rename wrote it, the kit's name]` for each of 1.0's fixed
 *   names (`KIT.fixed` of 1.0's rename library) the pin's rename translated;
 * - `namespace`: `{ from: '<slug>.', tokens }`, the span attribute and Symbol namespace: a token
 *   `<slug>.<x>` is reversed only when 1.0's own sources write `rocketflare.<x>`.
 *
 * `translate` is the pin's `applyReplacements` bound to the app's names; `fixedNames` 1.0's list;
 * `namespaceTokens` the `<x>` of every `rocketflare.<x>` in 1.0's packages.
 */
export function reversalFor({ slug, translate, fixedNames, namespaceTokens }) {
  const fixed = []
  for (const name of fixedNames ?? []) {
    const as = translate(name)
    if (as !== name && !fixed.some(([f]) => f === as)) fixed.push([as, name])
  }
  // Longest first, so a name never wins over one that contains it.
  fixed.sort((a, b) => b[0].length - a[0].length)
  return {
    slug,
    scope: slug === KIT.slug ? null : `@${slug}/`,
    fixed,
    namespace: slug === KIT.slug ? null : { from: `${slug}.`, tokens: new Set(namespaceTokens) },
  }
}

/** The text with the rename's kit names given back: `{ text, count }`. */
export function reverseNames(text, reversal) {
  if (!reversal) return { text, count: 0 }
  let out = text
  let count = 0
  if (reversal.scope) {
    const re = new RegExp(
      `${escapeRe(reversal.scope)}(?=kit-[a-z]|plugin-[a-z]|shared(?![\\w-]))`,
      'g'
    )
    out = out.replace(re, () => {
      count += 1
      return '@rocketflare/'
    })
  }
  for (const [from, to] of reversal.fixed) {
    const re = new RegExp(`(?<![\\w-])${escapeRe(from)}(?![\\w-])`, 'g')
    out = out.replace(re, () => {
      count += 1
      return to
    })
  }
  if (reversal.namespace && reversal.namespace.tokens.size > 0) {
    const re = new RegExp(`(?<![\\w.@/-])${escapeRe(reversal.namespace.from)}([a-z_$][\\w$]*)`, 'g')
    out = out.replace(re, (m, token) => {
      if (!reversal.namespace.tokens.has(token)) return m
      count += 1
      return `rocketflare.${token}`
    })
  }
  return { text: out, count }
}

// ---------------------------------------------------------------- renaming a binding

const BINDING_PARENTS = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ClassDeclaration',
  'ClassExpression',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSEnumDeclaration',
  'TSModuleDeclaration',
  'TSTypeParameter',
  'TSDeclareFunction',
])
const KEY_PARENTS = new Set([
  'MethodDefinition',
  'PropertyDefinition',
  'AccessorProperty',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSEnumMember',
])
const LABEL_PARENTS = new Set(['LabeledStatement', 'BreakStatement', 'ContinueStatement'])

/**
 * Rename the file's references to the imported binding `from` as `to`: the `{ start, end, text }`
 * replacements, or `{ unsafe: reason }` when the file binds `from` anywhere else (a parameter, a
 * local, a destructured name: shadowing) or already uses `to` at all. References only: a property
 * key, a member name (`a.from`), a label, an import or export name are left alone; a shorthand
 * property `{ from }` becomes `{ from: to }`; `export { from }` becomes `export { to as from }`.
 * `importLocal` is the import specifier's own identifier node, skipped.
 */
export function renameBinding(program, from, to, importLocal) {
  const replacements = []
  let unsafe = null
  const visit = (node, parent, key, inPattern) => {
    if (!node || typeof node.type !== 'string' || unsafe) return
    if (node === importLocal) return
    const isName = node.type === 'Identifier' || node.type === 'JSXIdentifier'
    if (isName && node.name === to) {
      unsafe = `the file already has a \`${to}\``
      return
    }
    if (isName && node.name === from) {
      const t = parent?.type
      const skip =
        (t === 'MemberExpression' && key === 'property' && !parent.computed) ||
        (t === 'JSXMemberExpression' && key === 'property') ||
        (t === 'TSQualifiedName' && key === 'right') ||
        (KEY_PARENTS.has(t) && key === 'key' && !parent.computed) ||
        (LABEL_PARENTS.has(t) && key === 'label') ||
        (t === 'JSXAttribute' && key === 'name') ||
        t === 'ImportSpecifier' ||
        t === 'ImportDefaultSpecifier' ||
        t === 'ImportNamespaceSpecifier'
      if (skip) return
      if (t === 'Property' && key === 'key' && !parent.computed) {
        if (parent.shorthand && !inPattern) {
          replacements.push({ start: node.start, end: node.end, text: `${from}: ${to}` })
        }
        if (parent.shorthand && inPattern) unsafe = `\`${from}\` is destructured in the file`
        return
      }
      if (t === 'Property' && key === 'value' && parent.shorthand) return
      if (t === 'ExportSpecifier') {
        if (key === 'local') {
          replacements.push({ start: node.start, end: node.end, text: `${to} as ${from}` })
        }
        return
      }
      if (inPattern || (BINDING_PARENTS.has(t) && (key === 'id' || key === 'name'))) {
        unsafe = `\`${from}\` is also bound in the file (shadowing)`
        return
      }
      if (t === 'VariableDeclarator' && key === 'id') {
        unsafe = `\`${from}\` is also declared in the file`
        return
      }
      if (t === 'CatchClause' && key === 'param') {
        unsafe = `\`${from}\` is also bound in the file (a catch clause)`
        return
      }
      replacements.push({ start: node.start, end: node.end, text: to })
      return
    }
    for (const k of Object.keys(node)) {
      if (k === 'parent' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue
      const v = node[k]
      // A binding position: a declarator's id, a function's params, a catch clause's param.
      const pattern =
        inPattern ||
        (node.type === 'VariableDeclarator' && k === 'id') ||
        (k === 'params' &&
          /Function|Arrow|TSMethodSignature|TSCallSignature|TSConstructSignature|TSFunctionType/.test(
            node.type
          )) ||
        (node.type === 'CatchClause' && k === 'param')
      // Inside a pattern, a default value and a computed key are expressions again.
      const back =
        (node.type === 'AssignmentPattern' && k === 'right') ||
        (node.type === 'Property' && k === 'key' && node.computed) ||
        (/^TS/.test(node.type) && k === 'typeAnnotation')
      const next = back ? false : pattern
      if (Array.isArray(v)) for (const c of v) visit(c, node, k, next)
      else if (v && typeof v === 'object') visit(v, node, k, next)
    }
  }
  visit(program, null, null, false)
  return unsafe ? { unsafe } : { replacements }
}

// ---------------------------------------------------------------- one file

const lineOf = (text, offset) => text.slice(0, offset).split('\n').length
const KIT_PACKAGE_SPEC = /^@rocketflare\/(?:kit|plugin)-[a-z0-9-]+(?:\/|$)/
const MOCK_CALLS = /^vi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)$/

/** `ns.a`, `ns.b`… for a namespace binding: the member names a file reads off it, or null. */
function namespaceMembers(program, local) {
  const names = new Set()
  let whole = false
  const visit = (node, parent, key) => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'Identifier' && node.name === local) {
      if (parent?.type === 'ImportNamespaceSpecifier') return
      if (parent?.type === 'MemberExpression' && key === 'object' && !parent.computed) {
        names.add(parent.property.name)
      } else if (parent?.type === 'TSQualifiedName' && key === 'left') {
        names.add(parent.right.name)
      } else whole = true
      return
    }
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (Array.isArray(v)) for (const c of v) visit(c, node, k)
      else if (v && typeof v === 'object') visit(v, node, k)
    }
  }
  visit(program, null, null)
  return whole ? null : [...names].sort()
}

/** A specifier of the test kit: its package, or the app's `@testkit/` alias for it. */
export function isTestKitSpec(spec) {
  return spec.startsWith(TESTKIT_ALIAS) || spec.startsWith('@rocketflare/kit-testkit')
}

/**
 * A file that ships: the source of an app, a package or a plugin, not a test, a test helper or
 * an eval. Only these are kept from the test kit.
 */
export function isProductionFile(file) {
  if (!/^(?:apps\/(?!evals\/)[^/]+\/src\/|packages\/(?!kit-testkit\/)[^/]+\/src\/)/.test(file))
    return false
  if (/(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures)\//.test(file)) return false
  return !/\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/.test(file)
}

/**
 * Rewrite one own file. `file` is where it sits in the 1.0 tree, `oldFile` where the copy had it;
 * `text` its current text. `ctx`:
 * - `reversal` (`reversalFor`);
 * - `resolveOld(oldImporter, specifier)` → `{ kind: 'kit' | 'own', path }`, `{ kind: 'external' }`
 *   or `{ kind: 'missing', path }`, at the copy's commit;
 * - `maps` (`paths`, `symbols`);
 * - `placeOf(oldOwnPath)` → its 1.0 path;
 * - `copyExports(kitPath)` → the names the COPY's version of a kit file exports (a Set) or null;
 * - `suggestHome(kitPath, importer)` → where a symbol the copy added to that kit file should move
 *   (inside the importer's domain when it has one; `importer` is the importing file's path in the copy).
 *
 * Returns `{ text, changed, counts: { specifiers, statements, renamed, reversed }, items }`.
 */
export function rewriteSource({ file, oldFile, text: original, ctx }) {
  const counts = { specifiers: 0, statements: 0, renamed: 0, reversed: 0 }
  const items = []
  const rev = reverseNames(original, ctx.reversal)
  counts.reversed = rev.count
  const text = rev.text
  const item = (kind, offset, specifier, names, detail, extra = {}) => {
    const n = [names ?? []].flat()
    items.push({
      id: itemId(kind, `${file}\0${specifier}\0${n.join(',')}`),
      kind,
      file,
      line: lineOf(text, offset),
      specifier,
      ...(n.length > 0 ? { names: n } : {}),
      detail,
      ...extra,
    })
  }
  let literals
  let program
  try {
    literals = specifierLiterals(file, text)
    program = parseSync(file, text, { sourceType: 'module' }).program
  } catch (error) {
    item('parse', 0, '', null, String(error.message ?? error).split('\n')[0])
    return { text: original, changed: false, counts, items }
  }
  const declarations = declarationsBySource(file, text)
  const replacements = []
  const setSpec = (lit, spec) => {
    if (spec === lit.value) return false
    replacements.push({
      start: lit.start,
      end: lit.end,
      text: requote(text.slice(lit.start, lit.end), spec),
    })
    counts.specifiers += 1
    return true
  }

  /**
   * A specifier kept for the same module (`modulePath`, a path in the copy): the same text, unless
   * this file moved and the specifier is relative; then the relative path from the new place. A
   * file the rewrite moves one folder deeper (R10) keeps reaching the kit files it reached.
   */
  const moved = oldFile != null && file !== oldFile
  const production = isProductionFile(file)
  const stay = (spec, modulePath) =>
    moved && modulePath && isRelative(spec) ? relativeSpecifier(file, modulePath, spec) : spec

  /** The specifier a 1.0 answer is imported by from this file. */
  // The web app's aliases reach only its own files: anywhere else (apps/evals, apps/cli, a
  // package) the test kit is imported by its package name.
  const forImporter = spec =>
    !file.startsWith('apps/web/') && spec.startsWith(TESTKIT_ALIAS)
      ? `@rocketflare/kit-testkit/${spec.slice(TESTKIT_ALIAS.length)}`
      : spec
  const specFor = (answer, keepAs) => {
    if (answer.tier === 'scaffold' && answer.file === keepAs?.path)
      return stay(keepAs.spec, keepAs.path)
    if (answer.spec) return forImporter(answer.spec)
    if (answer.file) return relativeSpecifier(file, answer.file, keepAs?.spec ?? './x')
    return null
  }

  /** An own module's specifier from this file's new place. */
  const ownSpec = (spec, target) => {
    const placed = ctx.placeOf(target)
    if (placed === target && file === oldFile) return spec
    if (isRelative(spec)) return relativeSpecifier(file, placed, spec)
    if (spec.startsWith('@/') && placed.startsWith('apps/web/src/')) {
      if (placed === target) return spec
      const keepsExt = /\.[cm]?[jt]sx?$/.test(spec)
      const rel = placed.slice('apps/web/src/'.length)
      return `@/${keepsExt ? rel : rel.replace(/\.(?:d\.)?[cm]?[jt]sx?$/, '').replace(/\/index$/, '')}`
    }
    return spec
  }

  /**
   * The specifier of an own module from this file's new place, in the style of `spec` (the kit
   * module's specifier it replaces): `@/…` inside the web app, the contracts package by name,
   * otherwise relative.
   */
  const ownModuleSpec = (target, spec) => {
    const placed = ctx.placeOf(target)
    const bare = p => p.replace(/\.(?:d\.)?[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
    if (spec.startsWith('@/') && placed.startsWith('apps/web/src/')) {
      return `@/${bare(placed.slice('apps/web/src/'.length))}`
    }
    if (placed.startsWith('packages/shared/src/') && !isRelative(spec)) {
      return `@rocketflare/shared/${bare(placed.slice('packages/shared/src/'.length))}`
    }
    return relativeSpecifier(file, placed, isRelative(spec) ? spec : './x')
  }

  /** The 1.0 module that answers a whole kit module, or an item's kind and detail. */
  const wholeModule = (kitPath, spec) => {
    const rec = ctx.maps.paths[kitPath]
    if (!rec) return { item: 'gone', detail: `${kitPath} is not a kit module the maps know` }
    const keepAs = { path: kitPath, spec }
    if (rec.tier === 'scaffold' && rec.file === kitPath && !rec.stub)
      return { spec: stay(spec, kitPath) }
    if (rec.whole)
      return { spec: specFor({ ...rec.whole, tier: rec.tier }, keepAs), file: rec.file }
    if (rec.parts) {
      return {
        item: 'ambiguous-split',
        detail: `split in 1.x across ${rec.parts.join(', ')}`,
        candidates: rec.parts,
      }
    }
    if (rec.homes.length === 0) {
      return {
        item: 'gone',
        detail: rec.replacement ? `replaced by ${rec.replacement}` : `${kitPath} has no 1.x home`,
      }
    }
    if (rec.tier === 'kit-internal')
      return { item: 'internal', detail: `${rec.spec} is kit-internal`, file: rec.file }
    if (rec.tier === 'private')
      return {
        item: 'private',
        detail: `${rec.file} is not exported by its package`,
        file: rec.file,
      }
    if (rec.spec || rec.file)
      return {
        spec: specFor({ spec: rec.spec, file: rec.file, tier: rec.tier }, keepAs),
        file: rec.file,
      }
    return { item: 'gone', detail: `${kitPath} has no importable 1.x home` }
  }

  for (const lit of literals) {
    if (lit.how === 'declare-module') continue
    const spec = lit.value
    if (KIT_PACKAGE_SPEC.test(spec)) continue
    const r = ctx.resolveOld(oldFile, spec)
    if (r.kind === 'external') continue
    if (r.kind === 'missing') {
      item(
        'unresolved',
        lit.start,
        spec,
        null,
        `${r.path ?? spec} does not exist at the copy's commit`
      )
      setSpec(lit, stay(spec, r.path))
      continue
    }
    if (r.kind === 'own') {
      setSpec(lit, ownSpec(spec, r.path))
      continue
    }
    // A kit module at the pin.
    const kitPath = r.path
    const isMock = MOCK_CALLS.test(lit.how)
    const decl = lit.how === 'static' ? declarations.get(lit.start) : null
    const namedOnly =
      decl &&
      decl.specifiers.length > 0 &&
      decl.specifiers.every(
        s =>
          s.type === 'ImportSpecifier' ||
          s.type === 'ExportSpecifier' ||
          s.type === 'ImportDefaultSpecifier'
      )
    if (isMock) {
      const w = wholeModule(kitPath, spec)
      const rec = ctx.maps.paths[kitPath]
      const sealedNotPublic =
        rec && (rec.tier === 'kit-internal' || rec.tier === 'private') && rec.kind === 'sealed'
      if (w.item || sealedNotPublic) {
        const helper = mockHelperFor(rec?.file ?? null)
        item(
          'mock-of-sealed',
          lit.start,
          spec,
          null,
          helper ? `use ${helper}` : (w.detail ?? `${rec?.file} is sealed and not public`),
          {
            ...(rec?.file ? { mocked: rec.file } : {}),
            ...(helper ? { helper } : {}),
          }
        )
        setSpec(lit, stay(spec, kitPath))
        continue
      }
      setSpec(lit, w.spec)
      continue
    }
    if (!namedOnly) {
      // `export *`, a namespace import, a side-effect import, `import()`, an `import('…')` type.
      const w0 = wholeModule(kitPath, spec)
      const w =
        !w0.item && production && w0.spec && isTestKitSpec(w0.spec)
          ? {
              item: 'private',
              detail: `${kitPath} has no public home in 1.x for production code: check whether the 1.x idiom makes the use obsolete. Only the test kit exports it (${w0.spec})`,
              ...(w0.file ? { file: w0.file } : {}),
            }
          : w0
      if (!w.item) {
        setSpec(lit, w.spec)
        continue
      }
      const ns = decl?.specifiers?.find(s => s.type === 'ImportNamespaceSpecifier')
      if (w.item === 'ambiguous-split' && ns) {
        const members = namespaceMembers(program, ns.local.name)
        const syms = ctx.maps.symbols[kitPath] ?? {}
        const targets = new Set(
          (members ?? []).map(m => {
            const a = syms[m]
            return a && a.to === 'entry' && a.name === m
              ? specFor(a, { path: kitPath, spec })
              : null
          })
        )
        if (members && members.length > 0 && targets.size === 1 && !targets.has(null)) {
          setSpec(lit, [...targets][0])
          continue
        }
      }
      item(
        w.item,
        lit.start,
        spec,
        null,
        w.detail,
        w.candidates ? { candidates: w.candidates } : w.file ? { candidates: [w.file] } : {}
      )
      setSpec(lit, stay(spec, kitPath))
      continue
    }
    // Named members: each to its 1.0 entry.
    const isImport = decl.type === 'ImportDeclaration'
    const wholeIsType = (isImport ? decl.importKind : decl.exportKind) === 'type'
    const syms = ctx.maps.symbols[kitPath] ?? null
    const groups = new Map()
    const kept = []
    let defaultOf = null
    const keepAs = { path: kitPath, spec }
    const add = (target, part, isDefault = false) => {
      if (!groups.has(target)) groups.set(target, { named: [], default: null })
      if (isDefault) groups.get(target).default = part
      else groups.get(target).named.push(part)
    }
    const renameUses = []
    // One item per import line and kind: the names it could not settle, together (the pilot had
    // seven items, and seven commits, for one `import { … } from './helpers'`).
    const lineItems = new Map()
    const lineItem = (kind, name, detail, extra = {}) => {
      if (!lineItems.has(kind)) lineItems.set(kind, { names: [], details: [], extra: {} })
      const g = lineItems.get(kind)
      g.names.push(name)
      g.details.push(detail)
      for (const [k, v] of Object.entries(extra)) {
        if (k === 'candidates') g.extra.candidates = [...(g.extra.candidates ?? []), ...v]
        else g.extra[k] ??= v
      }
    }
    for (const s of decl.specifiers) {
      if (s.type === 'ImportDefaultSpecifier') defaultOf = s
      const name =
        s.type === 'ImportDefaultSpecifier'
          ? 'default'
          : isImport
            ? (s.imported.name ?? s.imported.value)
            : (s.local.name ?? s.local.value)
      const keep = () => {
        if (s.type === 'ImportDefaultSpecifier') kept.push({ default: s.local.name })
        else kept.push(namedSpecifierText(s, name, isImport, wholeIsType))
      }
      let a = syms?.[name]
      // A kit name the copy's barrel re-exports from another kit module (a type it made
      // reachable from the plugin seam): that module's 1.0 answer, not the copy's own.
      if (!a && name !== 'default') {
        const kitOrigin = ctx.copyKitOrigin?.(kitPath, name) ?? null
        if (kitOrigin) a = ctx.maps.symbols[kitOrigin]?.[name]
      }
      // A name the copy's barrel only re-exports from its own module: not code added to the kit.
      // Imported from that module where it is now; no item.
      const origin =
        !a && name !== 'default' ? (ctx.copyExportOrigin?.(kitPath, name) ?? null) : null
      if (origin) {
        add(ownModuleSpec(origin, spec), namedSpecifierText(s, name, isImport, wholeIsType))
        continue
      }
      if (!a) {
        const added = ctx.copyExports(kitPath)
        // A name the copy added that 1.0 now ships itself (a test helper 1.0's test kit took
        // over): 1.0's form, which may differ from the copy's, never "the copy's own".
        const shipped = added?.has(name) ? (ctx.maps.exportedBy?.[name] ?? []) : []
        if (shipped.length > 0) {
          lineItem(
            'signature',
            name,
            `\`${name}\`, which the copy added to ${kitPath}, is a 1.x export of its own (${shipped[0]}): import 1.x's and fit this file to its signature, which may differ from the copy's`,
            { definedIn: kitPath, candidates: shipped.map(spec => `${spec}#${name}`) }
          )
        } else if (
          added?.has(name) &&
          ctx.maps.paths[kitPath]?.tier === 'public' &&
          ctx.maps.paths[kitPath]?.spec &&
          ctx.copyUsesAddedName?.(kitPath, name)
        ) {
          // Used by the copy's own edit to that kit module: it goes with the edit, into the
          // package file 1.0 keeps the module as, and is imported from its public entry.
          const rec = ctx.maps.paths[kitPath]
          const target = forImporter(rec.spec)
          lineItem(
            'app-added-to-kit-module',
            name,
            `\`${name}\` is the copy's own, added to ${kitPath} and used there by the copy's edit to it: it goes with that edit into ${rec.file} (re-make the edit there with \`${name}\` exported), then import it from ${target}`,
            { definedIn: kitPath, candidates: [`${target}#${name}`] }
          )
        } else if (added?.has(name)) {
          const home = ctx.suggestHome(kitPath, oldFile ?? file)
          // A plugin package imports no app file: the name goes into the package itself.
          const inPackage = /^packages\/plugin-[^/]+\/src\/public\.ts$/.test(home)
          lineItem(
            'app-added-to-kit-module',
            name,
            inPackage
              ? `\`${name}\` is the copy's own, added to ${kitPath}; the importer is the plugin package ${home.split('/src/')[0]}, which cannot import an app file: move it into the package (a module of its own, exported from ${home}, its \`./public\` entry in package.json \`exports\`). When several of the app's plugins import it, put it in the one the others already depend on and import it from that package's \`./public\``
              : `\`${name}\` is the copy's own, added to ${kitPath}: move it to ${home}${home.startsWith('packages/plugin-') ? ` (the importer is that plugin package, which cannot import an app file)` : ''}`,
            {
              definedIn: kitPath,
              moveTo: home,
            }
          )
        } else {
          // The moved-file map before "gone": a kit file the symbol map does not cover (a script)
          // may have moved whole, its names with it.
          const rec = ctx.maps.paths[kitPath]
          if (rec?.file && rec.file !== kitPath) {
            lineItem(
              'moved',
              name,
              `${kitPath} moved to ${rec.file} in 1.x: import \`${name}\` from there`,
              { movedTo: rec.file, candidates: [`${rec.file}#${name}`] }
            )
          } else if (ctx.maps.symbols[kitPath]) {
            lineItem('gone', name, `${kitPath} did not export \`${name}\` at the pin`)
          } else {
            lineItem(
              'gone',
              name,
              rec
                ? `${kitPath} has no 1.x home, and the replant's symbol map does not cover it: find where \`${name}\` went`
                : `${kitPath} is not a kit module the replant's maps know: find where \`${name}\` went`
            )
          }
        }
        keep()
        continue
      }
      if (a.to === 'entry' || a.to === 'renamed' || a.to === 'external') {
        const target = a.to === 'external' ? a.spec : specFor(a, keepAs)
        if (!target) {
          lineItem('private', name, `${a.file} cannot be imported from here`)
          keep()
          continue
        }
        // Production code never imports the test kit, even where it is a name's only public home.
        if (production && a.to !== 'external' && isTestKitSpec(target)) {
          const home = a.testKitOnly?.internal ?? null
          const at = a.testKitOnly?.file ?? null
          lineItem(
            home ? 'internal' : 'private',
            name,
            `\`${name}\` has no public home in 1.x for production code: check whether the 1.x idiom makes the use obsolete. Only the test kit exports it (${target})${home ? `; it is kit-internal in ${home}` : ''}${at ? ` (${at})` : ''}`,
            { candidates: [home ? `${home}#${name}` : `${at ?? target}#${name}`] }
          )
          keep()
          continue
        }
        // The copy changed this kit declaration's signature: its callers were written against
        // the copy's form, and 1.0 has its own (an edit closed as obsolete leaves them).
        const changedIn = a.to !== 'external' ? ctx.copyChangedSignature?.(kitPath, name) : false
        if (changedIn) {
          lineItem(
            'signature',
            name,
            `the copy changed \`${name}\`'s signature in ${typeof changedIn === 'string' ? changedIn : kitPath}, and this file calls the copy's form: fit it to 1.x's \`${a.name ?? name}\` (${target})`,
            { candidates: [`${target}#${a.name ?? name}`] }
          )
        }
        if (a.deprecated) {
          lineItem(
            'deprecated',
            name,
            `\`${name}\` is deprecated in ${target}: its replacement is \`${a.deprecated.use}\``,
            {
              candidates: [`${target}#${a.deprecated.use}`],
            }
          )
        }
        if (s.type === 'ImportDefaultSpecifier') {
          add(target, s.local.name, true)
          continue
        }
        if (a.to === 'renamed') {
          const local = isImport ? s.local.name : null
          if (isImport && local === name) {
            const r2 = renameBinding(program, name, a.name, s.local)
            if (r2.unsafe) {
              lineItem('unsafe-rename', name, `\`${name}\` is \`${a.name}\` in 1.x; ${r2.unsafe}`, {
                candidates: [`${target}#${a.name}`],
              })
              add(
                target,
                namedSpecifierText({ ...s, local: { name } }, a.name, isImport, wholeIsType)
              )
            } else {
              renameUses.push(...r2.replacements)
              add(
                target,
                namedSpecifierText({ ...s, local: { name: a.name } }, a.name, isImport, wholeIsType)
              )
              counts.renamed += 1
            }
          } else {
            add(target, namedSpecifierText(s, a.name, isImport, wholeIsType))
            counts.renamed += 1
          }
          continue
        }
        add(target, namedSpecifierText(s, a.name, isImport, wholeIsType))
        continue
      }
      const detail =
        a.to === 'internal'
          ? `\`${name}\` is kit-internal in 1.x (${a.spec})`
          : a.to === 'private'
            ? `\`${name}\` is ${a.unexported ? 'declared but not exported' : 'in a module no entry exports'} in 1.x (${a.file})`
            : a.to === 'ambiguous'
              ? `\`${name}\` has several 1.x homes`
              : goneDetail(name, a)
      const kind = a.to === 'ambiguous' ? 'ambiguous-split' : a.to
      const formCandidates = a.to === 'gone' ? publicFormsOf([name]).flatMap(f => f.candidates) : []
      const candidates = [...(a.candidates ?? []), ...formCandidates]
      lineItem(kind, name, detail, {
        ...(candidates.length ? { candidates } : {}),
        ...(a.to === 'internal' ? { candidates: [`${a.spec}#${name}`] } : {}),
        ...(a.to === 'private' ? { candidates: [`${a.file}#${name}`] } : {}),
      })
      keep()
    }
    for (const [kind, g] of lineItems) {
      const candidates = g.extra.candidates ? [...new Set(g.extra.candidates)] : null
      item(kind, decl.start, spec, g.names, g.details.join('; '), {
        ...g.extra,
        ...(candidates ? { candidates } : {}),
      })
    }
    // The names kept as they were (each an item) stay on the kit module the copy named, reached
    // from this file's place; with a group bound for the same specifier, in the same statement.
    const keptSpec = stay(spec, kitPath)
    if (kept.length > 0 && groups.has(keptSpec)) {
      const g = groups.get(keptSpec)
      for (const k of kept) {
        if (typeof k === 'object') g.default = k.default
        else g.named.push(k)
      }
      kept.length = 0
    }
    if (groups.size === 0) {
      setSpec(lit, keptSpec)
      continue
    }
    // One target, nothing kept, names unchanged: only the specifier changes.
    const only = groups.size === 1 && kept.length === 0 ? [...groups][0] : null
    if (only && renameUses.length === 0) {
      const [target, g] = only
      const sameNames = decl.specifiers.every((s, i) => {
        if (s.type === 'ImportDefaultSpecifier') return g.default === s.local.name
        const n = isImport ? (s.imported.name ?? s.imported.value) : (s.local.name ?? s.local.value)
        const idx = defaultOf ? i - 1 : i
        return g.named[idx] === namedSpecifierText(s, n, isImport, wholeIsType)
      })
      if (sameNames) {
        setSpec(lit, target)
        continue
      }
    }
    const kw = isImport ? 'import' : 'export'
    const typeKw = wholeIsType ? ' type' : ''
    const quote = text[lit.start]
    const line = (target, g) => {
      const parts = []
      if (g.default) parts.push(g.default)
      if (g.named.length > 0) parts.push(`{ ${g.named.join(', ')} }`)
      return `${kw}${typeKw} ${parts.join(', ')} from ${quote}${target}${quote}`
    }
    const lines = [...groups].map(([target, g]) => line(target, g))
    if (kept.length > 0) {
      const g = {
        default: kept.find(k => typeof k === 'object')?.default ?? null,
        named: kept.filter(k => typeof k === 'string'),
      }
      lines.push(line(keptSpec, g))
    }
    replacements.push({ start: decl.start, end: decl.end, text: lines.join('\n') })
    replacements.push(...renameUses)
    counts.statements += 1
  }
  const out = replacements.length === 0 ? text : applyReplacements(text, replacements)
  return { text: out, changed: out !== original, counts, items }
}
