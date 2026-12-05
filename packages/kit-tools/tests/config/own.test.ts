/**
 * `pnpm kit:own` (`packages/kit-tools/bin/own.mjs`, `src/upgrade/own-lib.mjs`) over a small tree
 * shaped like a copy (`fixtures/sealed-tree.ts`): each mode planned, applied and run twice, its
 * refusals, the record it writes, the patch file and the lock, and `kit:verify` after each. The
 * `config` project: no database, no network.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyPlan, type OwnRequest, planOwn, renderPlan } from '../../src/upgrade/own-lib.mjs'
import { hashPath, RELEASE_MANIFEST, readLock } from '../../src/upgrade/release-manifest.mjs'
import { EXIT, renderReport, verifyTree } from '../../src/upgrade/verify-lib.mjs'
import { type SealedTree, sealedTree } from './fixtures/sealed-tree'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const BIN = path.join(REPO_ROOT, 'packages/kit-tools/bin/own.mjs')
const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const REASON = 'Changes the alpha constant the billing proxy reads'
const SHIPPED_ALPHA = "export const alpha = 'a'\nexport const beta = 'b'\n"

/** A copy whose kit-alpha has public, kit-internal and private modules, and an app importing one. */
const FILES: Record<string, string> = {
  'packages/kit-alpha/package.json': `${JSON.stringify({
    name: '@rocketflare/kit-alpha',
    version: '1.0.0',
    exports: {
      './alpha': './src/alpha.ts',
      './uses': './src/uses.ts',
      './types': './src/types.ts',
      './errors': './src/errors.ts',
      './registry': './src/registry.ts',
      './leans': './src/leans.ts',
      './internal/gamma': './src/internal/gamma.ts',
    },
  })}\n`,
  'packages/kit-alpha/src/uses.ts':
    "import { alpha } from './alpha'\nimport type { Gamma } from './types'\nexport const uses = (g?: Gamma) => alpha + (g ?? '')\n",
  'packages/kit-alpha/src/types.ts': 'export type Gamma = string\n',
  'packages/kit-alpha/src/priv.ts': 'export const priv = 1\n',
  'packages/kit-alpha/src/errors.ts': 'export class AlphaError extends Error {}\n',
  'packages/kit-alpha/src/registry.ts':
    'const entries = new Map<string, string>()\nexport const get = (k: string) => entries.get(k)\n',
  'packages/kit-alpha/src/leans.ts':
    "import { gamma } from './internal/gamma'\nexport const leans = gamma\n",
  'packages/kit-alpha/assets/logo.png': '\u0089PNG\u0000\u0001',
  'apps/web/package.json': `${JSON.stringify({ name: '@rocketflare/web', dependencies: { '@rocketflare/kit-alpha': 'workspace:*' } })}\n`,
  'apps/web/src/feature.ts':
    "import { uses } from '@rocketflare/kit-alpha/uses'\nexport const feature = uses()\n",
  'apps/cli/package.json': `${JSON.stringify({ name: '@rocketflare/cli' })}\n`,
}

const copy = (options: Parameters<typeof sealedTree>[0] = {}) =>
  sealedTree({ ...options, files: { ...FILES, ...options.files } })
const read = (t: SealedTree, rel: string) => readFileSync(path.join(t.root, rel), 'utf8')
const manifest = (t: SealedTree) => JSON.parse(read(t, '.rocketflare.json'))

/** Plan, apply, and plan again: the second plan must have nothing to do. */
function own(t: SealedTree, request: OwnRequest) {
  const plan = planOwn(t.root, request)
  if (plan.status !== 'plan') throw new Error(renderPlan(plan, request))
  const result = applyPlan(t.root, plan)
  return { plan, result, again: planOwn(t.root, request) }
}

describe('the kit repository and a malformed record', () => {
  it('refuses in the kit repository, with a clear line', () => {
    const t = copy({ app: null })
    const plan = planOwn(t.root, { piece: 'kit-alpha', mode: 'eject', reason: REASON })
    expect(plan.status).toBe('refused')
    expect(plan.refusal?.reason).toContain('this is the kit repository')
  })

  it('refuses to act on a record it cannot read', () => {
    const t = copy({ ownership: { 'kit-alpha': { mode: 'borrow' } } })
    expect(planOwn(t.root, {}).refusal?.reason).toContain('`ownership` or `overrides` is malformed')
  })
})

describe('patch', () => {
  it('opens a package, writes nothing without --apply, and is a no-op the second time', () => {
    const t = copy()
    const request = { piece: 'kit-alpha', mode: 'patch', reason: REASON, kind: 'fix' }
    const plan = planOwn(t.root, request)
    expect(plan.status).toBe('plan')
    expect(renderPlan(plan, request)).toContain(
      `Nothing written. To carry it out: pnpm kit:own kit-alpha patch --kind fix --reason "${REASON}" --apply`
    )
    expect(manifest(t).ownership).toBeUndefined()
    const { result, again } = own(t, request)
    expect(manifest(t).ownership).toEqual({
      'kit-alpha': { mode: 'patch', kind: 'fix', reason: REASON, since: '1.0.0' },
    })
    expect(result.verify.exitCode).toBe(EXIT.clean)
    expect(again.status).toBe('unchanged')
  })

  it('refuses a path, a missing reason and a thin one, each with the command to use', () => {
    const t = copy()
    const path_ = planOwn(t.root, {
      piece: 'kit-alpha/src/alpha.ts',
      mode: 'patch',
      reason: REASON,
    })
    expect(path_.refusal?.reason).toContain('patch takes a whole package, not a path')
    expect(path_.refusal?.instead).toContain(
      'pnpm kit:own kit-alpha/src/alpha.ts copy-out   (one file of it)'
    )
    expect(planOwn(t.root, { piece: 'kit-alpha', mode: 'patch' }).refusal?.reason).toContain(
      'a reason is required'
    )
    expect(
      planOwn(t.root, {
        piece: 'kit-alpha',
        mode: 'patch',
        reason: 'user asked for this change to happen today',
      }).refusal?.reason
    ).toContain('not who asked')
    expect(
      planOwn(t.root, { piece: 'kit-nope', mode: 'patch', reason: REASON }).refusal?.reason
    ).toContain('there is no sealed package kit-nope')
  })

  it('round trip: open, edit, --save, verify, release restores the shipped bytes', () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    // Opened and not saved: an edit is "not saved yet", never a bare tamper.
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'") // no final newline
    t.write('packages/kit-alpha/src/added.ts', 'export const added = 1\n')
    rmSync(path.join(t.root, 'packages/kit-alpha/src/internal/gamma.ts'))
    expect(renderReport(verifyTree(t.root))).toContain('these edits are not saved yet')
    const saved = own(t, { piece: 'kit-alpha', mode: 'patch', save: true })
    expect(saved.plan.patch?.files).toEqual([
      'extra src/added.ts',
      'changed src/alpha.ts',
      'missing src/internal/gamma.ts',
    ])
    expect(saved.result.verify.exitCode).toBe(EXIT.clean)
    expect(saved.again.status).toBe('unchanged')
    const patch = read(t, 'patches/kit-alpha.patch')
    expect(patch).toContain('\\ No newline at end of file')
    expect(patch).toContain('--- /dev/null')
    expect(patch).toContain('+++ /dev/null')
    // git agrees: the patch reverses cleanly off the tree.
    expect(
      spawnSync('git', ['apply', '--check', '-R', 'patches/kit-alpha.patch'], { cwd: t.root })
        .status
    ).toBe(0)
    const lock = readLock(t.root)
    if ('error' in lock) throw new Error(lock.message)
    expect(lock.lock.packages['kit-alpha']?.patched).toMatch(/^[0-9a-f]{64}$/)
    // Committed, then released: the shipped bytes come back from the patch.
    t.git('add', '-A')
    t.git('commit', '-q', '-m', 'patched')
    const released = own(t, { piece: 'kit-alpha', mode: 'release' })
    expect(released.result.verify.exitCode).toBe(EXIT.clean)
    expect(read(t, ALPHA)).toBe(SHIPPED_ALPHA)
    expect(existsSync(path.join(t.root, 'packages/kit-alpha/src/added.ts'))).toBe(false)
    expect(read(t, 'packages/kit-alpha/src/internal/gamma.ts')).toBe('export const gamma = 3\n')
    expect(existsSync(path.join(t.root, 'patches/kit-alpha.patch'))).toBe(false)
    expect(manifest(t).ownership).toEqual({})
    const after = readLock(t.root)
    if ('error' in after) throw new Error(after.message)
    expect(after.lock.packages['kit-alpha']?.patched).toBeUndefined()
    expect(released.again.status).toBe('unchanged')
  })

  it("releases a patch whose files were put back to the release's bytes (git checkout), refusing only real edits", () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'\n")
    own(t, { piece: 'kit-alpha', mode: 'patch', save: true })
    // The patched file back as the release has it, the patch file still there: nothing to lose.
    t.write(ALPHA, SHIPPED_ALPHA)
    const plan = planOwn(t.root, { piece: 'kit-alpha', mode: 'release' })
    expect(plan.refusal).toBeFalsy()
    // A file changed beyond the release's bytes and the patch is still an edit the patch lacks.
    t.write('packages/kit-alpha/src/internal/gamma.ts', 'export const gamma = 4\n')
    const refused = planOwn(t.root, { piece: 'kit-alpha', mode: 'release' })
    expect(refused.refusal?.reason).toContain('has edits the saved patch does not hold')
    expect(refused.refusal?.reason).toContain('packages/kit-alpha/src/internal/gamma.ts')
    expect(refused.refusal?.reason).not.toContain(ALPHA)
    t.write('packages/kit-alpha/src/internal/gamma.ts', 'export const gamma = 3\n')
    const released = own(t, { piece: 'kit-alpha', mode: 'release' })
    expect(released.result.verify.exitCode).toBe(EXIT.clean)
    expect(existsSync(path.join(t.root, 'patches/kit-alpha.patch'))).toBe(false)
    expect(read(t, ALPHA)).toBe(SHIPPED_ALPHA)
  })

  it('saves again after more edits on a committed patch, finding the shipped bytes through it', () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'\n")
    own(t, { piece: 'kit-alpha', mode: 'patch', save: true })
    t.git('add', '-A')
    t.git('commit', '-q', '-m', 'patched')
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'B'\n")
    expect(verifyTree(t.root).exitCode).toBe(EXIT.differences)
    const again = own(t, { piece: 'kit-alpha', mode: 'patch', save: true })
    expect(again.result.verify.exitCode).toBe(EXIT.clean)
    expect(read(t, 'patches/kit-alpha.patch')).toContain("-export const beta = 'b'")
  })

  it('refuses to save a binary change, and to release unsaved edits without --discard', () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    t.write('packages/kit-alpha/assets/logo.png', Buffer.from([0x89, 0x50, 0, 2]))
    const binary = planOwn(t.root, { piece: 'kit-alpha', mode: 'patch', save: true })
    expect(binary.refusal?.reason).toContain('a recorded patch holds text only')
    expect(binary.refusal?.reason).toContain('packages/kit-alpha/assets/logo.png')
    const release = planOwn(t.root, { piece: 'kit-alpha', mode: 'release' })
    expect(release.refusal?.reason).toContain('edits that were never saved')
    expect(release.refusal?.instead).toContain(
      'pnpm kit:own kit-alpha release --discard   (drop them)'
    )
    const discarded = own(t, { piece: 'kit-alpha', mode: 'release', discard: true })
    expect(discarded.result.verify.exitCode).toBe(EXIT.clean)
  })

  it('refuses to save when the shipped bytes are nowhere to be found, naming the file', () => {
    const t = copy({ git: false })
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    t.write(ALPHA, 'edited\n')
    const plan = planOwn(t.root, { piece: 'kit-alpha', mode: 'patch', save: true })
    expect(plan.refusal?.reason).toContain(`the release's bytes of ${ALPHA} are not here`)
  })
})

describe('eject', () => {
  it('records it; verify skips it; release re-seals an untouched tree and refuses an edited one with the diff', () => {
    const t = copy()
    const { result, again } = own(t, { piece: 'kit-alpha', mode: 'eject', reason: REASON })
    expect(manifest(t).ownership['kit-alpha']).toEqual({
      mode: 'eject',
      reason: REASON,
      since: '1.0.0',
    })
    expect(result.verify.exitCode).toBe(EXIT.clean)
    expect(again.status).toBe('unchanged')
    t.write(ALPHA, "export const alpha = 'mine'\nexport const beta = 'b'\n")
    expect(verifyTree(t.root).exitCode).toBe(EXIT.clean)
    const refused = planOwn(t.root, { piece: 'kit-alpha', mode: 'release' })
    expect(refused.status).toBe('refused')
    expect(refused.refusal?.reason).toContain(`changed ${ALPHA}`)
    expect(refused.diff).toContain("+export const alpha = 'mine'")
    expect(refused.diff).toContain("-export const alpha = 'a'")
    t.write(ALPHA, SHIPPED_ALPHA)
    const released = own(t, { piece: 'kit-alpha', mode: 'release' })
    expect(released.result.verify.exitCode).toBe(EXIT.clean)
    expect(manifest(t).ownership).toEqual({})
  })

  it('release --discard puts the release bytes back (an eject left behind by an upgrade), the refusal names it', () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'eject', reason: REASON })
    t.write(ALPHA, "export const alpha = 'mine'\nexport const beta = 'b'\n")
    t.git('commit', '-qam', 'the app changes its ejected package')
    const refused = planOwn(t.root, { piece: 'kit-alpha', mode: 'release' })
    expect(refused.refusal?.instead?.join('\n')).toContain(
      'pnpm kit:own kit-alpha release --discard'
    )
    const released = own(t, { piece: 'kit-alpha', mode: 'release', discard: true })
    expect(read(t, ALPHA)).toBe(SHIPPED_ALPHA)
    expect(released.result.verify.exitCode).toBe(EXIT.clean)
    expect(manifest(t).ownership).toEqual({})
  })

  it('takes a package id only, and --all ejects every package', () => {
    const t = copy()
    expect(
      planOwn(t.root, { piece: 'kit-alpha/src', mode: 'eject', reason: REASON }).refusal?.reason
    ).toContain('eject takes a whole package')
    const all = own(t, { all: true, mode: 'eject', reason: REASON })
    expect(all.plan.ejected).toEqual(['kit-alpha', 'kit-tools'])
    expect(renderPlan(all.plan, {})).toContain('kit-tools is ejected')
    expect(renderPlan(all.plan, {})).toContain('this app has left the kit')
    expect(Object.keys(manifest(t).ownership)).toEqual(['kit-alpha', 'kit-tools'])
    expect(all.again.status).toBe('unchanged')
    expect(verifyTree(t.root).checked).toEqual({ packages: 0, files: 0 })
  })

  it('says the app has left the kit only when the last package is ejected', () => {
    const t = copy()
    const one = own(t, { piece: 'kit-alpha', mode: 'eject', reason: REASON })
    expect(renderPlan(one.plan, {})).not.toContain('left the kit')
    const last = own(t, { piece: 'kit-tools', mode: 'eject', reason: REASON })
    expect(renderPlan(last.plan, {})).toContain('this app has left the kit')
  })

  it('turns a patch into an eject, deleting the patch file', () => {
    const t = copy()
    own(t, { piece: 'kit-alpha', mode: 'patch', reason: REASON })
    t.write(ALPHA, 'patched\n')
    own(t, { piece: 'kit-alpha', mode: 'patch', save: true })
    own(t, { piece: 'kit-alpha', mode: 'eject', reason: REASON })
    expect(existsSync(path.join(t.root, 'patches/kit-alpha.patch'))).toBe(false)
    expect(read(t, ALPHA)).toBe('patched\n')
    expect(verifyTree(t.root).exitCode).toBe(EXIT.clean)
  })
})

describe('copy-out', () => {
  it('copies a public module, its relative imports as package names, and points the app at the copy', () => {
    const t = copy()
    const request = { piece: 'kit-alpha/src/uses.ts', mode: 'copy-out' }
    const { plan, result, again } = own(t, request)
    const to = 'apps/web/src/own/kit-alpha/uses.ts'
    expect(plan.copy).toEqual({
      from: 'packages/kit-alpha/src/uses.ts',
      to,
      importers: ['apps/web/src/feature.ts'],
      specifiers: ['@rocketflare/kit-alpha/uses'],
    })
    const copied = read(t, to)
    expect(copied).toContain("from '@rocketflare/kit-alpha/alpha'")
    expect(copied).not.toContain("'./alpha'")
    expect(read(t, 'apps/web/src/feature.ts')).toContain("from './own/kit-alpha/uses'")
    expect(manifest(t).ownership['kit-alpha/src/uses.ts']).toEqual({
      mode: 'copy-out',
      since: '1.0.0',
      to,
    })
    expect(result.verify.exitCode).toBe(EXIT.clean)
    expect(again.status).toBe('unchanged')
    const released = own(t, { piece: 'kit-alpha/src/uses.ts', mode: 'release' })
    expect(manifest(t).ownership).toEqual({})
    expect(existsSync(path.join(t.root, to))).toBe(true)
    expect(renderPlan(released.plan, {})).toContain(`${to} stays`)
  })

  it('takes --to, and refuses a destination that exists or leaves the app', () => {
    const t = copy()
    const to = 'apps/web/src/lib/uses.ts'
    own(t, { piece: 'kit-alpha/src/uses.ts', mode: 'copy-out', to })
    expect(read(t, 'apps/web/src/feature.ts')).toContain("from './lib/uses'")
    const t2 = copy()
    expect(
      planOwn(t2.root, {
        piece: 'kit-alpha/src/uses.ts',
        mode: 'copy-out',
        to: 'apps/web/src/feature.ts',
      }).refusal?.reason
    ).toContain('already exists')
    expect(
      planOwn(t2.root, {
        piece: 'kit-alpha/src/uses.ts',
        mode: 'copy-out',
        to: 'packages/kit-alpha/x.ts',
      }).refusal?.reason
    ).toContain('not inside a sealed package')
    // A destination through a symlink would write wherever the link points.
    symlinkSync(os.tmpdir(), path.join(t2.root, 'apps/web/src/elsewhere'))
    expect(
      planOwn(t2.root, {
        piece: 'kit-alpha/src/uses.ts',
        mode: 'copy-out',
        to: 'apps/web/src/elsewhere/uses.ts',
      }).refusal?.reason
    ).toContain('passes through the symlink apps/web/src/elsewhere')
  })

  it('names the app files that import the module through a barrel: they keep the package’s', () => {
    const t = copy({
      files: {
        'packages/kit-alpha/package.json': FILES['packages/kit-alpha/package.json'].replace(
          '"./alpha":"./src/alpha.ts",',
          '"./alpha":"./src/alpha.ts","./all":"./src/all.ts",'
        ),
        'packages/kit-alpha/src/all.ts': "export * from './uses'\n",
        'apps/web/src/via-barrel.ts':
          "import { uses } from '@rocketflare/kit-alpha/all'\nexport const v = uses\n",
      },
    })
    const plan = planOwn(t.root, { piece: 'kit-alpha/src/uses.ts', mode: 'copy-out' })
    expect(plan.status).toBe('plan')
    expect(plan.notes.join('\n')).toContain(
      "1 app file(s) import it through @rocketflare/kit-alpha/all, which re-exports the package's own src/uses.ts"
    )
    expect(plan.notes.join('\n')).toContain('apps/web/src/via-barrel.ts')
  })

  it('refuses a module whose identity matters, a private or kit-internal one, or one leaning on them, naming patch', () => {
    const t = copy()
    const refusal = (file: string) =>
      planOwn(t.root, { piece: `kit-alpha/${file}`, mode: 'copy-out' }).refusal
    expect(refusal('src/errors.ts')?.reason).toContain('it defines a class')
    expect(refusal('src/registry.ts')?.reason).toContain('it holds a registry')
    expect(refusal('src/priv.ts')?.reason).toContain('private to the package')
    expect(refusal('src/internal/gamma.ts')?.reason).toContain('kit-internal')
    expect(refusal('src/leans.ts')?.reason).toContain(
      'which is kit-internal: an app cannot import it'
    )
    expect(refusal('README.md')?.reason).toContain('is not one')
    for (const file of ['src/errors.ts', 'src/registry.ts', 'src/leans.ts'])
      expect(refusal(file)?.instead[0]).toContain('pnpm kit:own kit-alpha patch --reason')
  })

  it('refuses when an importer lives in another workspace than the copy', () => {
    const t = copy({
      files: {
        'apps/cli/src/x.ts':
          "import { uses } from '@rocketflare/kit-alpha/uses'\nexport { uses }\n",
      },
    })
    expect(
      planOwn(t.root, { piece: 'kit-alpha/src/uses.ts', mode: 'copy-out' }).refusal?.reason
    ).toContain('from outside apps/web')
  })
})

describe('localEdits', () => {
  it('converts on the first run: a package edit becomes an opened patch, a scaffold one goes with its reason shown', () => {
    const t = copy()
    const m = manifest(t)
    m.$localEdits = 'old'
    m.localEdits = [
      {
        path: 'apps/web/src/app.ts',
        kind: 'change',
        reason: 'Lists the billing domain',
        seamConsidered: 'x',
        date: '2026-01-01',
      },
      {
        path: ALPHA,
        kind: 'fix',
        reason: 'Fixes the alpha value',
        seamConsidered: 'none exists',
        date: '2026-01-01',
      },
    ]
    t.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
    const plan = planOwn(t.root, {})
    const text = renderPlan(plan, {})
    expect(text).toContain(`${ALPHA} → kit-alpha: a patch record, opened, nothing saved yet`)
    expect(text).toContain(
      "apps/web/src/app.ts: the app's own file (scaffold), no record needed. Its reason was: Lists the billing domain"
    )
    applyPlan(t.root, plan)
    const after = manifest(t)
    expect(after.localEdits).toBeUndefined()
    expect(after.$localEdits).toBeUndefined()
    expect(after.ownership).toEqual({
      'kit-alpha': {
        mode: 'patch',
        kind: 'fix',
        reason: `${ALPHA}: Fixes the alpha value`,
        since: '1.0.0',
      },
    })
    // A patch record with no patch file: green while the package is the release's.
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.notes.join('\n')).toContain('open for a patch with nothing saved yet')
    expect(planOwn(t.root, {}).status).toBe('unchanged')
  })
})

describe('the command', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 4000 })

  it('plans, applies with --apply, prints JSON, and exits 0, 1 and 2', () => {
    const t = copy()
    const plan = run('kit-alpha', 'eject', '--reason', REASON, '--root', t.root)
    expect(plan.status).toBe(0)
    expect(plan.stdout).toContain('Nothing written')
    const json = run(
      'kit-alpha',
      'eject',
      '--reason',
      REASON,
      '--root',
      t.root,
      '--apply',
      '--json'
    )
    expect(json.status).toBe(0)
    expect(JSON.parse(json.stdout)).toMatchObject({ format: 1, status: 'applied', mode: 'eject' })
    expect(run('kit-alpha', 'eject', '--root', t.root, '--json').stdout).toContain(
      '"status": "unchanged"'
    )
    expect(run('kit-nope', 'patch', '--reason', REASON, '--root', t.root).status).toBe(1)
    expect(run('eject').status).toBe(2)
    expect(run('kit-alpha').status).toBe(2)
    expect(run('kit-alpha', 'copy-out', '--save').status).toBe(2)
    expect(run('--help').status).toBe(0)
    expect(hashPath(path.join(t.root, RELEASE_MANIFEST))).not.toBeNull()
  })
})
