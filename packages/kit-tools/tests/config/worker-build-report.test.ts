/**
 * The Worker build's report (`src/deploy/worker-build-report.mjs`): string and template literals
 * are counted out of a module's bytes (a 2 MB literal adds nothing to code bytes, the same bytes
 * as code do), and the plugin writes each chunk's hash, its modules with both figures, the
 * module graph and the app's budget, with the kit's never-at-startup list always in it, and the
 * plugins `.rocketflare.json` records as the app's own.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { literalBytes } from '../../src/deploy/code-bytes.mjs'
import {
  appOwnedPluginIds,
  NEVER_AT_STARTUP,
  WORKER_BUILD_REPORT,
  workerBuildReport,
} from '../../src/deploy/worker-build-report.mjs'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('literalBytes', () => {
  const big = 'x'.repeat(2_000_000)

  it('counts a 2 MB string literal, so it adds nothing to code bytes', () => {
    const code = `export const html = "${big}";\n`
    expect(code.length - literalBytes(code)).toBe('export const html = ;\n'.length)
  })

  it('counts template literal text, not the expressions inside it', () => {
    // The quasis' text (`ab`, `cd`); the call between them is code.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source under test is a template literal
    expect(literalBytes('const s = `ab${f(1)}cd`')).toBe(4)
    expect(literalBytes('const s = `abcd`')).toBe(4)
  })

  it('counts nothing for the same bytes as code', () => {
    const code = `export const n = [${'1,'.repeat(1_000_000)}];\n`
    expect(literalBytes(code)).toBe(0)
  })

  it('counts UTF-8 bytes, and nothing for no code', () => {
    expect(literalBytes('const s = "é"')).toBe(4)
    expect(literalBytes('')).toBe(0)
    expect(literalBytes(null)).toBe(0)
  })
})

describe('workerBuildReport', () => {
  it('reads the app-owned plugins from .rocketflare.json, and none when there is none', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'worker-report-own-'))
    made.push(root)
    expect(appOwnedPluginIds(root)).toEqual([])
    writeFileSync(
      path.join(root, '.rocketflare.json'),
      JSON.stringify({
        app: 'acme',
        surfaces: [
          {
            id: 'zeta',
            kind: 'plugin',
            anchor: 'packages/plugin-zeta/plugin.json',
            appOwned: true,
          },
          { id: 'crm', kind: 'plugin', anchor: 'packages/plugin-crm/plugin.json', appOwned: true },
          { id: 'sites', kind: 'plugin', source: { repo: 'https://example.com/sites' } },
          { id: 'orders', kind: 'domain', appOwned: true },
        ],
      })
    )
    expect(appOwnedPluginIds(root)).toEqual(['crm', 'zeta'])
  })

  it("carries the kit's never-at-startup list", () => {
    expect(NEVER_AT_STARTUP).toEqual([
      'react-dom/server',
      'pdf-lib',
      '@xmldom/xmldom',
      'xml-crypto',
      'xpath',
      'drizzle-cube/mcp-app-html',
    ])
  })

  it('applies to the Worker build only, and refuses an unknown ban mode', () => {
    const plugin = workerBuildReport({ webDir: '/x/apps/web' })
    const applies = plugin.applyToEnvironment as unknown as (e: { name: string }) => boolean
    expect(applies({ name: 'client' })).toBe(false)
    expect(applies({ name: 'worker' })).toBe(true)
    expect(() =>
      workerBuildReport({ webDir: '/x', banMode: 'warn' as unknown as 'report' })
    ).toThrow(/banMode is report or fail/)
    expect(() => workerBuildReport({ webDir: '/x', banMode: 'fail' })).not.toThrow()
  })

  it('writes every chunk with its hash, modules with code and literal bytes, the graph and the budget', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'worker-report-'))
    made.push(root)
    const webDir = path.join(root, 'apps/web')
    const entryId = path.join(webDir, 'src/worker.ts')
    const libId = path.join(root, 'node_modules/hono/dist/index.js')
    const workerCode = 'import "./assets/hono.js";\nconst s = "hello";\n'
    const plugin = workerBuildReport({
      webDir,
      neverAtStartup: ['sharp'],
    })
    const bundle = {
      'worker.js': {
        type: 'chunk',
        fileName: 'worker.js',
        isEntry: true,
        isDynamicEntry: false,
        facadeModuleId: entryId,
        code: workerCode,
        imports: ['assets/hono.js'],
        dynamicImports: [],
        moduleIds: [entryId],
        modules: { [entryId]: { code: 'const s = "hello";', renderedLength: 18 } },
      },
      'assets/hono.js': {
        type: 'chunk',
        fileName: 'assets/hono.js',
        isEntry: false,
        isDynamicEntry: false,
        facadeModuleId: null,
        code: 'export const h = 1',
        imports: [],
        dynamicImports: [],
        moduleIds: [libId],
        modules: { [libId]: { code: 'const h = 1;', renderedLength: 12 } },
      },
      'wrangler.json': { type: 'asset', fileName: 'wrangler.json' },
    }
    const ctx = {
      getModuleIds: () => [entryId, libId][Symbol.iterator](),
      getModuleInfo: (id: string) =>
        id === entryId
          ? { importers: [], importedIds: [libId], dynamicallyImportedIds: [] }
          : { importers: [entryId], importedIds: [], dynamicallyImportedIds: [] },
    }
    const write = plugin.writeBundle as unknown as (
      this: typeof ctx,
      o: { dir: string },
      b: typeof bundle
    ) => void
    write.call(ctx, { dir: path.join(webDir, 'dist/api') }, bundle)
    const report = JSON.parse(readFileSync(path.join(webDir, WORKER_BUILD_REPORT), 'utf8'))
    expect(report.webDir).toBe('apps/web')
    expect(report.outDir).toBe('apps/web/dist/api')
    expect(report.budget).toEqual({
      banMode: 'report',
      neverAtStartup: [...NEVER_AT_STARTUP, 'sharp'],
    })
    // No `.rocketflare.json` above `webDir`: no app-owned plugins.
    expect(report.appOwnedPlugins).toEqual([])
    expect(report.chunks).toEqual([
      {
        file: 'worker.js',
        isEntry: true,
        isDynamicEntry: false,
        facade: 'apps/web/src/worker.ts',
        sha256: createHash('sha256').update(workerCode).digest('hex'),
        imports: ['assets/hono.js'],
        dynamicImports: [],
        modules: [{ id: 'apps/web/src/worker.ts', size: 18, literals: 7 }],
      },
      expect.objectContaining({
        file: 'assets/hono.js',
        modules: [{ id: 'node_modules/hono/dist/index.js', size: 12, literals: 0 }],
      }),
    ])
    expect(report.modules).toEqual({
      'apps/web/src/worker.ts': { imports: ['node_modules/hono/dist/index.js'] },
      'node_modules/hono/dist/index.js': { importers: ['apps/web/src/worker.ts'] },
    })
  })
})
