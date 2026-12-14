/**
 * The test kit's fixture app is the kit's scaffold as it stands (kit 1.6): the snapshot under
 * `packages/kit-testkit/kit-app/` and its migrations are what
 * `scripts/codemod/kit-app-fixture.mjs` writes from `apps/web` and `packages/shared` now. A change
 * to a route, the assembly, the harness or a kit table shows here until the script runs again.
 */
import { execFileSync } from 'node:child_process'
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
})
