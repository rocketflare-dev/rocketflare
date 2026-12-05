/**
 * Every way `pnpm kit:upgrade` refuses, and what it leaves: a refusal says why, names the way out
 * and writes nothing to the app (only the git-ignored `.upgrade/`). It refuses only when it cannot
 * act safely: an ejected kit-tools, a dirty tree, a release that does not match its own manifest,
 * and the path cases (an entry under `.git`, a climbing `..`, a write through the app's symlink),
 * with the ordinary add beside them. A patch that no longer applies and an edit nobody recorded
 * are not refusals: the files are merged, and a conflict is held. Local git only.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  type Copy,
  cloneCopy,
  doctorRelease,
  type Kit,
  kitRepo,
  patchInCopy,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

let kit: Kit
let template: Copy
let made: { cleanup(): void }[] = []

/**
 * The copy patches `alpha5`. Releases: 1.0.1 changes `alpha5` (the patch cannot apply); 1.0.2 adds
 * a `.git/config` entry; 1.0.3 a `../escape.txt`; 1.0.4 has a package file its manifest does not
 * list the hash of; 1.0.5 adds `apps/web/src/linked/new.ts` and `apps/web/src/plain.ts`.
 */
beforeAll(() => {
  kit = kitRepo()
  const copy = renamedCopy(kit)
  patchInCopy(copy, 'kit-alpha', 'src/alpha.ts', t => t.replace('alpha5 = 5', 'alpha5 = 50'))
  copy.commit('patch kit-alpha')
  const alpha = kit.read('packages/kit-alpha/src/alpha.ts')
  kit.release('1.0.1', {
    'packages/kit-alpha/src/alpha.ts': alpha.replace('alpha5 = 5', 'alpha5 = 5_000'),
  })
  kit.release('1.0.2', { 'packages/kit-alpha/src/alpha.ts': alpha })
  doctorRelease(kit, '1.0.2', { '.git/config': '[core]\n\thooksPath = /tmp\n' })
  kit.release('1.0.3')
  doctorRelease(kit, '1.0.3', { '../escape.txt': 'out\n' })
  kit.release('1.0.4')
  doctorRelease(kit, '1.0.4', { 'packages/kit-alpha/src/alpha.ts': `${alpha}// one more\n` })
  kit.release('1.0.5', {
    'apps/web/src/linked/new.ts': 'export const n = 1\n',
    'apps/web/src/plain.ts': 'export const p = 1\n',
  })
  const fetched = upgrade(copy, ['--to', '1.0.5'])
  if (fetched.exitCode !== 0) throw new Error(fetched.out)
  rmSync(path.join(copy.root, '.upgrade/1.0.0'), { recursive: true, force: true })
  rmSync(path.join(copy.root, '.upgrade/1.0.5'), { recursive: true, force: true })
  template = copy
})
afterAll(() => {
  template?.cleanup()
  kit?.cleanup()
})
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function fresh(): Copy {
  const copy = cloneCopy(template)
  made.push(copy)
  return copy
}

/** Run, and hold the tree to byte-identical with git clean. */
function refused(copy: Copy, argv: string[]) {
  const before = snapshot(copy.root)
  const r = upgrade(copy, [...argv, '--no-fetch'])
  expect(r.exitCode, r.out).toBe(1)
  expect(snapshot(copy.root)).toEqual(before)
  expect(gitStatus(copy.root)).toBe('')
  return r
}

describe('refusals', () => {
  it('a patched file the release changed on the same lines: not refused; merged, the conflict held', () => {
    const copy = fresh()
    const r = upgrade(copy, ['--to', '1.0.1', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.refusals).toEqual([])
    // The patch is not re-applied: the patched file is the app's edit, merged like any other.
    expect(r.plan.packages.patched).toMatchObject([{ id: 'kit-alpha', merged: true }])
    // Both changed alpha5: the app's line stands, and the file is held from 1.0.0.
    expect(copy.read('packages/kit-alpha/src/alpha.ts')).toContain('alpha5 = 50\n')
    expect(r.plan.items[0]).toMatchObject({
      kind: 'conflict',
      files: ['packages/kit-alpha/src/alpha.ts'],
      base: '1.0.0',
    })
    expect(JSON.parse(copy.read('.rocketflare.lock.json')).held).toEqual({
      'packages/kit-alpha/src/alpha.ts': { base: '1.0.0', reason: '' },
    })
  })

  it('an ejected kit-tools: refused, the app owns its upgrader', () => {
    const copy = fresh()
    copy.setManifest(m => {
      m.ownership['kit-tools'] = {
        mode: 'eject',
        reason: 'the app keeps its own tooling for a while',
        since: '1.0.0',
      }
    })
    copy.commit('eject kit-tools')
    const r = refused(copy, ['--to', '1.0.5'])
    expect(r.out).toContain('kit-tools is ejected')
  })

  it('an edit nobody recorded in a kit package: not refused, the file left as the app has it', () => {
    const copy = fresh()
    copy.write('packages/kit-beta/src/index.ts', "export const b = 'edited'\n")
    copy.commit('an edit nobody recorded')
    const r = upgrade(copy, ['--to', '1.0.5', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('packages/kit-beta/src/index.ts')).toBe("export const b = 'edited'\n")
    expect(r.plan.writes.map((w: any) => w.path)).not.toContain('packages/kit-beta/src/index.ts')
  })

  it('a dirty tree: refused, naming the files', () => {
    const copy = fresh()
    copy.write('apps/web/src/draft.ts', 'export const d = 1\n')
    const r = upgrade(copy, ['--to', '1.0.5', '--no-fetch'])
    expect(r.exitCode).toBe(1)
    expect(r.out).toContain('the git tree is not clean')
    expect(r.out).toContain('?? apps/web/src/draft.ts')
  })

  it('a release whose files do not match its own manifest: refused', () => {
    const copy = fresh()
    const r = refused(copy, ['--to', '1.0.4', '--apply'])
    expect(r.out).toContain('release 1.0.4 does not match its own packages/kit-tools/release.json')
    expect(r.out).toContain('changed packages/kit-alpha/src/alpha.ts')
  })
})

describe('paths from a release', () => {
  it('an entry under .git: refused before anything is extracted', () => {
    const copy = fresh()
    const r = refused(copy, ['--to', '1.0.2', '--apply'])
    expect(r.out).toContain('".git/config" is inside a .git directory')
  })

  it('a climbing path: refused', () => {
    const copy = fresh()
    const r = refused(copy, ['--to', '1.0.3', '--apply'])
    expect(r.out).toContain(`"../escape.txt" has a '..' path segment`)
  })

  it("a file that would land through the app's symlink: refused, the link's target untouched", () => {
    const copy = fresh()
    const outside = mkdtempSync(path.join(os.tmpdir(), 'rf-outside-'))
    made.push({ cleanup: () => rmSync(outside, { recursive: true, force: true }) })
    mkdirSync(path.join(copy.root, 'apps/web/src'), { recursive: true })
    symlinkSync(outside, path.join(copy.root, 'apps/web/src/linked'))
    copy.commit('a link')
    const r = refused(copy, ['--to', '1.0.5', '--apply'])
    expect(r.out).toContain(
      'apps/web/src/linked/new.ts passes through the symlink apps/web/src/linked'
    )
    expect(snapshot(outside)).toEqual({})
  })

  it('an ordinary added file: written where it says', () => {
    const copy = fresh()
    const r = upgrade(copy, ['--to', '1.0.5', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('apps/web/src/plain.ts')).toBe('export const p = 1\n')
    expect(copy.read('apps/web/src/linked/new.ts')).toBe('export const n = 1\n')
  })
})
