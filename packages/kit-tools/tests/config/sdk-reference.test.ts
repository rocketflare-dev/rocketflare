/**
 * The kit SDK's reference generator (`src/plugins/reference/sdk-reference.mjs`) over a fixture package: one
 * page per `exports` subpath, a function's signature, an interface's members, a re-export resolved
 * to the file that declares it, a member typed by an unexported interface listed one level down,
 * and a declaration with no docblock. Shapes and paths only, never the prose.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sdkReferenceOutputs } from '../../src/plugins/reference/sdk-reference.mjs'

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
    expect(kit).toContain('|root: out\n|ai:{Ctx,defineTool}\n')
    expect(kit).not.toContain('unused')
    expect(kit.endsWith('<!-- END:kit-sdk-index -->\n\nafter\n')).toBe(true)
  })
})
