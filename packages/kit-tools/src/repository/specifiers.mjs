/**
 * Module specifiers in source text, found with a parser and rewritten in place: every
 * module-path string literal of a file (static and dynamic imports, re-exports, `import()` types,
 * `vi.mock` and `require` paths) with its span, the relative specifier between two repository
 * files written the way the original was, and the edits applied without disturbing anything else.
 *
 * One rewriter for every move of code between places: the kit's own move into packages (the
 * maintainer codemod under `scripts/codemod/`) and `pnpm plugin convert`, which turns a tree plugin
 * into a package. Pure apart from the parser; no file is read here.
 */

import path from 'node:path'
import { parseSync } from 'oxc-parser'

const posix = path.posix

/** The extensions a module file may carry, longest first so `.d.ts` wins over `.ts`. */
export const MODULE_EXT = /\.(?:d\.mts|d\.ts|tsx|ts|mts|cts|mjs|cjs|jsx|js)$/

/** True when a specifier names a path (relative or absolute), not a bare package or alias. */
export const isRelative = s => s.startsWith('./') || s.startsWith('../') || s === '.' || s === '..'

/** Call expressions whose first string argument is a module path. */
export const PATH_CALLS = new Set([
  'vi.mock',
  'vi.doMock',
  'vi.unmock',
  'vi.doUnmock',
  'vi.importActual',
  'vi.importMock',
  'require',
  'require.resolve',
])

const calleeName = c =>
  c.type === 'Identifier'
    ? c.name
    : c.type === 'MemberExpression' && !c.computed
      ? `${calleeName(c.object)}.${c.property.name}`
      : null

/**
 * Every module-path string literal in a source: `{ value, start, end, how }`, spans with quotes.
 * `how` is `static` (an import or re-export declaration), `dynamic` (`import()`), `import-type`,
 * `import-equals`, `declare-module`, or the call that names a path (`vi.mock`, `require`…).
 */
export function specifierLiterals(file, text) {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`)
  const out = []
  const lit = (node, how) => {
    if (node?.type === 'Literal' && typeof node.value === 'string') {
      out.push({ value: node.value, start: node.start, end: node.end, how })
    } else if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
      out.push({ value: node.quasis[0].value.cooked, start: node.start, end: node.end, how })
    }
  }
  const visit = node => {
    if (!node || typeof node.type !== 'string') return
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
        lit(node.source, 'static')
        break
      case 'ImportExpression':
        lit(node.source, 'dynamic')
        break
      case 'TSImportType':
        lit(node.source ?? node.argument?.literal ?? node.argument, 'import-type')
        break
      case 'TSExternalModuleReference':
        lit(node.expression, 'import-equals')
        break
      case 'TSModuleDeclaration':
        lit(node.id, 'declare-module')
        break
      case 'CallExpression': {
        const name = calleeName(node.callee)
        if (name && PATH_CALLS.has(name)) lit(node.arguments[0], name)
        break
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue
      const v = node[key]
      if (Array.isArray(v)) for (const c of v) visit(c)
      else if (v && typeof v === 'object') visit(v)
    }
  }
  visit(program)
  return out
}

/**
 * The relative specifier from `fromFile` to `toFile` (both repo-relative), written the way the
 * original specifier was: with the target's extension when the original carried one (`.mjs`
 * scripts, `.ts` imports), as the folder when the original named a folder's `index`, else without
 * the extension. Always starts with `./` or `../`.
 */
export function relativeSpecifier(fromFile, toFile, original) {
  const orig = original.replace(/\?.*$/, '')
  const query = original.slice(orig.length)
  let target = toFile
  const origHasExt = MODULE_EXT.test(orig) || /\.(?:css|json|svg|txt|md|html)$/.test(orig)
  const origNamesIndex = /(^|\/)index(\.[a-z.]+)?$/.test(orig)
  if (!origHasExt) {
    target = target.replace(MODULE_EXT, '')
    if (!origNamesIndex && /\/index$/.test(target)) target = target.slice(0, -'/index'.length)
  } else if (/\.m?js$/.test(orig) && /\.m?ts$/.test(target)) {
    // `./x.js` written for a `.ts` file (TypeScript's NodeNext spelling): keep the `.js` form.
    target = target.replace(/\.(m?)ts$/, '.$1js')
  }
  let rel = posix.relative(posix.dirname(fromFile), target)
  // A module beside a folder of its own name (`config.ts` and `config/`), imported from inside
  // that folder: the path is the folder itself (`''`, `..`), which would name its index. Climb to
  // the module's own folder and name it.
  if (rel === '' || /^\.\.(?:\/\.\.)*$/.test(rel)) {
    rel = posix.join(
      posix.relative(posix.dirname(fromFile), posix.dirname(target)),
      posix.basename(target)
    )
  }
  if (!rel.startsWith('.')) rel = `./${rel}`
  return `${rel}${query}`
}

/** `@rocketflare/<id>` plus the subpath (`.` is the package itself). */
export function packageSpecifier(id, subpath, scope = '@rocketflare/') {
  return subpath === '.' ? `${scope}${id}` : `${scope}${id}/${subpath.replace(/^\.\//, '')}`
}

/**
 * Text with each `{ start, end, text }` replacement applied (spans of the original, end
 * exclusive, never overlapping). Applied from the end so earlier offsets stay valid.
 */
export function applyReplacements(source, replacements) {
  const sorted = [...replacements].sort((a, b) => b.start - a.start)
  let out = source
  let last = Number.POSITIVE_INFINITY
  for (const r of sorted) {
    if (r.end > last) throw new Error(`overlapping replacements at ${r.start}`)
    out = `${out.slice(0, r.start)}${r.text}${out.slice(r.end)}`
    last = r.start
  }
  return out
}

/** `"x"` → `"y"`, keeping the original quote character. */
export const requote = (literal, value) => `${literal[0]}${value}${literal[literal.length - 1]}`

/**
 * The import or re-export declaration (`import … from`, `export { … } from`) each static specifier
 * literal belongs to, keyed by the literal's start: what a rewriter needs to split one declaration
 * into several when its names now come from different modules.
 */
export function declarationsBySource(file, text) {
  const { program } = parseSync(file, text, { sourceType: 'module' })
  const out = new Map()
  for (const node of program.body) {
    if (
      (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration') &&
      node.source
    ) {
      out.set(node.source.start, node)
    }
  }
  return out
}

/**
 * One named specifier of such a declaration, written for its new module: `a`, `a as b`,
 * `type a as b`, where `name` is what the new module exports and the local (or exported) name is
 * kept. `wholeIsType`: the declaration itself is `import type` / `export type`, so no member repeats
 * the keyword.
 */
export function namedSpecifierText(s, name, isImport, wholeIsType) {
  const typeKw = !wholeIsType && (isImport ? s.importKind : s.exportKind) === 'type' ? 'type ' : ''
  const alias = isImport ? s.local.name : (s.exported.name ?? s.exported.value)
  return `${typeKw}${name}${alias !== name ? ` as ${alias}` : ''}`
}
