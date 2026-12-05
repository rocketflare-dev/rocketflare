/**
 * `pnpm lint` (Biome, configured by the root `biome.json`) reads every workspace package: a file
 * in `packages/kit-*` or `packages/plugin-*` is linted like one in `apps/web/src`. Proven by running
 * this checkout's Biome with this checkout's `biome.json` over a fixture tree in the OS temp
 * directory (Biome's stdin mode ignores `files.includes`, so it cannot prove this). Kit-only: it
 * reads the kit's own `biome.json`, which an app may change.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const BIOME = path.join(REPO_ROOT, 'node_modules/.bin/biome')
const root = mkdtempSync(path.join(tmpdir(), 'biome-packages-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

describe('biome.json', () => {
  it('lints a package’s files, and still skips node_modules', () => {
    copyFileSync(path.join(REPO_ROOT, 'biome.json'), path.join(root, 'biome.json'))
    execFileSync('git', ['init', '-q'], { cwd: root })
    write('.gitignore', 'node_modules\n')
    const unused = 'let unused = 1\nexport {}\n'
    write('apps/web/src/a.ts', unused)
    write('packages/kit-core/src/b.ts', unused)
    write('packages/plugin-orders/src/c.ts', unused)
    write('packages/kit-core/node_modules/dep/d.ts', unused)
    const run = spawnSync(BIOME, ['check', '--reporter=json', '.'], { cwd: root, encoding: 'utf8' })
    expect(run.status).not.toBe(0)
    const report = JSON.parse(run.stdout) as { diagnostics: Array<{ location: { path: unknown } }> }
    const files = new Set(
      report.diagnostics.map(d => {
        const p = d.location.path as string | { file: string }
        return typeof p === 'string' ? p : p.file
      })
    )
    expect([...files].sort()).toEqual([
      'apps/web/src/a.ts',
      'packages/kit-core/src/b.ts',
      'packages/plugin-orders/src/c.ts',
    ])
  })
})
