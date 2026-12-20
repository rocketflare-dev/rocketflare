/**
 * The plugin surface's machinery (#182), over fixture trees: the parser that measures it (each
 * re-export shape, across a workspace package), the reader of its JSON, and the `@rf/*` alias.
 * The claims about the surface this checkout publishes (the parser against the type checker over
 * the real entries, `packages/kit-tools/plugin-surface.json`, the real ledger, the rf-plugin reference's index)
 * are `apps/web/tests/kit-only/kit-tools/plugin-surface.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Ledger } from '../../src/plugins/internal/surface.mjs'
import {
  ledgerEntryOfModule,
  readLedger,
  resolveSpecifier,
} from '../../src/plugins/internal/surface.mjs'
import { createExportReader } from '../../src/repository/module-exports.mjs'

const temporary: string[] = []

function fixtureRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-plugin-surface-'))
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

describe('the parser', () => {
  /**
   * The barrel shapes the declared entries use, each in one fixture, so a regression names the
   * shape rather than a member of a 700-line surface.
   */
  it('follows each re-export shape to its declaration', () => {
    const root = fixtureRepo({
      'src/barrel.ts': [
        "export { a, type B } from './a'",
        "export { default as Widget } from './widget'",
        "export * from './star'",
        "export * as ns from './a'",
        "import { c } from './a'",
        'export { c }',
        'export const local = 1, other = 2',
        'export interface Merged { x: 1 }',
        'export const Merged = {}',
        'export declare function over(a: string): void',
        "export { z } from 'zod'",
      ].join('\n'),
      'src/a.ts': ['export function a() {}', 'export type B = string', 'export class c {}'].join(
        '\n'
      ),
      'src/widget.tsx': 'export default function Widget() { return null }',
      'src/star.ts': [
        "export { deep } from './deeper'",
        'export const fromStar = 1',
        'export default 1',
      ].join('\n'),
      'src/deeper.ts': [
        'export interface deep { one: 1; "two-x": 2; three(): void; three(a: 1): void; (): void; [k: string]: unknown; new (): deep }',
      ].join('\n'),
    })
    const reader = createExportReader({
      repoRoot: root,
      resolve: (importer, specifier) =>
        specifier.startsWith('.')
          ? path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
          : null,
    })
    const got = Object.fromEntries(
      reader.exportsOf('src/barrel.ts').map(e => [e.name, [e.kind, e.members.join(',')]])
    )
    expect(got).toEqual({
      a: ['function', ''],
      B: ['type', ''],
      c: ['class', ''],
      deep: ['interface', 'one,"two-x",three,()'],
      fromStar: ['const', ''],
      local: ['const', ''],
      Merged: ['interface', 'x'],
      ns: ['value', ''],
      other: ['const', ''],
      over: ['function', ''],
      Widget: ['function', ''],
      z: ['external', ''],
    })
  })

  it('throws naming the file when a re-export does not resolve', () => {
    const root = fixtureRepo({ 'src/x.ts': "export { gone } from './y'", 'src/y.ts': '' })
    const reader = createExportReader({
      repoRoot: root,
      resolve: (importer, specifier) => path.posix.join(path.posix.dirname(importer), specifier),
    })
    expect(() => reader.exportsOf('src/x.ts')).toThrow(/src\/x\.ts: 'gone' is not exported/)
  })
})

describe('the parser, across a workspace package', () => {
  it('follows `export *` and named re-exports from a declared entry into packages/kit-*', () => {
    const root = fixtureRepo({
      'apps/web/src/plugins/api/index.ts': [
        "export * from '@rocketflare/kit-sdk'",
        "export { tenantRef } from '@rocketflare/kit-core/tables'",
      ].join('\n'),
      'packages/kit-sdk/src/index.ts': "export * from './http'\nexport type { Ctx } from './ctx'",
      'packages/kit-sdk/src/http.ts': 'export function createRouter() {}',
      'packages/kit-sdk/src/ctx.ts': 'export interface Ctx { db: unknown }',
      'packages/kit-core/src/tables/index.ts': 'export const tenantRef = 1',
    })
    const reader = createExportReader({ repoRoot: root, resolve: resolveSpecifier })
    expect(
      reader.exportsOf('apps/web/src/plugins/api/index.ts').map(e => [e.name, e.kind, e.file])
    ).toEqual([
      ['createRouter', 'function', 'packages/kit-sdk/src/http.ts'],
      ['Ctx', 'interface', 'packages/kit-sdk/src/ctx.ts'],
      ['tenantRef', 'const', 'packages/kit-core/src/tables/index.ts'],
    ])
  })

  it('fails, naming the file, when the package has no such entry', () => {
    const root = fixtureRepo({
      'apps/web/src/plugins/api/index.ts': "export * from '@rocketflare/kit-sdk/gone'",
    })
    const reader = createExportReader({ repoRoot: root, resolve: resolveSpecifier })
    expect(() => reader.exportsOf('apps/web/src/plugins/api/index.ts')).toThrow(
      /plugins\/api\/index\.ts: cannot resolve '@rocketflare\/kit-sdk\/gone'/
    )
  })
})

// ---- readLedger: the JSON, and nothing else --------------------------------------------------

describe('readLedger', () => {
  const json = (members: Array<{ entry: string; kind: string; name: string }>) =>
    JSON.stringify({ schemaVersion: 1, aliases: {}, entries: [], members, moved: {} })

  it('reads the JSON the host has', () => {
    const root = fixtureRepo({
      'packages/kit-tools/plugin-surface.json': json([
        { entry: '@/plugins/api', kind: 'function', name: 'requestCtx' },
      ]),
    })
    const ledger = readLedger(root) as Ledger
    expect(ledger.source).toBe('json')
    expect(ledger.has('@/plugins/api', 'requestCtx')).toBe(true)
  })

  /**
   * The Markdown ledger went in 0.48 (#182): a `## Surface ledger` block is no longer a surface,
   * and a JSON that is not one is null — never a fall-through to the Markdown, never an empty pass.
   */
  it('is null when there is no JSON, or the JSON is not a surface — whatever the Markdown says', () => {
    const md = [
      '## Surface ledger',
      '',
      '```text',
      '@/plugins/api :: function :: requestCtx :: -',
      '```',
      '',
    ].join('\n')
    const cases: Record<string, string>[] = [
      { 'docs/plugin-api.md': md },
      { 'docs/plugin-api.md': md, 'packages/kit-tools/plugin-surface.json': '{ not json' },
      {
        'docs/plugin-api.md': md,
        'packages/kit-tools/plugin-surface.json': '{"schemaVersion": 99}',
      },
      { 'packages/kit-tools/plugin-surface.json': '{"schemaVersion": 1, "members": [{}]}' },
    ]
    for (const files of cases) expect(readLedger(fixtureRepo(files))).toBeNull()
  })
})

// ---- the alias ----------------------------------------------------------------------------------

describe('@rf/* — a second name for @/plugins/api/*, the entries before 1.0', () => {
  it('resolves to the entry the name it stands for resolves to, for `plugin convert`', () => {
    const from = 'apps/web/src/sales/api/routes.ts'
    expect(ledgerEntryOfModule(resolveSpecifier(from, '@rf'))).toBe('@/plugins/api')
    expect(ledgerEntryOfModule(resolveSpecifier(from, '@rf/peers'))).toBe('@/plugins/api/peers')
    expect(ledgerEntryOfModule(resolveSpecifier(from, '@rf/ui'))).toBe('@/plugins/api/ui')
    // Not a prefix match on the bare name: `@rfx` is somebody's package.
    expect(resolveSpecifier(from, '@rfx/thing')).toBeNull()
  })
})
