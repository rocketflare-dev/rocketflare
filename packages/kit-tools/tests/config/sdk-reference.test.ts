/**
 * The kit SDK's reference generator (`src/plugins/reference/sdk-reference.mjs`) over a fixture package: one
 * page per `exports` subpath, a function's signature, an interface's members, a re-export resolved
 * to the file that declares it, a member typed by an unexported interface listed one level down,
 * and a declaration with no docblock; then two packages at once, the second a test kit with nested
 * subpaths, an `internal/` entry and an alias. Shapes and paths only, never the prose.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  type ReferencePackage,
  referenceOutputs,
  sdkReferenceOutputs,
} from '../../src/plugins/reference/sdk-reference.mjs'

const temporary: string[] = []

function fixtureRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-sdk-reference-'))
  temporary.push(dir)
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, body)
  }
  return dir
}

afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

/** Relative specifiers only: the fixture has no workspace packages. */
const resolve = (importer: string, specifier: string) =>
  specifier.startsWith('.')
    ? path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
    : null

const root = fixtureRepo({
  'pkg/package.json': JSON.stringify({
    name: '@x/sdk',
    exports: { './ai': './src/ai.ts', './http': './src/http.ts' },
  }),
  'pkg/src/ai.ts': [
    '/** The ai module. */',
    "import type { Meta } from '../../other/meta'",
    "export { runAgent } from '../../other/run'",
    '/** Make a tool. */',
    'export function defineTool<I>(tool: { name: string; input: I }): string {',
    "  return 'x'",
    '}',
    '/** What run(ctx) is handed. */',
    'export interface Ctx<I = unknown> {',
    '  /** The organisation. */',
    '  tenantId: string',
    '  meta: Meta',
    '  once<T>(key: string, fn: () => Promise<T>): Promise<T>',
    '}',
    'export const LIMIT = 5',
  ].join('\n'),
  'pkg/src/http.ts':
    "export type { Ctx as AiCtx } from './ai'\nexport type Ctx2 = Ctx3\ninterface Ctx3 { a: number }\n",
  'other/run.ts': [
    '/** Start an agent run. */',
    'export async function runAgent(key: string): Promise<void> {}',
  ].join('\n'),
  'other/meta.ts': 'export interface Meta {\n  /** The key. */\n  key: string\n}\n',
})

const outputs = new Map(sdkReferenceOutputs(root, { packageDir: 'pkg', outDir: 'out', resolve }))
const ai = outputs.get('out/ai.md') ?? ''

/** The lines of one `## name` section. */
function section(page: string, name: string): string[] {
  const lines = page.split('\n')
  const start = lines.indexOf(`## ${name}`)
  expect(start, name).toBeGreaterThanOrEqual(0)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(l => l.startsWith('## '))
  return end < 0 ? rest : rest.slice(0, end)
}

describe('the kit SDK reference', () => {
  it('writes one page per subpath of the package exports', () => {
    expect([...outputs.keys()].sort()).toEqual(['out/ai.md', 'out/http.md', 'out/llms.txt'])
  })

  it('gives a function its signature, without the body', () => {
    const lines = section(ai, 'defineTool')
    expect(lines).toContain('function defineTool<I>(tool: { name: string; input: I }): string')
    expect(lines.join('\n')).not.toContain("return 'x'")
  })

  it("lists an interface's members with their types, one level into an unexported type", () => {
    const lines = section(ai, 'Ctx')
    expect(lines).toContain('interface Ctx<I = unknown>')
    expect(lines.some(l => l.startsWith('- `tenantId: string` — '))).toBe(true)
    expect(lines).toContain('- `meta: Meta`')
    expect(lines.some(l => l.startsWith('  - `key: string` — '))).toBe(true)
    expect(lines).toContain('- `once<T>(key: string, fn: () => Promise<T>): Promise<T>`')
  })

  it('resolves a re-export to the file that declares it', () => {
    const lines = section(ai, 'runAgent')
    expect(lines.some(l => l.includes('`other/run.ts`'))).toBe(true)
    expect(lines).toContain('async function runAgent(key: string): Promise<void>')
  })

  it('links a name another page renders, and expands an unexported alias target', () => {
    const http = outputs.get('out/http.md') ?? ''
    expect(section(http, 'AiCtx').some(l => l.includes('`pkg/src/ai.ts`'))).toBe(true)
    expect(section(http, 'Ctx2')).toContain('- `a: number`')
  })

  it('writes no docblock line for a declaration without one', () => {
    const lines = section(ai, 'LIMIT').filter(l => l.trim() !== '')
    expect(lines).toEqual(['const.', '```ts', 'const LIMIT = 5', '```'])
  })
})

describe('the index', () => {
  it('gives every export a line whose range starts at its heading', () => {
    const index = outputs.get('out/llms.txt') ?? ''
    const line = index.split('\n').find(l => l.startsWith('defineTool '))
    const [, page, from, to] = /^defineTool (\w+):(\d+)-(\d+) function — /.exec(line ?? '') ?? []
    expect(page).toBe('ai')
    const lines = ai.split('\n')
    expect(lines[Number(from) - 1]).toBe('## defineTool')
    expect(lines.slice(Number(from), Number(to)).some(l => l.startsWith('## '))).toBe(false)
  })

  it('fills KIT.md with the names units import and the guides name, never its own block', () => {
    const files = {
      'pkg/package.json': JSON.stringify({ name: '@x/sdk', exports: { './ai': './src/ai.ts' } }),
      'pkg/src/ai.ts': [
        'export function defineTool(): void {}',
        'export interface Ctx { a: number }',
        'export const LIMIT = 5',
        'export function unused(): void {}',
      ].join('\n'),
      'apps/web/src/notes/index.ts': "import { defineTool } from '@x/sdk/ai'\n",
      '.claude/rules/kit/agents.md': 'Read `Ctx` first.\n',
      'KIT.md':
        '# Kit\n\n<!-- BEGIN:kit-sdk-index -->\n`unused`\n<!-- END:kit-sdk-index -->\n\nafter\n',
    }
    const repo = fixtureRepo(files)
    const kit =
      new Map(sdkReferenceOutputs(repo, { packageDir: 'pkg', outDir: 'out', resolve })).get(
        'KIT.md'
      ) ?? ''
    expect(kit).toContain('|root: out (@x/sdk)\n|ai:{Ctx,defineTool}\n')
    expect(kit).not.toContain('unused')
    expect(kit.endsWith('<!-- END:kit-sdk-index -->\n\nafter\n')).toBe(true)
  })
})

describe('two packages', () => {
  const sdk: ReferencePackage = {
    packageDir: 'sdk',
    outDir: 'out/sdk',
    sources: ['apps/web/src'],
    pluginSources: 'src',
    tests: false,
  }
  const testkit: ReferencePackage = {
    packageDir: 'testkit',
    outDir: 'out/testkit',
    sources: ['apps/web/tests'],
    pluginSources: 'tests',
    tests: true,
    alias: '@tk',
    guidesNamingIt: true,
    onceEach: true,
  }
  const repo = fixtureRepo({
    'sdk/package.json': JSON.stringify({ name: '@x/sdk', exports: { './ai': './src/ai.ts' } }),
    'sdk/src/ai.ts': 'export function defineTool(): void {}\n',
    'testkit/package.json': JSON.stringify({
      name: '@x/testkit',
      exports: {
        './fixtures/host': './src/fixtures/host.ts',
        './integration': './src/integration.ts',
        './internal/secret': './src/internal/secret.ts',
      },
    }),
    'testkit/src/fixtures/host.ts': [
      '/** The host a test hands over. */',
      'export const testHost = {}',
      'export function helper(): void {}',
    ].join('\n'),
    'testkit/src/integration.ts': "export { helper } from './fixtures/host'\n",
    'testkit/src/internal/secret.ts': 'export function hidden(): void {}\n',
    'apps/web/src/notes/index.ts': "import { defineTool } from '@x/sdk/ai'\n",
    'apps/web/tests/notes/notes.test.ts': [
      "import { testHost } from '@x/testkit/fixtures/host'",
      "import { helper } from '@tk/integration'",
      "import { helper as again } from '@x/testkit/fixtures/host'",
    ].join('\n'),
    '.claude/rules/kit/agents.md': 'Wrap it in `testHost`, a word here only.\n',
    'KIT.md': '# Kit\n\n<!-- BEGIN:kit-sdk-index -->\n<!-- END:kit-sdk-index -->\n',
  })
  const out = new Map(referenceOutputs(repo, { packages: [sdk, testkit], resolve }))

  it('writes each package under its own folder, nested subpaths nested, internal ones left out', () => {
    expect([...out.keys()].sort()).toEqual([
      'KIT.md',
      'out/sdk/ai.md',
      'out/sdk/llms.txt',
      'out/testkit/fixtures/host.md',
      'out/testkit/integration.md',
      'out/testkit/llms.txt',
    ])
  })

  it('locates a nested page by its path under the folder, and names the other index', () => {
    const index = out.get('out/testkit/llms.txt') ?? ''
    expect(index).toMatch(/^testHost fixtures\/host:\d+-\d+ const — /m)
    expect(index).toContain('`out/sdk/llms.txt`')
    expect(index).toContain('`@tk/<subpath>`')
    expect(out.get('out/sdk/llms.txt')).toContain('`out/testkit/llms.txt`')
  })

  it('states each root once in KIT.md and lists a re-exported name under its last subpath', () => {
    const kit = out.get('KIT.md') ?? ''
    expect(kit).toContain('|root: out/sdk (@x/sdk)\n|ai:{defineTool}\n')
    expect(kit).toContain(
      '|root: out/testkit (@x/testkit, @tk)\n|fixtures/host:{testHost}\n|integration:{helper}\n'
    )
  })
})
