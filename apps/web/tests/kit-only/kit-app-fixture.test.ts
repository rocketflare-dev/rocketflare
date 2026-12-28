/**
 * The test kit's fixture app is the kit's scaffold as it stands (kit 1.6): the snapshot under
 * `packages/kit-testkit/kit-app/` and its migrations are what
 * `scripts/codemod/kit-app-fixture.mjs` writes from `apps/web` and `packages/shared` now. A change
 * to a route, the assembly, the harness or a kit table shows here until the script runs again.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')

describe('the fixture app snapshot', () => {
  it('is current: the kit’s scaffold and schema, as the generator writes them', () => {
    let said = ''
    try {
      said = execFileSync('node', ['scripts/codemod/kit-app-fixture.mjs', '--check'], {
        cwd: REPO,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string }
      said = `${err.stdout ?? ''}${err.stderr ?? ''}`
    }
    expect(said.trim()).toBe('kit-app fixture: current')
  })

  // One is the whole schema, about 13,000 lines, and drizzle-kit writes one a migration: every app
  // takes what is under packages/, and none ever generates a migration there.
  it('no drizzle snapshot is under packages/: the newest is kept in scripts/codemod/', () => {
    const files = execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'packages'],
      { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 26 }
    ).split('\n')
    expect(files.filter(f => /_snapshot\.json$/.test(f) && existsSync(path.join(REPO, f)))).toEqual(
      []
    )
  })
})
