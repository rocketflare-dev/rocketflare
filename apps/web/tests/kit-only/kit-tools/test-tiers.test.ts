/**
 * Biome, given the app's written form of `files.includes` (`writtenFormEdits`), run with this
 * checkout's `biome.json` and Biome binary over a fixture checkout: it skips every kit package,
 * an edited or ejected one too.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/test-tiers.test.ts`, which
 * keeps the written forms over fixture checkouts): this one reads the checkout's `biome.json`.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  testTiers,
  writtenFormEdits,
} from '../../../../../packages/kit-tools/src/gate/test-tiers.mjs'

// The fixture checkout of the package test, as it builds it.
const PACKAGES = ['kit-alpha', 'kit-cli', 'kit-delta', 'kit-mcp']
const APP = { app: { slug: 'my-app' } }
/** A manifest carrying a key no tool reads now (a 1.0 pre-release ownership record). */
const app = (ownership: unknown) => ({ ...APP, ownership })
const eject = { mode: 'eject', reason: 'r', since: '1.0.0' }

let root: string
const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'test-tiers-'))
  for (const id of PACKAGES) mkdirSync(path.join(root, 'packages', id), { recursive: true })
  // Not kit packages: the app's own shared package, and a stray file.
  mkdirSync(path.join(root, 'packages/shared'), { recursive: true })
  write('packages/kit-notes.md', 'x')
  write('packages/kit-alpha/tests/api/a.test.ts', '')
  write('packages/kit-alpha/tests/config/b.test.ts', '')
  write('packages/kit-mcp/tests/api/c.test.ts', '')
  write('packages/kit-cli/tests/cli/d.test.ts', '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the written forms', () => {
  it('Biome, given the app’s form, skips every package, an edited or ejected one too', () => {
    const repo = path.resolve(import.meta.dirname, '../../../../..')
    copyFileSync(path.join(repo, 'biome.json'), path.join(root, 'biome.json'))
    spawnSync('git', ['init', '-q'], { cwd: root })
    const tiers = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': eject }) })
    for (const e of writtenFormEdits(root, tiers)) writeFileSync(path.join(root, e.file), e.text)
    const unused = 'let unused = 1\nexport {}\n'
    write('apps/web/src/a.ts', unused)
    write('packages/kit-alpha/src/b.ts', unused)
    write('packages/kit-mcp/src/c.ts', unused)
    const run = spawnSync(
      path.join(repo, 'node_modules/.bin/biome'),
      ['check', '--reporter=json', '.'],
      {
        cwd: root,
        encoding: 'utf8',
      }
    )
    const report = JSON.parse(run.stdout) as { diagnostics: Array<{ location: { path: unknown } }> }
    const files = new Set(
      report.diagnostics.map(d => {
        const p = d.location.path as string | { file: string }
        return typeof p === 'string' ? p : p.file
      })
    )
    expect([...files].sort()).toEqual(['apps/web/src/a.ts'])
  })
})
