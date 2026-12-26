// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The upgrade that retires `.rocketflare.lock.json` (`src/upgrade/legacy-lock.mjs`): an app a
 * 1.0–1.5 release left with a lock, holding a kit package file at an older release than the one
 * the app is on, and a row for an installed plugin. The held file is merged from the release its
 * record names, so a change it missed is offered again; a clean merge is written, a conflict is
 * marked and names that release; a release that cannot be read refuses the upgrade, naming the
 * file and the tag; the plugin row's manifest hash is compared once; and the lock is deleted, with
 * a "Retired records" section. Local git only (`fixtures/upgrade-kit.ts`).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hashBytes } from '../../src/upgrade/release-manifest.mjs'
import { installPlugin, PLUGIN_DIR, PLUGIN_ID, PLUGIN_VERSION } from './fixtures/plugin-package'
import {
  type Copy,
  gitIn,
  type Kit,
  kitRepo,
  legacyLock,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const LOCK = '.rocketflare.lock.json'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

/**
 * An app as a 1.5 upgrade left it: on 1.0.1, its alpha.ts kept at the app's own against a
 * conflict (so 1.0.1's `alpha10 = 100` never reached it), held at 1.0.0 in the lock, with the
 * orders plugin installed and its row; `alpha5` is `mine` in the app's file. 1.0.2 then changes
 * alpha18.
 */
function heldScene(mine: string): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  const { text } = installPlugin(copy.root)
  copy.commit('plugin add orders')
  const alpha100 = kit.read(ALPHA)
  kit.release('1.0.1', {
    [ALPHA]: alpha100
      .replace('alpha5 = 5', 'alpha5 = 500')
      .replace('alpha10 = 10', 'alpha10 = 100'),
  })
  const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
  if (r.exitCode !== 0) throw new Error(r.out)
  copy.write(ALPHA, alpha100.replace('alpha5 = 5', mine))
  legacyLock(copy, {
    held: { [ALPHA]: '1.0.0' },
    plugins: {
      [PLUGIN_ID]: { version: PLUGIN_VERSION, manifest: hashBytes(Buffer.from(text)) },
    },
  })
  copy.commit('upgrade to 1.0.1 (alpha.ts held at 1.0.0)')
  kit.release('1.0.2', { [ALPHA]: kit.read(ALPHA).replace('alpha18 = 18', 'alpha18 = 180') })
  return { kit, copy }
}

describe('a file the retired lock held', () => {
  it('merged cleanly from the release its record names: the change it missed is written', () => {
    // The app took 1.0.1's alpha5 by hand; alpha10 = 100 it never saw.
    const { copy } = heldScene('alpha5 = 500')
    const planned = upgrade(copy, ['--to', '1.0.2'])
    expect(planned.out).toContain(
      `retired: ${LOCK} deleted; 1 file it held merged from its recorded release`
    )
    const r = upgrade(copy, ['--to', '1.0.2', '--apply', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(ALPHA)
    // Merged from 1.0.1, the app's `alpha10 = 10` would have read as its own edit and stood.
    expect(text).toContain('alpha5 = 500\n')
    expect(text).toContain('alpha10 = 100\n')
    expect(text).toContain('alpha18 = 180\n')
    expect(r.plan.packages.merged).toEqual([{ id: 'kit-alpha', path: ALPHA, base: '1.0.0' }])
    expect(r.plan.packages.conflicts).toEqual([])
    // The lock is deleted, and said so.
    expect(copy.exists(LOCK)).toBe(false)
    expect(r.plan.retired).toMatchObject({
      lock: true,
      held: [{ path: ALPHA, base: '1.0.0', package: 'kit-alpha', kit: true }],
      plugins: [{ id: PLUGIN_ID, state: 'matches', version: PLUGIN_VERSION }],
    })
    const md = readFileSync(r.report?.md ?? '', 'utf8')
    expect(md).toContain('## Retired records')
    expect(md).toContain(ALPHA)
    // Nothing reads it again: the next upgrade is an ordinary one.
    copy.commit('upgrade to 1.0.2')
    expect(upgrade(copy, ['--to', '1.0.2']).out).toContain('Already on 1.0.2')
  })

  it('a conflict: written with its markers, the item naming the release it was merged from', () => {
    const { copy } = heldScene('alpha5 = 50')
    const r = upgrade(copy, ['--to', '1.0.2', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const text = copy.read(ALPHA)
    expect(text).toContain('<<<<<<< this app\nexport const alpha5 = 50\n')
    expect(text).toContain('export const alpha5 = 500\n>>>>>>> release 1.0.2\n')
    expect(text).toContain('alpha10 = 100\n')
    expect(r.plan.items[0]).toMatchObject({ kind: 'conflict', files: [ALPHA], base: '1.0.0' })
    expect(JSON.parse(copy.read('.upgrade/1.0.2/state.json')).conflicted).toEqual([ALPHA])
    expect(copy.exists(LOCK)).toBe(false)
  })

  it('its release cannot be read: refused, naming the file and the tag, nothing written', () => {
    const { kit, copy } = heldScene('alpha5 = 500')
    // A mirror of the kit (`--repo`) that no longer has 1.0.0.
    const mirror = mkdtempSync(path.join(os.tmpdir(), 'rf-mirror-'))
    made.push({ cleanup: () => rmSync(mirror, { recursive: true, force: true }) })
    execFileSync('git', ['clone', '-q', '--mirror', kit.dir, mirror])
    gitIn(mirror, 'tag', '-d', '1.0.0')
    rmSync(path.join(copy.root, '.upgrade'), { recursive: true, force: true })
    const before = snapshot(copy.root)
    const r = upgrade(copy, ['--to', '1.0.2', '--apply', '--repo', mirror])
    expect(r.exitCode, r.out).toBe(1)
    expect(snapshot(copy.root)).toEqual(before)
    expect(gitStatus(copy.root)).toBe('')
    expect(r.plan.refusals).toMatchObject([{ code: 'held-base-missing' }])
    expect(r.out).toContain(`${ALPHA}: held at 1.0.0`)
    expect(r.out).toContain('pass `--repo` a clone of the kit that holds the release tag (1.0.0)')
    expect(r.out).toContain(`delete its record from ${LOCK} \`held\` in a commit first`)
  })
})

describe("the retired lock's plugin rows", () => {
  it('a plugin whose release.json no longer hashes as its row says: a warning, once', () => {
    const { copy } = heldScene('alpha5 = 500')
    const lock = JSON.parse(copy.read(LOCK))
    lock.plugins[PLUGIN_ID].manifest = '0'.repeat(64)
    lock.plugins.billing = { version: '2.0.0', manifest: '1'.repeat(64) }
    copy.write(LOCK, `${JSON.stringify(lock, null, 2)}\n`)
    copy.commit('rows')
    const r = upgrade(copy, ['--to', '1.0.2'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.retired.plugins).toEqual([
      { id: 'billing', package: 'plugin-billing', version: '2.0.0', state: 'not-installed' },
      {
        id: PLUGIN_ID,
        package: 'plugin-orders',
        version: PLUGIN_VERSION,
        state: 'manifest-differs',
      },
    ])
    const warnings = r.plan.packages.warnings.map((w: { warning: string }) => w.warning)
    expect(warnings).toContainEqual(
      expect.stringContaining(`${PLUGIN_DIR}/release.json does not hash as ${LOCK} recorded it`)
    )
    expect(warnings).toContainEqual(
      expect.stringContaining(`${LOCK} has a row for plugin billing 2.0.0, which is not installed`)
    )
  })
})

describe('a lock the upgrade cannot read', () => {
  for (const [label, text] of [
    ['not JSON', '{ nope'],
    ['a held record with no release', '{ "held": { "packages/kit-alpha/src/alpha.ts": {} } }'],
  ] as const) {
    it(`${label}: refused before anything is written`, () => {
      const kit = kitRepo()
      const copy = renamedCopy(kit)
      made.push(copy, kit)
      copy.write(LOCK, text)
      copy.commit('a damaged lock')
      kit.release('1.0.1', { 'README.md': '# x\n' })
      const before = snapshot(copy.root)
      const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
      expect(r.exitCode, r.out).not.toBe(0)
      expect(r.out).toContain(LOCK)
      expect(snapshot(copy.root)).toEqual(before)
    })
  }
})
