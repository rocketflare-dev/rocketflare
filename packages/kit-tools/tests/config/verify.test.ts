/**
 * `pnpm kit:verify` (`packages/kit-tools/bin/verify.mjs`, `src/upgrade/verify-lib.mjs`): a copy's
 * sealed packages against the release manifest. Each failure mode gets a case over a small tree
 * shaped like a copy (`fixtures/sealed-tree.ts`): a hand edit, a new file, a deleted file, a
 * package folder removed, CRLF line endings, a dependency version moved, the manifest missing or
 * edited; then the ownership records (a patch, an eject, a copy-out), `--save`, the kit
 * repository's own mode, the command itself, and the time over this checkout. The `config`
 * project: no database, no network.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hashBytes,
  LOCK_FILE,
  PATCHES_DIR,
  packageDigest,
  RELEASE_MANIFEST,
  readLock,
} from '../../src/upgrade/release-manifest.mjs'
import { parsePatch } from '../../src/upgrade/unified-diff.mjs'
import {
  EXIT,
  renderReport,
  saveLock,
  type VerifyReport,
  verifyTree,
} from '../../src/upgrade/verify-lib.mjs'
import { LOCKFILE, type SealedTree, sealedTree } from './fixtures/sealed-tree'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const BIN = path.join(REPO_ROOT, 'packages/kit-tools/bin/verify.mjs')
const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const PATCH = { mode: 'patch', kind: 'fix', reason: 'r', since: '1.0.0' }

/**
 * The files package `id`'s saved patch (`patches/<id>.patch`) adds, less those it deletes: what a
 * patched package holds beyond its shipped files. 0 for a patch opened and not saved yet.
 */
function filesAddedByPatch(root: string, id: string): number {
  const file = path.join(root, PATCHES_DIR, `${id}.patch`)
  if (!existsSync(file)) return 0
  const parsed = parsePatch(readFileSync(file, 'latin1'))
  if ('error' in parsed) throw new Error(`${file}: ${parsed.error}`)
  return parsed.files.reduce(
    (n, f) => n + (f.oldPath === null ? 1 : f.newPath === null ? -1 : 0),
    0
  )
}

const differences = (report: VerifyReport) =>
  (report.packages ?? []).flatMap(p => p.differences.map(d => `${d.kind} ${d.path}`))

/** `kit-alpha` patched by `edit`, with its patch recorded as `git diff` writes it. */
function patched(edit: (t: SealedTree) => void): SealedTree {
  const t = sealedTree({ ownership: { 'kit-alpha': PATCH } })
  edit(t)
  t.git('add', '-A', 'packages/kit-alpha')
  const patch = t.git('diff', '--cached', '--no-color', '--no-renames', '--', 'packages/kit-alpha')
  t.write('patches/kit-alpha.patch', patch)
  return t
}

describe('kit:verify on a copy as born', () => {
  it('is clean, and says so with what it checked', () => {
    const t = sealedTree()
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.mode).toBe('app')
    expect(report.checked).toEqual({ packages: 2, files: 7 })
    expect(report.manifest?.ok).toBe(true)
    expect(renderReport(report)).toMatch(
      /^kit:verify: clean, every kit package is release 1\.0\.0 \(7 files in 2 packages, listed by git, \d+ ms\)\.$/
    )
  })

  it('gives the same answer without git, by walking the folders', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const git = verifyTree(t.root, { lister: 'git' })
    const walk = verifyTree(t.root, { lister: 'walk' })
    expect(walk.lister).toBe('walk')
    expect(differences(walk)).toEqual(differences(git))
  })
})

describe('an edited package file', () => {
  it('is reported, not a failure: the file, its package, the merge on upgrade and the test command', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, text.replace("'a'", "'A'"))
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(differences(report)).toEqual([`edited ${ALPHA}`])
    const text2 = renderReport(report)
    expect(text2).toContain('kit:verify: 1 difference in 1 package from release 1.0.0')
    expect(text2).toContain(`kit-alpha\n  edited    ${ALPHA}`)
    expect(text2).toContain('`pnpm kit:upgrade` merges each edited file')
    expect(text2).toContain('TEST_KIT_PACKAGES=kit-alpha pnpm test')
    expect(text2).toContain('docs/CONCEPTS.md §13')
    expect(text2).not.toContain('kit:own')
    expect(text2).not.toContain('sealed')
  })

  it('exits 1 on the same edit under --strict', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const report = verifyTree(t.root, { strict: true })
    expect(report).toMatchObject({
      status: 'differences',
      strict: true,
      exitCode: EXIT.differences,
    })
  })

  it('lists a held file apart from the edited ones, with its base and reason', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    t.write('packages/kit-alpha/README.md', 'mine\n')
    const lock = JSON.parse(readFileSync(path.join(t.root, LOCK_FILE), 'utf8'))
    lock.held = {
      [ALPHA]: { base: '0.9.0', reason: 'the app’s rule stands' },
      'packages/kit-alpha/src/gone.ts': { base: '0.9.0', reason: 'r' },
    }
    t.write(LOCK_FILE, `${JSON.stringify(lock, null, 2)}\n`)
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.clean)
    expect(differences(report)).toEqual(['edited packages/kit-alpha/README.md', `held ${ALPHA}`])
    expect(report.held).toEqual([
      { path: ALPHA, package: 'kit-alpha', base: '0.9.0', reason: 'the app’s rule stands' },
    ])
    const text = renderReport(report)
    expect(text).toContain('kit:verify: 1 difference and 1 held file in 1 package')
    expect(text).toContain(`kit-alpha\n  edited    packages/kit-alpha/README.md`)
    expect(text).not.toContain(`edited    ${ALPHA}`)
    expect(text).toContain(`held: an upgrade could not merge these`)
    expect(text).toContain(`  ${ALPHA} (base 0.9.0: the app’s rule stands)`)
    // A held record whose file is the release's again is a note.
    expect(report.notes.join('\n')).toContain('packages/kit-alpha/src/gone.ts is held')
  })

  it('reports an untracked file added to a package, and a deleted one', () => {
    const t = sealedTree()
    t.write('packages/kit-alpha/src/extra.ts', 'export {}\n')
    rmSync(path.join(t.root, 'packages/kit-alpha/README.md'))
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(differences(report)).toEqual([
      'removed packages/kit-alpha/README.md',
      'added packages/kit-alpha/src/extra.ts',
    ])
    const text = renderReport(report)
    expect(text).toContain('removed   packages/kit-alpha/README.md')
    expect(text).toContain('added     packages/kit-alpha/src/extra.ts')
  })

  it('reports a file git ignores inside a package (it could shadow a module), not build output', () => {
    // `alpha.ts` beside a shipped `alpha.tsx` would be resolved first; an ignore rule hides it from
    // `git status`, not from the checks.
    const t = sealedTree()
    t.write('.gitignore', 'node_modules/\n**/dist/\n*.log\npackages/kit-alpha/src/shadow/\n')
    t.git('add', '.gitignore')
    t.git('commit', '-qm', 'ignore')
    t.write('packages/kit-alpha/src/shadow/alpha.ts', 'export const alpha = 1\n')
    t.write('packages/kit-alpha/dist/index.js', 'built\n')
    t.write('packages/kit-alpha/node_modules/x/index.js', 'dep\n')
    t.write('packages/kit-alpha/debug.log', 'log\n')
    expect(differences(verifyTree(t.root))).toEqual([
      'added packages/kit-alpha/src/shadow/alpha.ts',
    ])
  })

  it('reports a package folder removed entirely as one difference', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, 'packages/kit-alpha'), { recursive: true })
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['package-missing packages/kit-alpha'])
    expect(renderReport(report)).toContain('removed   packages/kit-alpha')
  })

  it('forgets the kit’s own plugin package once the app removed its plugin, and only then', () => {
    const files = {
      'packages/plugin-demo/package.json': '{ "name": "@rocketflare/plugin-demo" }\n',
      'packages/plugin-demo/plugin.json': '{ "id": "demo" }\n',
    }
    const t = sealedTree({ files })
    expect(verifyTree(t.root).status).toBe('clean')
    rmSync(path.join(t.root, 'packages/plugin-demo'), { recursive: true })
    // No surface names `demo`: the app removed the example, so there is nothing to check.
    const gone = verifyTree(t.root)
    expect(differences(gone)).toEqual([])
    expect(gone.notes.join('\n')).toContain('plugin-demo is not checked')
    // While a surface still names it, the package is missing.
    const manifest = JSON.parse(readFileSync(path.join(t.root, '.rocketflare.json'), 'utf8'))
    manifest.surfaces = [{ id: 'demo', kind: 'plugin' }]
    t.write('.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
    expect(differences(verifyTree(t.root))).toEqual(['package-missing packages/plugin-demo'])
  })

  it('reports a packages/kit-* folder the release does not have', () => {
    const t = sealedTree()
    t.write('packages/kit-mine/index.ts', 'export {}\n')
    expect(differences(verifyTree(t.root))).toEqual(['unknown-package packages/kit-mine'])
  })

  it('refuses a checkout whose line endings git rewrote, with the advice to check out again', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, text.replaceAll('\n', '\r\n'))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(differences(report)).toEqual([`line-endings ${ALPHA}`])
    expect(renderReport(report)).toContain('git config core.autocrlf false')
  })
})

describe('the manifest and the lock', () => {
  it('cannot verify without a manifest: exit 2, saying why', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, RELEASE_MANIFEST))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(renderReport(report)).toContain(`${RELEASE_MANIFEST} is missing`)
  })

  it('cannot verify against a manifest of a newer format', () => {
    const t = sealedTree()
    const file = path.join(t.root, RELEASE_MANIFEST)
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), format: 2 }))
    expect(verifyTree(t.root).exitCode).toBe(EXIT.cannotVerify)
  })

  it('catches a manifest edited to match an edited file, through the lock', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const file = path.join(t.root, RELEASE_MANIFEST)
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    manifest.packages['kit-alpha'].files['src/alpha.ts'] = hashBytes(Buffer.from('edited\n'))
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual([])
    expect(report.manifest?.ok).toBe(false)
    expect(report.status).toBe('differences')
    expect(renderReport(report)).toContain(`${RELEASE_MANIFEST} has changed since ${LOCK_FILE}`)
  })

  it('notes a copy with no lock, and still checks its packages', () => {
    const t = sealedTree({ lock: false })
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.notes).toContain(
      `${LOCK_FILE} is missing: the release manifest's own hash is not checked`
    )
  })
})

describe('dependencies (check 4)', () => {
  const moved = LOCKFILE.replace('version: 4.13.16', 'version: 4.14.0')

  it('reports a version pnpm-lock.yaml resolves differently from the release', () => {
    const t = sealedTree()
    t.write('pnpm-lock.yaml', moved)
    const report = verifyTree(t.root, { strict: true })
    // Drift is a line in the report, never a difference, even under --strict.
    expect(report.status).toBe('clean')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.dependencies).toEqual([
      {
        package: 'kit-alpha',
        name: 'hono',
        expected: '4.13.16',
        actual: '4.14.0',
        kind: 'version',
        group: 'dependencies',
      },
    ])
    expect(renderReport(report)).toContain('kit-alpha: hono 4.14.0, the release has 4.13.16')
    expect(renderReport(report)).toContain('drift only: not a failure')
  })

  it('accepts it when the app overrides it, in .rocketflare.json or pnpm-workspace.yaml', () => {
    const own = sealedTree({ overrides: { hono: { version: '4.14.0', reason: 'a fix' } } })
    own.write('pnpm-lock.yaml', moved)
    expect(verifyTree(own.root).status).toBe('clean')
    // The override records the version the app chose: another one is a difference.
    own.write('pnpm-lock.yaml', LOCKFILE.replace('version: 4.13.16', 'version: 4.15.0'))
    const other = verifyTree(own.root)
    expect(other.dependencies).toEqual([
      {
        package: 'kit-alpha',
        name: 'hono',
        expected: '4.14.0',
        actual: '4.15.0',
        kind: 'override',
      },
    ])
    expect(renderReport(other)).toContain(
      'kit-alpha: hono 4.15.0, but .rocketflare.json `overrides` records 4.14.0'
    )
    const pnpm = sealedTree()
    pnpm.write('pnpm-lock.yaml', moved)
    pnpm.write(
      'pnpm-workspace.yaml',
      "packages:\n  - 'packages/*'\noverrides:\n  'kit-alpha>hono': 4.14.0\n"
    )
    expect(verifyTree(pnpm.root).status).toBe('clean')
  })
})

describe('dependencies: what an app must keep', () => {
  const devMoved = LOCKFILE.replace('version: 5.0.5\n      zod', 'version: 5.1.0\n      zod')

  it("ignores a sealed package's devDependencies (its tests do not run here), and checks its peers", () => {
    const t = sealedTree()
    t.write('pnpm-lock.yaml', devMoved)
    expect(verifyTree(t.root).dependencies).toEqual([])
    t.write('pnpm-lock.yaml', LOCKFILE.replace('4.6.7(typescript@6.0.3)', '4.7.0'))
    expect(verifyTree(t.root).dependencies).toMatchObject([
      { package: 'kit-alpha', name: 'zod', expected: '4.6.7', actual: '4.7.0', kind: 'version' },
    ])
  })

  it("checks a patched package's devDependencies, which its tests run on, unless the patch owns its package.json", () => {
    const t = patched(t => t.write(ALPHA, 'patched\n'))
    t.write('pnpm-lock.yaml', devMoved)
    const report = verifyTree(t.root)
    expect(report.dependencies).toMatchObject([
      {
        package: 'kit-alpha',
        name: 'vitest',
        expected: '5.0.5',
        actual: '5.1.0',
        group: 'devDependencies',
      },
    ])
    const own = patched(t => {
      t.write(
        'packages/kit-alpha/package.json',
        '{ "name": "@rocketflare/kit-alpha", "version": "1.0.0" }\n'
      )
    })
    own.write('pnpm-lock.yaml', devMoved)
    const skipped = verifyTree(own.root)
    expect(skipped.dependencies).toEqual([])
    expect(skipped.notes).toContain(
      "kit-alpha's patch changes its package.json, so its dependencies are the app's: not checked"
    )
  })

  it('refuses an overrides record of the wrong shape', () => {
    const t = sealedTree({ overrides: { hono: '4.14.0' } })
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(renderReport(report)).toContain('overrides["hono"]: must be { version, reason }')
  })
})

describe('ownership (checks 2 and 3)', () => {
  it('a patched package equals the shipped package plus its patch: edits, additions, deletions', () => {
    const t = patched(t => {
      t.write(ALPHA, "export const alpha = 'patched'\nexport const beta = 'b'\n")
      t.write('packages/kit-alpha/src/added.ts', 'export const added = 1\n')
      rmSync(path.join(t.root, 'packages/kit-alpha/src/internal/gamma.ts'))
    })
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual([])
    expect(report.status).toBe('clean')
    expect(report.packages?.find(p => p.id === 'kit-alpha')?.state).toBe('patched')
  })

  it('counts and checks a file the patch adds: the release does not list it, the patch does', () => {
    const shipped = verifyTree(sealedTree({ ownership: { 'kit-alpha': PATCH } }).root)
    const before = shipped.packages?.find(p => p.id === 'kit-alpha')?.files ?? 0
    const ADDED = 'packages/kit-alpha/src/observability/added.ts'
    const t = patched(t => t.write(ADDED, 'export const added = 1\n'))
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.packages?.find(p => p.id === 'kit-alpha')?.files).toBe(before + 1)
    expect(report.checked?.files).toBe((shipped.checked?.files ?? 0) + 1)
    expect(filesAddedByPatch(t.root, 'kit-alpha')).toBe(1)
    expect(renderReport(report)).toContain(
      `kit-alpha: patched, the release plus patches/kit-alpha.patch (${before + 1} files, 1 file of them added by it)`
    )
    // Checked, not only counted: an edit beyond what the patch adds is a difference.
    t.write(ADDED, 'export const added = 2\n')
    expect(differences(verifyTree(t.root))).toEqual([`edited ${ADDED}`])
  })

  it('refuses a patch with a part that climbs out of its package, never skipping it', () => {
    const t = patched(t =>
      t.write(ALPHA, "export const alpha = 'patched'\nexport const beta = 'b'\n")
    )
    const patch = readFileSync(path.join(t.root, 'patches/kit-alpha.patch'), 'utf8')
    const climbing = 'packages/kit-alpha/../../evil.txt'
    t.write(
      'patches/kit-alpha.patch',
      `${patch}diff --git a/${climbing} b/${climbing}\nnew file mode 100644\n--- /dev/null\n+++ b/${climbing}\n@@ -0,0 +1 @@\n+x\n`
    )
    expect(differences(verifyTree(t.root))).toEqual(['patch-unreadable patches/kit-alpha.patch'])
  })

  it('reports a patched package edited beyond its patch', () => {
    const t = patched(t =>
      t.write(ALPHA, "export const alpha = 'patched'\nexport const beta = 'b'\n")
    )
    t.write(ALPHA, "export const alpha = 'patched again'\nexport const beta = 'b'\n")
    t.write('packages/kit-alpha/README.md', '# changed\n')
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['edited packages/kit-alpha/README.md', `edited ${ALPHA}`])
    expect(renderReport(report)).not.toContain('kit:own')
  })

  it('a package opened for a patch and not saved yet: clean as shipped, then its edits are reported', () => {
    const t = sealedTree({ ownership: { 'kit-alpha': PATCH } })
    const open = verifyTree(t.root)
    expect(open.status).toBe('clean')
    expect(open.packages?.find(p => p.id === 'kit-alpha')).toMatchObject({
      state: 'patched',
      patch: 'none',
    })
    expect(open.notes[0]).toContain('kit-alpha is open for a patch with nothing saved yet')
    t.write(ALPHA, 'edited\n')
    const edited = verifyTree(t.root)
    expect(edited.status).toBe('differences')
    expect(differences(edited)).toEqual([`edited ${ALPHA}`])
    expect(renderReport(edited)).toContain(`edited    ${ALPHA}`)
  })

  it('refuses a patch that reaches outside its package', () => {
    const t = patched(t => t.write(ALPHA, 'x\n'))
    t.write(
      'patches/kit-alpha.patch',
      readFileSync(path.join(t.root, 'patches/kit-alpha.patch'), 'utf8').replaceAll(
        'packages/kit-alpha/',
        'packages/kit-tools/'
      )
    )
    expect(differences(verifyTree(t.root))).toEqual(['patch-unreadable patches/kit-alpha.patch'])
  })

  it('skips an ejected package, and keeps checking the rest', () => {
    const t = sealedTree({
      ownership: { 'kit-alpha': { mode: 'eject', reason: 'r', since: '1.0.0' } },
    })
    t.write(ALPHA, 'mine now\n')
    t.write('packages/kit-tools/bin/verify.mjs', 'edited\n')
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['edited packages/kit-tools/bin/verify.mjs'])
    expect(report.checked).toEqual({ packages: 1, files: 2 })
    expect(renderReport(report)).toContain("kit-alpha: ejected, the app's own (not checked)")
  })

  it('says an app that ejected every package has left the kit, and lists each one', () => {
    const eject = { mode: 'eject', reason: 'r', since: '1.0.0' }
    const t = sealedTree({ ownership: { 'kit-alpha': eject, 'kit-tools': eject } })
    t.write(ALPHA, 'mine now\n')
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.checked).toEqual({ packages: 0, files: 0 })
    const text = renderReport(report)
    expect(text).toContain('every kit package is ejected')
    expect(text).toContain('this app has left the kit')
    expect(text).toContain("kit-alpha: ejected, the app's own (not checked)")
    expect(text).toContain("kit-tools: ejected, the app's own (not checked)")
  })

  it('keeps a package with a copied-out file sealed', () => {
    const t = sealedTree({
      ownership: {
        'kit-alpha/src/alpha.ts': { mode: 'copy-out', to: 'apps/web/src/alpha.ts', since: '1.0.0' },
      },
    })
    expect(verifyTree(t.root).status).toBe('clean')
    t.write(ALPHA, 'edited\n')
    expect(differences(verifyTree(t.root))).toEqual([`edited ${ALPHA}`])
  })

  it('cannot verify with an ownership record it does not understand: it never guesses', () => {
    const t = sealedTree({ ownership: { 'kit-alpha': { mode: 'borrow' } } })
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(renderReport(report)).toContain(
      'ownership["kit-alpha"].mode: one of copy-out, patch, eject, got "borrow"'
    )
  })

  it('takes an edited release manifest as the app’s once kit-tools is ejected, and --save records it', () => {
    const t = sealedTree({
      ownership: { 'kit-tools': { mode: 'eject', reason: 'r', since: '1.0.0' } },
    })
    const file = path.join(t.root, RELEASE_MANIFEST)
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('"format": 1', '"format": 1,\n  "mine": true')
    )
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.notes.join('\n')).toContain('kit-tools is ejected, so it is the app')
    expect(saveLock(t.root, report)).toEqual({ written: LOCK_FILE })
    expect(verifyTree(t.root).notes.join('\n')).not.toContain('has changed since')
  })
})

describe('--save', () => {
  it('records a patched package’s digest in the lock and keeps the scaffold half', () => {
    const t = patched(t => t.write(ALPHA, 'patched\n'))
    const before = readLock(t.root)
    if ('error' in before) throw new Error(before.message)
    const report = verifyTree(t.root)
    expect(saveLock(t.root, report)).toEqual({ written: LOCK_FILE })
    const after = readLock(t.root)
    if ('error' in after) throw new Error(after.message)
    const tree = {
      ...JSON.parse(readFileSync(path.join(t.root, RELEASE_MANIFEST), 'utf8')).packages['kit-alpha']
        .files,
    }
    tree['src/alpha.ts'] = hashBytes(Buffer.from('patched\n'))
    expect(after.lock.packages['kit-alpha']).toEqual({
      shipped: before.lock.packages['kit-alpha']?.shipped,
      patched: packageDigest(tree),
    })
    expect(after.lock.scaffold).toEqual(before.lock.scaffold)
  })

  it('refuses to record a tree with differences, and in the kit repository', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    expect(saveLock(t.root, verifyTree(t.root))).toMatchObject({ error: expect.any(String) })
    const kit = sealedTree({ app: null })
    expect(saveLock(kit.root, verifyTree(kit.root))).toEqual({
      error: 'the kit repository has no lock file',
    })
  })
})

describe('in the kit repository', () => {
  it('holds the tree to the committed manifest, and points at the maintainer tooling', () => {
    const t = sealedTree({ app: null })
    expect(verifyTree(t.root).status).toBe('clean')
    t.write(ALPHA, 'edited\n')
    const report = verifyTree(t.root)
    expect(report.mode).toBe('kit')
    expect(report.status).toBe('differences')
    const text = renderReport(report)
    expect(text).toContain('This is the kit repository: release.json must describe this tree.')
    expect(text).not.toContain('kit:own')
  })

  it('reports a plugin package folder the release does not have, without a record of its own', () => {
    // What `pnpm plugin convert` writes in a kit checkout used as a plugin host.
    const t = sealedTree({ app: null })
    t.write('packages/plugin-orders/package.json', '{ "name": "@acme/plugin-orders" }\n')
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(differences(report)).toEqual(['unknown-package packages/plugin-orders'])
    expect(report.plugins).toEqual([
      { id: 'orders', package: 'plugin-orders', version: null, state: 'unknown' },
    ])
  })
})

describe('the command', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 4000 })

  it('exits 0 on differences, 1 under --strict and 2 when it cannot verify; --json', () => {
    const t = sealedTree()
    expect(run('--root', t.root).status).toBe(0)
    t.write(ALPHA, 'edited\n')
    const json = run('--root', t.root, '--json')
    expect(json.status).toBe(0)
    const report = JSON.parse(json.stdout)
    expect(report).toMatchObject({ format: 2, status: 'differences', exitCode: 0 })
    expect(report.packages[0].differences).toEqual([{ path: ALPHA, kind: 'edited' }])
    const text = run('--root', t.root)
    expect(text.status).toBe(0)
    expect(text.stdout).toContain(`edited    ${ALPHA}`)
    expect(run('--root', t.root, '--strict').status).toBe(1)
    rmSync(path.join(t.root, RELEASE_MANIFEST))
    expect(run('--root', t.root).status).toBe(2)
    expect(run('--nope').status).toBe(2)
  })

  it('--save writes the lock only when clean', () => {
    const t = patched(t => t.write(ALPHA, 'patched\n'))
    const saved = run('--root', t.root, '--save')
    expect(saved.status).toBe(0)
    expect(saved.stdout).toContain(`wrote ${LOCK_FILE}`)
  })
})

describe('over this checkout', () => {
  it('checks every sealed file in well under a second', () => {
    const report = verifyTree(REPO_ROOT)
    // A floor, so a listing that lost the packages cannot pass by checking nothing: every file of
    // each kit package the app has not ejected (none, in the kit; all, in an app that ejected
    // every package, which checks nothing), a patched one's as its saved patch leaves it.
    const reports = report.packages ?? []
    expect(report.checked?.files).toBe(reports.reduce((n, p) => n + p.files, 0))
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, RELEASE_MANIFEST), 'utf8'))
    const shipped = manifest.packages as Record<string, { files: Record<string, string> }>
    let kitFiles = 0
    for (const [id, p] of Object.entries(shipped)) {
      const state = reports.find(r => r.id === id)?.state
      if (state === 'ejected') continue
      const expected =
        Object.keys(p.files).length + (state === 'patched' ? filesAddedByPatch(REPO_ROOT, id) : 0)
      expect(reports.find(r => r.id === id)?.files, id).toBe(expected)
      kitFiles += expected
    }
    if (!reports.some(p => p.state === 'ejected')) expect(kitFiles).toBeGreaterThan(1000)
    // Measured at about 0.12 s for 1,500 files on a loaded laptop; the bound is generous on purpose.
    expect(report.ms).toBeLessThan(2000)
  })
})
