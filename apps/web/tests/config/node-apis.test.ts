/**
 * No `process.env` and no Node-only API in code the Worker or the browser runs: the app's `src/`
 * and every workspace package's `src/` but the CLI's. Bindings arrive on the env and config through
 * `loadConfig`, never from `process`; a Node built-in the Workers runtime lacks (`node:fs`,
 * `node:child_process`…) or a Node-only driver (`pg`, `ws`) compiles, bundles under
 * `nodejs_compat` and fails at run time.
 *
 * A package's own typecheck does not hold this: `types: []` keeps `@types/node` out of the
 * package's program only until a dependency's declarations reference it (pino's do, and so do
 * undici's), and then `process.env` and `node:fs` typecheck in kit-core, kit-ai, kit-agents,
 * kit-mcp and kit-sdk. So this is a source scan, over parsed code (a comment never counts).
 *
 * Not scanned, by name: the packages that are Node programs (the CLI, kit-tools, the test and eval
 * kits; `NODE_PACKAGES`); and a package's `testing/` folder (the fakes and
 * binding stand-ins the tests run under Node), and test files under `src/` (a plugin's tests).
 * Not scanned, by reach: in a plugin package (`packages/plugin-*`), the modules only its Node
 * entries reach (`PLUGIN_NODE_SUBPATHS`: `./build`, `./cli`), following imports from each
 * entry its `exports` names; a module any other entry also reaches is scanned
 * (`nodeOnlyPluginFiles`).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  sourceFiles,
  unscannedRoots,
  WEB_ROOT,
} from '@rocketflare/kit-testkit/fixtures/source-files'
import { PLUGIN_NODE_SUBPATHS } from '@rocketflare/kit-tools/repository/source-roots'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

/**
 * Node built-ins the Workers runtime provides under `nodejs_compat`, and that kit or plugin code
 * uses. Anything else of `node:*` is refused until it is shown to run in a Worker and added here.
 * `node:buffer` and `node:crypto`: the `sso` plugin's SAML verifier (`Buffer`, `createHash`,
 * `createVerify`, `X509Certificate`), run in workerd by its own spike; workerd's `node:crypto` is
 * partial, so a new use is still proved in a Worker, not only in a test.
 */
const WORKER_NODE_MODULES = new Set(['node:async_hooks', 'node:buffer', 'node:crypto'])

/** Node-only packages: a driver or socket library the Worker cannot load. */
const NODE_ONLY_PACKAGES = new Set(['pg', 'ws'])

const BUILTINS = new Set(builtinModules.filter(m => !m.startsWith('_')))

/**
 * The packages that are Node programs, by name, never in the Worker or the browser: the CLI, the
 * tooling (kit-tools: the gate, the bootstrap, the guard, provisioning, all of it Node by design),
 * and the test and eval kits, which run under vitest.
 */
const NODE_PACKAGES = ['kit-cli', 'kit-tools', 'kit-testkit', 'kit-evals']

/** Folders of a package's `src/` that only tests load, and the packages that are Node programs. */
const NOT_RUNTIME = [
  ...NODE_PACKAGES.map(id => new RegExp(`(^|/)packages/${id}/src/`)),
  /\/testing\//,
  /\/tests\//,
  /\.test\.tsx?$/,
]

/** The files scanned, as `sourceFiles` lists them (relative to `apps/web`). */
function scannedFiles(root: string = WEB_ROOT): string[] {
  const all = sourceFiles(root)
  const nodeOnly = nodeOnlyPluginFiles(all, root)
  return all.filter(
    f => !f.endsWith('.d.ts') && !NOT_RUNTIME.some(re => re.test(f)) && !nodeOnly.has(f)
  )
}

/** A plugin package's directory of a listed file (`../../packages/plugin-x`), or null. */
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
function nodeOnlyPluginFiles(files: string[], root: string): Set<string> {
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
    const node = reach(entries(sub => PLUGIN_NODE_SUBPATHS.includes(sub)))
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

/** Every Node-only use in one file, `<file>:<line> <what>`. */
function findNodeApis(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const at = (node: ts.Node, what: string) =>
    found.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${what}`)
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

function nodeApis(root: string = WEB_ROOT): string[] {
  return scannedFiles(root).flatMap(rel =>
    findNodeApis(rel, readFileSync(path.join(root, rel), 'utf8'))
  )
}

describe('no process.env and no Node-only API in Worker or browser code', () => {
  it('finds none in the app or the kit packages', () => {
    expect(nodeApis()).toEqual([])
  })

  it('scans the app and every package that runs in the Worker or the browser', () => {
    // A scan that lost a package after a move passes with its code out of sight.
    const scanned = scannedFiles()
    expect(scanned.length).toBeGreaterThan(600)
    const node = NODE_PACKAGES.map(id => `../../packages/${id}/src/`)
    expect(unscannedRoots([...scanned, ...node])).toEqual([])
  })

  it('catches the uses it exists for, and not a comment, a string or a Worker built-in', () => {
    const sample = [
      "import { readFileSync } from 'node:fs'",
      "import path from 'path'",
      "import { Client } from 'pg'",
      "import { AsyncLocalStorage } from 'node:async_hooks'",
      "export { spawn } from 'node:child_process'",
      'export const url = process.env.DATABASE_URL',
      "export const mode = process['env']",
      'export const p = globalThis.process',
      "export const later = () => import('node:os')",
      '// process.env.NOT_READ',
      "export const text = 'process.env.NOT_READ'",
    ].join('\n')
    expect(findNodeApis('x.ts', sample).map(f => f.replace(/^x\.ts:\d+ /, ''))).toEqual([
      'imports node:fs',
      "imports the Node built-in 'path' (as node:path)",
      "imports the Node-only package 'pg'",
      'imports node:child_process',
      'reads process.env',
      "reads process['env']",
      'reads globalThis.process',
      'imports node:os',
    ])
  })

  it('reads a package file and leaves the CLI and the test fakes alone', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'node-apis-'))
    try {
      const write = (rel: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      const env = 'export const url = process.env.DATABASE_URL\n'
      write('apps/web/src/ok.ts', 'export const ok = 1\n')
      write('packages/kit-core/package.json', '{ "name": "@rocketflare/kit-core" }\n')
      write('packages/kit-core/src/db/client.ts', env)
      write('packages/kit-core/src/testing/fakes.ts', env)
      write('packages/kit-cli/package.json', '{ "name": "@rocketflare/kit-cli" }\n')
      write('packages/kit-cli/src/cli.ts', env)
      // `sourceFiles` lists through git.
      execFileSync('git', ['init', '-q'], { cwd: root })
      const found = nodeApis(path.join(root, 'apps/web'))
      expect(found).toEqual(['../../packages/kit-core/src/db/client.ts:1 reads process.env'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('leaves what only a plugin package’s build and CLI entries reach, and reads the rest', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'node-apis-'))
    try {
      const write = (rel: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        writeFileSync(path.join(root, rel), text)
      }
      const fs = "import { readFileSync } from 'node:fs'\nexport const r = readFileSync\n"
      const pkg = 'packages/plugin-pages'
      write('apps/web/src/ok.ts', 'export const ok = 1\n')
      const exports = { './server': './src/server.ts', './ui': './src/ui/index.ts' }
      write(
        `${pkg}/package.json`,
        JSON.stringify({
          name: '@x/plugin-pages',
          exports: { ...exports, './cli': './src/cli/index.ts', './build': './src/build.ts' },
        })
      )
      // Node-only: the entries, and a module only `build` reaches (by an explicit `.ts`).
      write(
        `${pkg}/src/build.ts`,
        `${fs}import { c } from './forms/compile.ts'\nimport { s } from './shared'\n`
      )
      write(`${pkg}/src/forms/compile.ts`, `${fs}export const c = 1\n`)
      write(`${pkg}/src/cli/index.ts`, `${fs}export * from './commands'\n`)
      write(`${pkg}/src/cli/commands.ts`, `${fs}import { t } from '../shared'\n`)
      // Reached by `build` and by `server`: read. A type-only import reaches nothing.
      write(`${pkg}/src/shared.ts`, `${fs}export const s = 1\nexport type T = 1\n`)
      write(
        `${pkg}/src/server.ts`,
        `${fs}import { s } from './shared'\nimport type { c } from './forms/compile'\n`
      )
      // The UI entry reaching a module through the package's own name: read.
      write(`${pkg}/src/ui/index.ts`, "import { x } from '@x/plugin-pages/cli'\n")
      execFileSync('git', ['init', '-q'], { cwd: root })
      const found = nodeApis(path.join(root, 'apps/web')).map(f => f.replace(/:\d+ .*/, ''))
      expect([...new Set(found)]).toEqual([
        `../../${pkg}/src/cli/commands.ts`,
        `../../${pkg}/src/cli/index.ts`,
        `../../${pkg}/src/server.ts`,
        `../../${pkg}/src/shared.ts`,
      ])
      // Without the UI's import of the CLI entry, only what `server` reaches is read.
      write(`${pkg}/src/ui/index.ts`, 'export const ui = 1\n')
      expect([
        ...new Set(nodeApis(path.join(root, 'apps/web')).map(f => f.replace(/:\d+ .*/, ''))),
      ]).toEqual([`../../${pkg}/src/server.ts`, `../../${pkg}/src/shared.ts`])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
