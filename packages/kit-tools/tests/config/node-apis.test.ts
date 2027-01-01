/**
 * The Node API scanner's rules (`src/checks/node-apis.ts`), over samples and fixture trees: what it
 * catches, what it leaves (a comment, a string, a Worker built-in, the Node packages, the test
 * fakes, what only a plugin package's Node entries reach). The scan over a checkout is a kit check,
 * `packages/kit-testkit/checks/config/node-apis.test.ts`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sourceFiles } from '@rocketflare/kit-testkit/fixtures/source-files'
import { describe, expect, it } from 'vitest'
import { findNodeApis, nodeApiFindings } from '../../src/checks/node-apis'

/** Every finding under `root` (`apps/web` of a fixture tree), `<file>:<line> <what>`. */
const nodeApis = (root: string) =>
  nodeApiFindings(sourceFiles(root), root).map(f => `${f.file}:${f.line} ${f.message}`)

describe('the Node API scanner', () => {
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
    expect(findNodeApis('x.ts', sample).map(f => f.message)).toEqual([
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

  it('catches a name spelled by character code, which the text search before the parse cannot see', () => {
    expect(findNodeApis('a.ts', "import '\\x6eode:fs'")).toHaveLength(1)
    expect(findNodeApis('a.ts', 'export const a = \\u0070rocess.env')).toHaveLength(1)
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
