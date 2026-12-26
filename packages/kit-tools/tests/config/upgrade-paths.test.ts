// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * The upgrader against the shapes a release or an app can take that the central case does not:
 * a file renamed by case only, a file that becomes a folder and back, a release writing where the
 * app's .gitignore hides it, a read-only folder, a patch hunk whose lines appear twice, a release
 * tag that moved, a manifest edited to match an edit, a `.rocketflare.json` of a newer format, an
 * ignored file of the app's at a path the release adds, and a jump across two releases. Each says
 * what must hold: refused with nothing written, or applied with the right bytes. Local git only.
 */
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  formatReleaseManifest,
  hashBytes,
  packageDigest,
} from '../../src/upgrade/release-manifest.mjs'
import { verifyTree } from '../../src/upgrade/verify-lib.mjs'
import {
  type Copy,
  editInCopy,
  gitIn,
  type Kit,
  kitRepo,
  legacyLock,
  renamedCopy,
} from './fixtures/upgrade-kit'
import { gitStatus, snapshot, upgrade } from './fixtures/upgrade-run'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(files: Record<string, string | null> = {}): { kit: Kit; copy: Copy } {
  const kit = kitRepo(files)
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

/** Run, expect a refusal, and hold the app to byte-identical and git-clean. */
function refused(copy: Copy, argv: string[]) {
  const before = snapshot(copy.root)
  const r = upgrade(copy, argv)
  expect(r.exitCode, r.out).toBe(1)
  expect(snapshot(copy.root)).toEqual(before)
  expect(gitStatus(copy.root)).toBe('')
  return r
}

describe('paths and shapes', () => {
  it('a release renaming a file by case only is refused (git on macOS would record no change)', () => {
    const { kit, copy } = scene()
    gitIn(kit.dir, 'mv', 'packages/kit-alpha/src/beta.ts', 'packages/kit-alpha/src/Beta.ts')
    gitIn(kit.dir, 'mv', 'README.md', 'Readme.md')
    kit.release('1.0.1')
    const r = refused(copy, ['--to', '1.0.1', '--apply'])
    expect(r.out).toContain('renames files by case only')
    expect(r.out).toContain('packages/kit-alpha/src/beta.ts → packages/kit-alpha/src/Beta.ts')
    expect(r.out).toContain('README.md → Readme.md')
  })

  it('the app’s assembly, src/kit.ts, is never written, even untouched: its diff is reported', () => {
    const { kit, copy } = scene({ 'apps/web/src/kit.ts': 'export const units = []\n' })
    kit.release('1.0.1', { 'apps/web/src/kit.ts': "export const units = ['kit-new']\n" })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.ownSinceBirth.map((x: any) => x.path)).toEqual(['apps/web/src/kit.ts'])
    expect(r.plan.scaffold.replaced).toEqual([])
    expect(copy.read('apps/web/src/kit.ts')).toBe('export const units = []\n')
  })

  it('the app’s own prompt text, src/app-prompts.ts, is kept when a release first ships one', () => {
    const { kit, copy } = scene()
    const mine = "export const appPrompts = { appendix: { '*': 'Write plainly.' } }\n"
    copy.write('apps/web/src/app-prompts.ts', mine)
    copy.commit('the app’s own prompt text')
    kit.release('1.0.1', { 'apps/web/src/app-prompts.ts': 'export const appPrompts = {}\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.appFileThere).toEqual([])
    expect(r.plan.scaffold.ownSinceBirth.map((x: any) => x.path)).toEqual([
      'apps/web/src/app-prompts.ts',
    ])
    expect(copy.read('apps/web/src/app-prompts.ts')).toBe(mine)
  })

  it('a release that first ships src/app-prompts.ts adds it to an app without one', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'apps/web/src/app-prompts.ts': 'export const appPrompts = {}\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.added).toEqual([{ path: 'apps/web/src/app-prompts.ts' }])
    expect(copy.read('apps/web/src/app-prompts.ts')).toBe('export const appPrompts = {}\n')
  })

  it('the app’s own response headers, src/api/response-headers.ts, are kept when a release first ships the file', () => {
    const { kit, copy } = scene()
    const mine =
      "export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = { 'X-Robots-Tag': 'noindex' }\n"
    copy.write('apps/web/src/api/response-headers.ts', mine)
    copy.commit('the app’s own response headers')
    kit.release('1.0.1', {
      'apps/web/src/api/response-headers.ts':
        'export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {}\n',
    })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.appFileThere).toEqual([])
    expect(r.plan.scaffold.ownSinceBirth.map((x: any) => x.path)).toEqual([
      'apps/web/src/api/response-headers.ts',
    ])
    expect(copy.read('apps/web/src/api/response-headers.ts')).toBe(mine)
  })

  it('a release that first ships src/api/response-headers.ts adds it to an app without one', () => {
    const { kit, copy } = scene()
    const empty = 'export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {}\n'
    kit.release('1.0.1', { 'apps/web/src/api/response-headers.ts': empty })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.added).toEqual([{ path: 'apps/web/src/api/response-headers.ts' }])
    expect(copy.read('apps/web/src/api/response-headers.ts')).toBe(empty)
  })

  it('a release writing where the app’s .gitignore hides it is refused: git could not undo it', () => {
    const { kit, copy } = scene()
    copy.write('.gitignore', 'node_modules/\n.upgrade/\n*.local.md\n')
    copy.commit('the app ignores its local notes')
    kit.release('1.0.1', { 'docs/setup.local.md': 'hello\n' })
    const r = refused(copy, ['--to', '1.0.1', '--apply'])
    expect(r.out).toContain("the release writes files this app's .gitignore ignores")
    expect(r.out).toContain('docs/setup.local.md')
  })

  it('a package file that becomes a folder: the file goes first, then the folder is written', () => {
    const { kit, copy } = scene()
    rmSync(path.join(kit.dir, 'packages/kit-alpha/src/beta.ts'))
    kit.release('1.0.1', { 'packages/kit-alpha/src/beta.ts/index.ts': "export const beta = 'x'\n" })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('packages/kit-alpha/src/beta.ts/index.ts')).toBe("export const beta = 'x'\n")
    expect(verifyTree(copy.root).status).toBe('clean')
  })

  it('a scaffold folder that becomes a file: the kit’s new file is written, not dropped', () => {
    const { kit, copy } = scene({ 'docs/guide/a.md': 'a\n' })
    rmSync(path.join(kit.dir, 'docs/guide'), { recursive: true })
    kit.release('1.0.1', { 'docs/guide': 'now a file\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.added).toEqual([{ path: 'docs/guide' }])
    expect(copy.read('docs/guide')).toBe('now a file\n')
  })

  it('a folder of the app’s at a path the release adds as a file is left alone', () => {
    const { kit, copy } = scene()
    copy.write('docs/guide/mine.md', 'mine\n')
    copy.commit('the app’s own guide')
    kit.release('1.0.1', { 'docs/guide': 'the kit’s\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.scaffold.appFileThere).toMatchObject([{ path: 'docs/guide' }])
    expect(copy.read('docs/guide/mine.md')).toBe('mine\n')
  })

  it('a read-only folder: refused before the first write, never half written', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', {
      'README.md': '# Rocketflare\n\nchanged\n',
      'apps/web/src/home.ts': "export const title = 'Rocketflare'\nexport const home = '/x'\n",
    })
    chmodSync(path.join(copy.root, 'apps/web/src'), 0o555)
    try {
      const r = refused(copy, ['--to', '1.0.1', '--apply'])
      expect(r.out).toContain('the folder apps/web/src is read-only')
    } finally {
      chmodSync(path.join(copy.root, 'apps/web/src'), 0o755)
    }
  })

  it('an ignored file of the app’s at a path the release adds is never overwritten', () => {
    const { kit, copy } = scene()
    copy.write('.gitignore', 'node_modules/\n.upgrade/\n.dev.vars\n')
    copy.commit('ignore .dev.vars')
    writeFileSync(path.join(copy.root, '.dev.vars'), 'SECRET=mine\n')
    kit.release('1.0.1', { '.dev.vars': 'SECRET=\n' })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(copy.read('.dev.vars')).toBe('SECRET=mine\n')
  })
})

describe('an edited package file carried across a release', () => {
  it('an edit to a block that appears twice stays on its own copy when the other moves nearer', () => {
    const block = Array.from({ length: 9 }, (_, i) => `  step(${i + 1})\n`).join('')
    const file = `// one\n${block}// two\n${block}// three\n`
    const { kit, copy } = scene({ 'packages/kit-alpha/src/dup.ts': file })
    editInCopy(copy, 'kit-alpha', 'src/dup.ts', t => {
      const at = t.lastIndexOf('  step(5)\n')
      return `${t.slice(0, at)}  step(50)\n${t.slice(at + '  step(5)\n'.length)}`
    })
    copy.commit('edit the second block')
    // Twelve lines at the top put the FIRST block nearer the hunk's old line than the second.
    const top = Array.from({ length: 12 }, (_, i) => `// new ${i}\n`).join('')
    kit.release('1.0.1', { 'packages/kit-alpha/src/dup.ts': `${top}${file}` })
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    const after = copy.read('packages/kit-alpha/src/dup.ts')
    expect(after.indexOf('step(50)')).toBeGreaterThan(after.indexOf('// two'))
    // The edited file is merged three ways.
    expect(r.plan.packages.merged.map((m: { path: string }) => m.path)).toEqual([
      'packages/kit-alpha/src/dup.ts',
    ])
  })
})

describe('trust', () => {
  it('a release tag moved upstream after the mirror fetched it: refused, both commits named', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'README.md': '# one\n' })
    expect(upgrade(copy, ['--to', '1.0.1']).exitCode).toBe(0)
    kit.write('README.md', '# moved\n')
    gitIn(kit.dir, 'commit', '-qam', 'moved')
    gitIn(kit.dir, 'tag', '-f', '1.0.1')
    const r = refused(copy, ['--to', '1.0.1'])
    expect(r.out).toMatch(/release 1\.0\.1's tag moved: this app's mirror of .+ holds it at \w{12}/)
  })

  it('the tag of a release a retired lock holds a file at moved upstream: refused, as for the base and target', () => {
    const alpha = 'packages/kit-alpha/src/alpha.ts'
    const { kit, copy } = scene()
    kit.release('1.0.1', { [alpha]: kit.read(alpha).replace('alpha5 = 5', 'alpha5 = 500') })
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    // As a 1.5 upgrade left it: alpha.ts kept at the app's, held at 1.0.0.
    copy.write(alpha, copy.read(alpha).replace('alpha5 = 500', 'alpha5 = 50'))
    legacyLock(copy, { held: { [alpha]: '1.0.0' } })
    copy.commit('upgrade to 1.0.1 (alpha.ts held at 1.0.0)')
    kit.release('1.0.2', { 'README.md': '# two\n' })
    // 1.0.0, the release alpha.ts is held at, is cut again upstream.
    gitIn(kit.dir, 'checkout', '-q', '1.0.0')
    kit.write('README.md', '# moved\n')
    gitIn(kit.dir, 'commit', '-qam', 'moved')
    gitIn(kit.dir, 'tag', '-f', '1.0.0')
    gitIn(kit.dir, 'checkout', '-q', '-')
    const r = refused(copy, ['--to', '1.0.2', '--apply'])
    expect(r.out).toMatch(/release 1\.0\.0's tag moved: .*a file of this app is held at 1\.0\.0/)
  })

  it('a release.json edited to match an edit passes verify; the upgrade merges from the release and says so', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'README.md': '# x\n' })
    const rel = 'packages/kit-alpha/src/beta.ts'
    copy.write(rel, "export const beta = 'forged'\n")
    const m = JSON.parse(copy.read('packages/kit-tools/release.json'))
    m.packages['kit-alpha'].files['src/beta.ts'] = hashBytes(
      readFileSync(path.join(copy.root, rel))
    )
    m.packages['kit-alpha'].digest = packageDigest(m.packages['kit-alpha'].files)
    const text = formatReleaseManifest(m)
    copy.write('packages/kit-tools/release.json', text)
    copy.commit('a package edit with its manifest rewritten to match')
    // Nothing local tells them apart from a release: both are the app's files.
    expect(verifyTree(copy.root).status).toBe('clean')
    // The upgrade reads the release as fetched: the edit is an edit, kept, and the manifest named.
    const r = upgrade(copy, ['--to', '1.0.1', '--apply'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.packages.warnings.map((w: { warning: string }) => w.warning)).toContainEqual(
      expect.stringContaining("packages/kit-tools/release.json differs from release 1.0.0's own")
    )
    expect(copy.read(rel)).toBe("export const beta = 'forged'\n")
    expect(verifyTree(copy.root).packages?.find(p => p.id === 'kit-alpha')?.differences).toEqual([
      expect.objectContaining({ kind: 'edited', path: rel }),
    ])
  })

  it('a .rocketflare.json of a newer format is refused with the reason, never guessed at', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'README.md': '# x\n' })
    copy.setManifest(m => {
      m.format = 2
    })
    copy.commit('a later release’s tools wrote it')
    const r = refused(copy, ['--to', '1.0.1'])
    expect(r.out).toContain('.rocketflare.json is format 2, newer than this kit-tools reads (1)')
    expect(verifyTree(copy.root)).toMatchObject({ status: 'cannot-verify', exitCode: 2 })
  })

  it('an applied upgrade writes `format: 1` into .rocketflare.json', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'README.md': '# x\n' })
    expect(upgrade(copy, ['--to', '1.0.1', '--apply']).exitCode).toBe(0)
    expect(copy.manifest().format).toBe(1)
  })
})

describe('a jump across releases', () => {
  const note = (version: string, manual: boolean) =>
    `---\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: ${manual}\n---\n\nOne sentence for ${version}.\n\n## What changed\n\nx\n\n## How to apply\n\nDo the thing for ${version}.\n\n## Conflicts to expect\n\nnone\n\n## Verify\n\nok\n`

  it('lists every porting note between the two, the one with steps for a person marked', () => {
    const { kit, copy } = scene()
    kit.release('1.0.1', { 'docs/upgrades/1.0.1.md': note('1.0.1', true) })
    kit.release('1.0.2', { 'docs/upgrades/1.0.2.md': note('1.0.2', false) })
    const r = upgrade(copy, [])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.plan.to).toBe('1.0.2')
    expect(
      r.plan.notes.map((n: { version: string; manual: boolean; howToApply: string }) => [
        n.version,
        n.manual,
        n.howToApply,
      ])
    ).toEqual([
      ['1.0.1', true, 'Do the thing for 1.0.1.'],
      ['1.0.2', false, 'Do the thing for 1.0.2.'],
    ])
    expect(r.out).toContain('porting notes: 2 (steps for a person)')
  })
})
