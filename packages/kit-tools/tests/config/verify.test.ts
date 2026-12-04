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
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hashBytes,
  LOCK_FILE,
  packageDigest,
  RELEASE_MANIFEST,
  readLock,
} from '../../src/upgrade/release-manifest.mjs'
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

const differences = (report: VerifyReport) =>
  (report.packages ?? []).flatMap(p => p.differences.map(d => `${d.kind} ${d.path}`))

/** `kit-alpha` patched by `edit`, with its patch recorded as `git diff` writes it. */
function patched(edit: (t: SealedTree) => void): SealedTree {
  const t = sealedTree({ ownership: { 'kit-alpha': { mode: 'patch', kind: 'fix', reason: 'r' } } })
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
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.status).toBe('clean')
    expect(report.mode).toBe('app')
    expect(report.checked).toEqual({ packages: 2, files: 7 })
    expect(report.manifest?.ok).toBe(true)
    expect(renderReport(report)).toMatch(
      /^kit:verify: clean, every sealed package is release 1\.0\.0 \(7 files in 2 sealed packages, listed by git, \d+ ms\)\.$/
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

describe('the tamper case', () => {
  it('a hand edit of one byte fails, naming the file, its package and the ways out', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, text.replace("'a'", "'A'"))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    expect(differences(report)).toEqual([`changed ${ALPHA}`])
    const text2 = renderReport(report)
    expect(text2).toContain('kit:verify: 1 difference in 1 sealed package from release 1.0.0')
    expect(text2).toContain(`kit-alpha (sealed)\n  changed   ${ALPHA}`)
    expect(text2).toContain('kit-alpha is sealed: every app has the same bytes')
    expect(text2).toContain('undo the edit: git checkout -- packages/kit-alpha')
    expect(text2).toContain('pnpm kit:own kit-alpha/src/alpha.ts copy-out')
    expect(text2).toContain(
      'pnpm kit:own kit-alpha patch --reason "…", then pnpm kit:own kit-alpha patch --save'
    )
    expect(text2).toContain('pnpm kit:own kit-alpha eject --reason "…"')
    expect(text2).toContain('docs/CONCEPTS.md §13')
  })

  it('reports an untracked file added to a package, and a deleted one', () => {
    const t = sealedTree()
    t.write('packages/kit-alpha/src/extra.ts', 'export {}\n')
    rmSync(path.join(t.root, 'packages/kit-alpha/README.md'))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    expect(differences(report)).toEqual([
      'missing packages/kit-alpha/README.md',
      'extra packages/kit-alpha/src/extra.ts',
    ])
    const text = renderReport(report)
    expect(text).toContain('or move a new file into the app')
    expect(text).toContain(
      'undo it (new files are deleted): git checkout -- packages/kit-alpha && git clean -f -d -- packages/kit-alpha'
    )
  })

  it('reports a package folder removed entirely as one difference', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, 'packages/kit-alpha'), { recursive: true })
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['package-missing packages/kit-alpha'])
    expect(renderReport(report)).toContain('restore it: git checkout -- packages/kit-alpha')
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
    expect(report.exitCode).toBe(EXIT.differences)
    expect(renderReport(report)).toContain(`${RELEASE_MANIFEST} has changed since ${LOCK_FILE}`)
  })

  it('notes a copy with no lock, and still checks its packages', () => {
    const t = sealedTree({ lock: false })
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.clean)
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
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    expect(report.dependencies).toEqual([
      {
        package: 'kit-alpha',
        name: 'hono',
        expected: '4.13.16',
        actual: '4.14.0',
        kind: 'version',
      },
    ])
    expect(renderReport(report)).toContain('kit-alpha: hono 4.14.0, the release has 4.13.16')
  })

  it('accepts it when the app overrides it, in .rocketflare.json or pnpm-workspace.yaml', () => {
    const own = sealedTree({ overrides: { hono: { version: '4.14.0', reason: 'a fix' } } })
    own.write('pnpm-lock.yaml', moved)
    expect(verifyTree(own.root).exitCode).toBe(EXIT.clean)
    const pnpm = sealedTree()
    pnpm.write('pnpm-lock.yaml', moved)
    pnpm.write(
      'pnpm-workspace.yaml',
      "packages:\n  - 'packages/*'\noverrides:\n  'kit-alpha>hono': 4.14.0\n"
    )
    expect(verifyTree(pnpm.root).exitCode).toBe(EXIT.clean)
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
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.packages?.find(p => p.id === 'kit-alpha')?.state).toBe('patched')
  })

  it('fails a patched package edited beyond its patch, and one whose patch is gone', () => {
    const t = patched(t =>
      t.write(ALPHA, "export const alpha = 'patched'\nexport const beta = 'b'\n")
    )
    t.write(ALPHA, "export const alpha = 'patched again'\nexport const beta = 'b'\n")
    t.write('packages/kit-alpha/README.md', '# changed\n')
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual([
      'changed packages/kit-alpha/README.md',
      `changed ${ALPHA}`,
    ])
    expect(renderReport(report)).toContain(
      'save the edits into the patch: pnpm kit:own kit-alpha patch --save'
    )
    rmSync(path.join(t.root, 'patches/kit-alpha.patch'))
    expect(differences(verifyTree(t.root))).toEqual(['patch-missing patches/kit-alpha.patch'])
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
    const t = sealedTree({ ownership: { 'kit-alpha': { mode: 'eject', reason: 'r' } } })
    t.write(ALPHA, 'mine now\n')
    t.write('packages/kit-tools/bin/verify.mjs', 'edited\n')
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['changed packages/kit-tools/bin/verify.mjs'])
    expect(report.checked).toEqual({ packages: 1, files: 2 })
    expect(renderReport(report)).toContain("kit-alpha: ejected, the app's own (not checked)")
  })

  it('keeps a package with a copied-out file sealed', () => {
    const t = sealedTree({
      ownership: { 'kit-alpha/src/alpha.ts': { mode: 'copy-out', to: 'apps/web/src/alpha.ts' } },
    })
    expect(verifyTree(t.root).exitCode).toBe(EXIT.clean)
    t.write(ALPHA, 'edited\n')
    expect(differences(verifyTree(t.root))).toEqual([`changed ${ALPHA}`])
  })

  it('notes an ownership record it does not understand, and checks that package as sealed', () => {
    const t = sealedTree({ ownership: { 'kit-alpha': { mode: 'borrow' } } })
    const report = verifyTree(t.root)
    expect(report.notes).toContain(
      "ownership of kit-alpha: unknown mode 'borrow', checked as sealed"
    )
    expect(report.packages?.find(p => p.id === 'kit-alpha')?.state).toBe('sealed')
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
    expect(verifyTree(t.root).exitCode).toBe(EXIT.clean)
    t.write(ALPHA, 'edited\n')
    const report = verifyTree(t.root)
    expect(report.mode).toBe('kit')
    expect(report.exitCode).toBe(EXIT.differences)
    const text = renderReport(report)
    expect(text).toContain('This is the kit repository: release.json must describe this tree.')
    expect(text).not.toContain('kit:own')
  })
})

describe('the command', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 4000 })

  it('exits 0, 1 and 2, and prints the report as JSON with --json', () => {
    const t = sealedTree()
    expect(run('--root', t.root).status).toBe(0)
    t.write(ALPHA, 'edited\n')
    const json = run('--root', t.root, '--json')
    expect(json.status).toBe(1)
    const report = JSON.parse(json.stdout)
    expect(report).toMatchObject({ format: 1, status: 'differences', exitCode: 1 })
    expect(report.packages[0].differences).toEqual([{ path: ALPHA, kind: 'changed' }])
    const text = run('--root', t.root)
    expect(text.stderr).toContain(`changed   ${ALPHA}`)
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
    // A floor, so a listing that lost the packages cannot pass by checking nothing.
    expect(report.checked?.files).toBeGreaterThan(1000)
    // Measured at about 0.12 s for 1,500 files on a loaded laptop; the bound is generous on purpose.
    expect(report.ms).toBeLessThan(2000)
  })
})
