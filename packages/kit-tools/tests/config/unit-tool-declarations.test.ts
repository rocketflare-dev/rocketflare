/**
 * The static half of the egress check (`unitToolDeclarations`, `../../src/plugins/internal/
 * plugin-lib.mjs`) over a fixture tree: a tree plugin is read from `apps/web/src/plugins/<id>/`, a
 * plugin package from its engine (`packages/plugin-<id>/src/`) and its scaffold in the app, with
 * the name constants from its contracts, and tests are never read.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { unitToolDeclarations } from '../../src/plugins/internal/plugin-lib.mjs'

const roots: string[] = []

function tree(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-tools-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('unitToolDeclarations', () => {
  it('reads a plugin package from its engine, naming tools from its contracts', () => {
    const root = tree({
      'packages/plugin-books/plugin.json': '{}',
      'packages/plugin-books/src/contracts/index.ts': "export const LIST = 'books_list'\n",
      'packages/plugin-books/src/tools/tools.ts':
        'export const a = defineTool({ name: LIST, egress: false, schema })\n',
      'packages/plugin-books/tests/api/tools.test.ts':
        "defineTool({ name: 'from_a_test', schema })\n",
      'apps/web/src/plugins/books/api/routes.ts':
        "export const b = defineTool({ name: 'books_scaffold', egress: true, schema })\n",
    })
    const found = unitToolDeclarations(root, [{ kind: 'plugin', id: 'books' }])
    expect(found.map(d => [d.file, d.tools.map(t => [t.name, t.answers])])).toEqual([
      ['packages/plugin-books/src/tools/tools.ts', [['books_list', true]]],
      ['apps/web/src/plugins/books/api/routes.ts', [['books_scaffold', true]]],
    ])
  })

  it('reads a tree plugin from its tree, and a folder without plugin.json is not a package', () => {
    const root = tree({
      'packages/plugin-notes/src/tools.ts': "defineTool({ name: 'not_read', schema })\n",
      'apps/web/src/plugins/notes/tools.ts': "defineTool({ name: 'notes_list', schema })\n",
    })
    const found = unitToolDeclarations(root, [{ kind: 'plugin', id: 'notes' }])
    expect(found.map(d => [d.file, d.tools.map(t => [t.name, t.answers])])).toEqual([
      ['apps/web/src/plugins/notes/tools.ts', [['notes_list', false]]],
    ])
  })
})
