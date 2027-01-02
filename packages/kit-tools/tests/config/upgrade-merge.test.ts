// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * `pnpm kit:upgrade` over a kit package file the app edited (`package-merge.mjs`): a run killed
 * between two writes leaves a tree git undoes. That the app's edit and the release's both land:
 * `upgrade-apply.test.ts`. A conflict: `upgrade-conflicts.test.ts`. Local git only
 * (`fixtures/upgrade-kit.ts`).
 */
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

/** The kit's alpha.ts at its last release with `edits` (a line's old text → new) applied. */
function kitAlpha(kit: Kit, edits: [string, string][]) {
  let text = kit.read(ALPHA)
  for (const [from, to] of edits) text = text.replace(from, to)
  return text
}

describe('a kit package file the app edited', () => {
  it('a run killed between two writes: no half-written file, git undoes it', () => {
    const { kit, copy } = scene()
    copy.write(ALPHA, copy.read(ALPHA).replace('alpha3 = 3', 'alpha3 = 30'))
    copy.commit('edit alpha3')
    kit.release('1.0.1', {
      [ALPHA]: kitAlpha(kit, [['alpha15 = 15', 'alpha15 = 150']]),
      'packages/kit-beta/src/index.ts': "export const b = 'two'\n",
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/h'\n",
    })
    const before = snapshot(copy.root)
    expect(() =>
      upgrade(copy, ['--to', '1.0.1', '--apply'], {
        afterWrite: i => {
          if (i === 1) throw new Error('killed')
        },
      })
    ).toThrow('killed')
    const strays = (dir: string): string[] =>
      readdirSync(path.join(copy.root, dir), { withFileTypes: true }).flatMap(e =>
        e.isDirectory()
          ? e.name === '.git' || e.name === '.upgrade' || e.name === 'node_modules'
            ? []
            : strays(path.join(dir, e.name))
          : e.name.includes('.rf-upgrade-')
            ? [path.join(dir, e.name)]
            : []
      )
    expect(strays('.')).toEqual([])
    copy.git('checkout', '--', '.')
    copy.git('clean', '-fd')
    expect(gitStatus(copy.root)).toBe('')
    expect(snapshot(copy.root)).toEqual(before)
    // Run again, it goes through to the same end.
    const again = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'])
    expect(again.exitCode, again.out).toBe(0)
    expect(copy.read(ALPHA)).toContain('alpha3 = 30\n')
    expect(copy.read(ALPHA)).toContain('alpha15 = 150\n')
    expect(existsSync(path.join(copy.root, '.upgrade/1.0.1/state.json'))).toBe(true)
  })
})
