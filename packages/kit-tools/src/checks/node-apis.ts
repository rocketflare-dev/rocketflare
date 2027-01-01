/**
 * The Node API scanner (`node-apis`, a kit check): no `process.env` and no Node-only API in code
 * the Worker or the browser runs, the app's `src/` and every workspace package's `src/` but the
 * Node programs'. Bindings arrive on the env and config through `loadConfig`, never from
 * `process`; a Node built-in the Workers runtime lacks (`node:fs`, `node:child_process`…) or a
 * Node-only driver (`pg`, `ws`) compiles, bundles under `nodejs_compat` and fails at run time.
 *
 * A package's own typecheck does not hold this: `types: []` keeps `@types/node` out of the
 * package's program only until a dependency's declarations reference it (pino's do, and so do
 * undici's). So this is a source scan, over parsed code (a comment never counts).
 *
 * Not scanned, by name: the packages that are Node programs (`NODE_PACKAGES`); a package's
 * `testing/` folder and test files under `src/`. Not scanned, by reach: in a plugin package, the
 * modules only its Node entries reach (`PLUGIN_NODE_SUBPATHS`: the build and CLI subpaths), following
 * imports from each entry its `exports` names; a module any other entry also reaches is scanned.
 *
 * Files are given as the test kit's `sourceFiles(root)` lists them: relative to `root` (`apps/web`),
 * a package's as `../../packages/<name>/src/…`. The check that runs it is
 * `packages/kit-testkit/checks/config/node-apis.test.ts`; its rules, over fixtures, are
 * `packages/kit-tools/tests/config/node-apis.test.ts`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import ts from 'typescript6'
import { PLUGIN_NODE_SUBPATHS } from '../repository/source-roots.mjs'
import { hidesWords } from './escapes'

/** One finding of a source scanner. */
export interface CheckFinding {
  readonly file: string
  readonly line: number
  readonly message: string
}

/**
 * Node built-ins the Workers runtime provides under `nodejs_compat`, and that kit or plugin code
 * uses. Anything else of `node:*` is refused until it is shown to run in a Worker and added here.
 * `node:buffer` and `node:crypto`: the `sso` plugin's SAML verifier, run in workerd by its own
 * spike; workerd's `node:crypto` is partial, so a new use is still proved in a Worker.
 */
export const WORKER_NODE_MODULES: ReadonlySet<string> = new Set([
  'node:async_hooks',
  'node:buffer',
  'node:crypto',
])

/** Node-only packages: a driver or socket library the Worker cannot load. */
const NODE_ONLY_PACKAGES = new Set(['pg', 'ws'])

const BUILTINS = new Set(builtinModules.filter(m => !m.startsWith('_')))

/**
 * The packages that are Node programs, by name, never in the Worker or the browser: the CLI, the
 * tooling, and the test and eval kits, which run under vitest.
 */
export const NODE_PACKAGES: readonly string[] = ['kit-cli', 'kit-tools', 'kit-testkit', 'kit-evals']

/** Folders of a package's `src/` that only tests load, and the packages that are Node programs. */
const NOT_RUNTIME = [
  ...NODE_PACKAGES.map(id => new RegExp(`(^|/)packages/${id}/src/`)),
  /\/testing\//,
  /\/tests\//,
  /\.test\.tsx?$/,
]

/** The files scanned, of `files` (relative to `root`, as `sourceFiles` lists them). */
export function nodeApiScannedFiles(files: readonly string[], root: string): string[] {
  const nodeOnly = nodeOnlyPluginFiles(files, root)
  return files.filter(
    f => !f.endsWith('.d.ts') && !NOT_RUNTIME.some(re => re.test(f)) && !nodeOnly.has(f)
  )
}

/** A plugin package's directory of a listed file (its `plugin-<id>` folder under packages), or null. */
const pluginPackageOf = (file: string) =>
  /^(.*?packages\/plugin-[^/]+)\/src\//.exec(file)?.[1] ?? null

/** The module specifiers a file loads at run time (type-only imports and exports load nothing). */
function runtimeSpecifiers(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      !node.importClause?.isTypeOnly &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text)
    } else if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      out.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/**
 * The files of each plugin package that only its Node entries reach (`PLUGIN_NODE_SUBPATHS`, as
 * its `package.json` `exports` names them), following its own imports: relative ones, and the
 * package's own name by subpath. A file any other entry also reaches stays scanned.
 */
function nodeOnlyPluginFiles(files: readonly string[], root: string): Set<string> {
  const out = new Set<string>()
  const byPackage = new Map<string, Set<string>>()
  for (const f of files) {
    const pkg = pluginPackageOf(f)
    if (pkg) byPackage.set(pkg, (byPackage.get(pkg) ?? new Set()).add(f))
  }
  for (const [pkg, own] of byPackage) {
    const manifestFile = path.join(root, pkg, 'package.json')
    if (!existsSync(manifestFile)) continue
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    const name: string = manifest.name ?? ''
    const entryOf = new Map<string, string>()
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      if (key.startsWith('./') && typeof target === 'string') {
        entryOf.set(key.slice(2), path.posix.normalize(`${pkg}/${target}`))
      }
    }
    const resolve = (from: string, spec: string): string | null => {
      let base: string
      if (spec.startsWith('.'))
        base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
      else if (name && spec.startsWith(`${name}/`))
        return entryOf.get(spec.slice(name.length + 1)) ?? null
      else return null
      const stem = base.replace(/\.(m?js|jsx?|tsx?)$/, '')
      for (const c of [
        base,
        `${stem}.ts`,
        `${stem}.tsx`,
        `${stem}/index.ts`,
        `${stem}/index.tsx`,
      ]) {
        if (own.has(c)) return c
      }
      return null
    }
    const reach = (entries: string[]): Set<string> => {
      const seen = new Set<string>()
      const queue = entries.filter(e => own.has(e))
      while (queue.length > 0) {
        const file = queue.pop() as string
        if (seen.has(file)) continue
        seen.add(file)
        for (const spec of runtimeSpecifiers(file, readFileSync(path.join(root, file), 'utf8'))) {
          const next = resolve(file, spec)
          if (next && !seen.has(next)) queue.push(next)
        }
      }
      return seen
    }
    const entries = (subs: (sub: string) => boolean) =>
      [...entryOf].filter(([sub]) => subs(sub)).map(([, file]) => file)
    const nodeEntries = entries(sub => PLUGIN_NODE_SUBPATHS.includes(sub))
    if (nodeEntries.length === 0) continue
    const node = reach(nodeEntries)
    const runtime = reach(entries(sub => !PLUGIN_NODE_SUBPATHS.includes(sub)))
    for (const f of node) if (!runtime.has(f)) out.add(f)
  }
  return out
}

/** What a module specifier refuses, or null. */
function refusedModule(specifier: string): string | null {
  if (specifier.startsWith('node:')) {
    return WORKER_NODE_MODULES.has(specifier) ? null : `imports ${specifier}`
  }
  const bare = specifier.split('/')[0] as string
  if (BUILTINS.has(bare)) return `imports the Node built-in '${specifier}' (as node:${bare})`
  if (NODE_ONLY_PACKAGES.has(bare)) return `imports the Node-only package '${bare}'`
  return null
}

/** `process`, or a string that starts as a refused module does: a text without either is clean. */
const NODE_WORDS = new RegExp(
  `\\bprocess\\b|['"\`](?:node:|(?:${[...BUILTINS, ...NODE_ONLY_PACKAGES].join('|')})(?:/|['"\`]))`
)

/** Every Node-only use in one file. */
export function findNodeApis(file: string, text: string): CheckFinding[] {
  if (!NODE_WORDS.test(text) && !hidesWords(text)) return []
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: CheckFinding[] = []
  const at = (node: ts.Node, message: string) =>
    found.push({
      file,
      line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      message,
    })
  const visit = (node: ts.Node): void => {
    // import … from 'x' · export … from 'x' · import('x') · require('x')
    let specifier: ts.Expression | undefined
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      specifier = node.moduleSpecifier
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      specifier = node.arguments[0]
    }
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const why = refusedModule(specifier.text)
      if (why) at(node, why)
    }
    // `process.x`, `process['x']`, and `globalThis.process`
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'process'
    ) {
      at(node, `reads ${node.getText(sf).split('\n')[0]}`)
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'globalThis' &&
      node.name.text === 'process'
    ) {
      at(node, 'reads globalThis.process')
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** Every Node-only use in the runtime files of `files` (relative to `root`, `apps/web`). */
export function nodeApiFindings(files: readonly string[], root: string): CheckFinding[] {
  return nodeApiScannedFiles(files, root).flatMap(rel =>
    findNodeApis(rel, readFileSync(path.join(root, rel), 'utf8'))
  )
}
