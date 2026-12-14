/**
 * Which scaffold files the upgrade calls the kit's: the base release's file rendered into the app's
 * names is the record, not the lock's hash. A file byte-identical to the base release under a hash
 * an older release wrote is replaced, never listed as the app's edit; a file that already is the
 * target's is current (no item, no diff); and the lock's hash of each is written again. Local git
 * only (`fixtures/upgrade-kit.ts`).
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatLock, LOCK_FILE } from '../../src/upgrade/release-manifest.mjs'
import { type Copy, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

const HOME = 'apps/web/src/home.ts'
const GONE = 'apps/web/src/gone.ts'
/** A hash no release of the fixture wrote. */
const STALE = '0'.repeat(64)

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

const lockOf = (copy: Copy) => JSON.parse(copy.read(LOCK_FILE))

/** The copy's lock with a hash for each of `rels` that no release wrote (an older release's). */
function staleHashes(copy: Copy, rels: string[]) {
  const lock = lockOf(copy)
  for (const rel of rels) lock.scaffold[rel] = STALE
  copy.write(LOCK_FILE, formatLock(lock))
  copy.commit('a lock written by an older release')
}

/** 1.0.1 changes home.ts and removes gone.ts; the copy is born at 1.0.0. */
function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  kit.release('1.0.1', {
    [HOME]: "export const title = 'Rocketflare'\nexport const home = '/start'\n",
    [GONE]: null,
  })
  return { kit, copy }
}

const paths = (xs: { path: string }[]) => xs.map(x => x.path)

describe('a scaffold file the base release made, under a stale lock hash', () => {
  it('is replaced (and a removed one removed), never listed as changed by the app', () => {
    const { copy } = scene()
    const born = lockOf(copy).scaffold[HOME]
    staleHashes(copy, [HOME, GONE])
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const s = r.plan.scaffold
    expect(paths(s.replaced)).toEqual([HOME])
    expect(paths(s.removed)).toEqual([GONE])
    expect(paths(s.changedByApp)).toEqual([])
    expect(paths(s.ownSinceBirth)).toEqual([])
    expect(paths(s.keptRemovedByKit)).toEqual([])
    expect(copy.read(HOME)).toBe("export const title = 'Acme Desk'\nexport const home = '/start'\n")
    expect(copy.exists(GONE)).toBe(false)
    // The lock's hash is the written file's, and the stale one for the removed file is gone.
    const lock = lockOf(copy)
    expect(lock.scaffold[HOME]).toMatch(/^[0-9a-f]{64}$/)
    expect(lock.scaffold[HOME]).not.toBe(born)
    expect(lock.scaffold[HOME]).not.toBe(STALE)
    expect(lock.scaffold[GONE]).toBeUndefined()
  })

  it('an app edit under a stale hash is still the app’s: listed, kept, with the kit’s diff', () => {
    const { copy } = scene()
    copy.write(HOME, "export const title = 'Acme Desk'\nexport const home = '/mine'\n")
    copy.commit('the app')
    staleHashes(copy, [HOME])
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode, r.out).toBe(0)
    expect(paths(r.plan.scaffold.changedByApp)).toEqual([HOME])
    expect(paths(r.plan.scaffold.replaced)).toEqual([])
  })
})

describe('a scaffold file that already is the target release’s', () => {
  for (const [name, stale] of [
    ['under the lock hash the rename wrote', false],
    ['under a stale lock hash', true],
  ] as const) {
    it(`${name}: no item, no diff, and the lock records it`, () => {
      const { copy } = scene()
      copy.write(HOME, "export const title = 'Acme Desk'\nexport const home = '/start'\n")
      copy.commit('the app took the change by hand')
      if (stale) staleHashes(copy, [HOME])
      const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
      expect(r.exitCode, r.out).toBe(0)
      const s = r.plan.scaffold
      for (const cls of ['replaced', 'changedByApp', 'ownSinceBirth', 'appFileThere'])
        expect(paths(s[cls]), cls).not.toContain(HOME)
      expect(r.plan.items.flatMap((i: any) => i.files ?? [])).not.toContain(HOME)
      expect(
        existsSync(path.join(copy.root, '.upgrade/1.0.1/diffs/scaffold', `${HOME}.diff`))
      ).toBe(false)
      expect(r.plan.writes.map((w: any) => w.path)).not.toContain(HOME)
      // The next upgrade calls it untouched by the lock as well.
      const lock = lockOf(copy)
      expect(lock.scaffold[HOME]).not.toBe(STALE)
      copy.commit('upgrade to 1.0.1')
      const again = upgrade(copy, ['--to', '1.0.1', '--no-fetch'])
      expect(again.out).toContain('Already on 1.0.1')
    })
  }
})
