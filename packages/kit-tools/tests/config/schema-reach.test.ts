/**
 * The files `drizzle-kit generate` loads (`schema-reach.mjs`), over a scratch tree: an import named
 * in a comment is not followed, a relative import that names no file is skipped and listed rather
 * than making the reach unknown, and a workspace package's `exports` pattern (`./*`) resolves.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  resolveExport,
  SCHEMA_BARREL,
  schemaReach,
  specifiersOf,
} from '../../src/upgrade/schema-reach.mjs'

let roots: string[] = []
afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
  roots = []
})

function tree(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-reach-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

describe('specifiersOf', () => {
  it('leaves out comments and keeps strings holding //', () => {
    const code = [
      '/**',
      ' *     export * from "./approvals/db/schema"',
      ' */',
      "// import { x } from './line-comment'",
      "export * from './real' // and a trailing comment",
      "const url = 'https://example.com/a' /* import './block' */",
      "export { y } from './after-url'",
    ].join('\n')
    expect(specifiersOf(code)).toEqual(['./real', './after-url'])
  })
})

describe('resolveExport', () => {
  it("matches an exact key first, else the pattern's longest prefix, conditions included", () => {
    const exports = {
      './plugins': { types: './src/plugins/index.ts', default: './src/plugins/index.ts' },
      './*': { types: './src/*.ts', default: './src/*.ts' },
      './comps/*': { import: './lib/comps/*.ts' },
      './private/*': null,
    }
    expect(resolveExport(exports, './plugins')).toBe('./src/plugins/index.ts')
    expect(resolveExport(exports, './comps/comps')).toBe('./lib/comps/comps.ts')
    expect(resolveExport(exports, './billing/invoices')).toBe('./src/billing/invoices.ts')
    expect(resolveExport(exports, './private/x')).toBeNull()
    expect(resolveExport('./index.ts', '.')).toBe('./index.ts')
    expect(resolveExport({ '.': './a.ts' }, './b')).toBeNull()
  })
})

describe('schemaReach', () => {
  it('follows a `./*` export and skips a relative import naming no file', () => {
    const root = tree({
      'packages/shared/package.json': JSON.stringify({
        name: '@acme/shared',
        exports: { './*': { types: './src/*.ts', default: './src/*.ts' } },
      }),
      'packages/shared/src/comps/comps.ts': "export const comps = 1\nimport './missing'\n",
      [SCHEMA_BARREL]: [
        '/**',
        ' * One line per plugin:',
        ' *     export * from "./approvals/db/schema"',
        ' */',
        "export * from './tables'",
      ].join('\n'),
      'apps/web/src/db/schema/tables.ts': "import { comps } from '@acme/shared/comps/comps'\n",
      'apps/web/tests/tables.test.ts': "import '../src/db/schema/tables'\n",
    })
    const reach = schemaReach(root)
    expect(reach).not.toBeNull()
    expect([...(reach ?? [])].sort()).toEqual([
      'apps/web/src/db/schema/index.ts',
      'apps/web/src/db/schema/tables.ts',
      'packages/shared/src/comps/comps.ts',
    ])
    expect(reach?.unresolved).toEqual(['packages/shared/src/comps/comps.ts: ./missing'])
  })

  it('is null when a workspace import resolves to nothing, or there is no barrel', () => {
    expect(schemaReach(tree({ 'apps/web/src/x.ts': '' }))).toBeNull()
    const root = tree({
      'packages/shared/package.json': JSON.stringify({
        name: '@acme/shared',
        exports: { '.': './src/index.ts' },
      }),
      [SCHEMA_BARREL]: "export * from '@acme/shared/nowhere'\n",
    })
    expect(schemaReach(root)).toBeNull()
  })
})
