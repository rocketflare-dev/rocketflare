// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * `replant plant`: the fresh tree and the branch. A plan writes nothing anywhere; applied, one
 * commit on a new branch in a new worktree whose tree is the 1.0 release in the copy's names
 * (the REAL rename, run from the release), clean by `kit:verify`'s library function, with the
 * copy's checkout and refs byte for byte as they were; `--install` adds the install's commit and
 * the examples' (a fake `pnpm`). A moved tag and a hostile release are refused before any write.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { verifyTree } from '../../../../packages/kit-tools/src/upgrade/verify-lib.mjs'
import { statePathOf } from '../../../../scripts/replant/state.mjs'
import {
  DAY,
  doctorRelease,
  fakePnpm,
  git,
  replant,
  replantWorld,
  snapshot,
} from './fixtures/replant-kit'

let world: ReturnType<typeof replantWorld>
let pnpmBin = ''
beforeAll(() => {
  // A package this checkout's `pnpm test --kit` may name and the release has not: the commands run
  // in the replant worktree must not inherit it.
  vi.stubEnv('TEST_KIT_PACKAGES', 'kit-not-in-old-releases')
  world = replantWorld()
  pnpmBin = fakePnpm()
})
afterAll(() => {
  vi.unstubAllEnvs()
  world?.cleanup()
  if (pnpmBin) rmSync(pnpmBin, { recursive: true, force: true })
})

describe('replant plant', () => {
  it('as a plan writes nothing anywhere', () => {
    const { copy, wt } = world.freshCopy()
    const before = snapshot(copy.root)
    const kitBefore = snapshot(world.kit.dir)
    const r = replant(['plant', copy.root, '--kit', world.kit.dir, '--worktree', wt])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('Nothing was written. `--apply` plants it.')
    expect(r.out).toContain(
      `"replanted": {"from":"0.51.0","at":"${DAY}","legacyRole":"acme_desk_app"}`
    )
    expect(existsSync(wt)).toBe(false)
    expect(git(copy.root, 'branch', '--list', 'replant/*')).toBe('')
    expect(git(copy.root, 'worktree', 'list').split('\n')).toHaveLength(1)
    expect(snapshot(copy.root)).toBe(before)
    expect(snapshot(world.kit.dir)).toBe(kitBefore)
  })

  it('applied, plants one commit: the release in the copy’s names, verified clean', () => {
    const { copy, wt } = world.freshCopy()
    const before = snapshot(copy.root)
    const base = git(copy.root, 'rev-parse', 'main')
    const r = world.planted(copy, wt)
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('pnpm install')
    expect(snapshot(copy.root)).toBe(before)
    expect(git(wt, 'rev-parse', 'HEAD~1')).toBe(base)
    expect(git(wt, 'symbolic-ref', '--short', 'HEAD')).toBe('replant/1.0.0')
    const release = git(world.kit.dir, 'rev-parse', '1.0.0^{commit}')
    expect(git(wt, 'log', '-1', '--format=%(trailers:only,unfold)')).toBe(
      [
        'Replant-Release: 1.0.0',
        `Replant-Release-Commit: ${release}`,
        'Replant-From: 0.51.0',
        `Replant-Base: ${base}`,
        'Replant-Main: main',
        'Replant-Phase: plant',
      ].join('\n')
    )
    // The copy's names in the scaffold, the release's bytes in the package, no kit-only file.
    expect(readFileSync(path.join(wt, 'apps/web/src/home.ts'), 'utf8')).toContain('Acme Desk')
    expect(readFileSync(path.join(wt, 'packages/kit-tools/bin/rename.mjs'), 'utf8')).toBe(
      world.kit.read('packages/kit-tools/bin/rename.mjs')
    )
    expect(existsSync(path.join(wt, 'scripts/release.mjs'))).toBe(false)
    const prov = JSON.parse(readFileSync(path.join(wt, '.rocketflare.json'), 'utf8'))
    expect(prov.app).toEqual({
      slug: 'acme-desk',
      display: 'Acme Desk',
      domain: 'acme-desk.example.com',
    })
    expect(prov.replanted).toEqual({ from: '0.51.0', at: DAY, legacyRole: 'acme_desk_app' })
    expect(prov.kit).toMatchObject({ version: '1.0.0', commit: release })
    expect(Object.keys(prov).indexOf('replanted')).toBe(Object.keys(prov).indexOf('app') + 1)
    expect(git(wt, 'status', '--porcelain')).toBe('')
    expect(verifyTree(wt).status).toBe('clean')
    const state = JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
    expect(state.format).toBe(1)
    expect(state.phases.map((p: { id: string; state: string }) => `${p.id}:${p.state}`)).toEqual([
      'plant:done',
      'install:todo',
      'examples:todo',
    ])
    expect(state.phases[2].remove).toEqual(['example-gadget'])
  })

  it('with --install, finishes: the install and the examples, each a commit; again, nothing', () => {
    const { copy, wt } = world.freshCopy()
    const before = snapshot(copy.root)
    const env = { PATH: `${pnpmBin}${path.delimiter}${process.env.PATH}` }
    const r = replant(
      ['plant', copy.root, '--kit', world.kit.dir, '--worktree', wt, '--apply', '--install'],
      env
    )
    expect(r.code, r.out).toBe(0)
    expect(
      git(wt, 'log', '-3', '--format=%(trailers:key=Replant-Phase,valueonly)').split(/\n+/)
    ).toEqual(['examples', 'install', 'plant'])
    expect(existsSync(path.join(wt, 'apps/web/src/gadget'))).toBe(false)
    expect(existsSync(path.join(wt, 'apps/web/src/widget/index.ts'))).toBe(true)
    expect(readFileSync(path.join(wt, 'docs/plugin-api.md'), 'utf8')).toContain('acme-desk')
    expect(verifyTree(wt).status).toBe('clean')
    expect(snapshot(copy.root)).toBe(before)
    const head = git(wt, 'rev-parse', 'HEAD')
    const again = replant(
      ['plant', copy.root, '--kit', world.kit.dir, '--worktree', wt, '--apply', '--install'],
      env
    )
    expect(again.out).toContain('already done')
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('refuses a release whose tag moved after the plant', () => {
    const { copy, wt } = world.freshCopy()
    expect(world.planted(copy, wt).code).toBe(0)
    const at = git(world.kit.dir, 'rev-parse', '1.0.0^{commit}')
    try {
      doctorRelease(world.kit, '1.0.0', { 'README.md': '# moved\n' })
      const r = world.planted(copy, wt)
      expect(r.code, r.out).toBe(1)
      expect(r.out).toMatch(/the tag moved/)
    } finally {
      git(world.kit.dir, 'tag', '-f', '1.0.0', at)
    }
  })

  const attacks: [string, Record<string, string | { link: string } | null>, RegExp][] = [
    ['an escaping path', { '../escape.txt': 'out\n' }, /'\.\.' path segment/],
    ['a case twin', { 'readme.md': 'twin\n', 'README.md': 'one\n' }, /differ only by case/],
    [
      'a link out of the tree',
      { 'docs/evil': { link: '../../../outside' } },
      /link out of the tree/,
    ],
    ['a link to an absolute path', { 'docs/abs': { link: '/etc/passwd' } }, /absolute path/],
  ]
  for (const [name, entries, expected] of attacks) {
    it(`refuses a release with ${name}, before any write`, () => {
      const at = git(world.kit.dir, 'rev-parse', '1.0.0^{commit}')
      try {
        doctorRelease(world.kit, '1.0.0', entries)
        const { copy, wt } = world.freshCopy()
        const before = snapshot(copy.root)
        const r = world.planted(copy, wt)
        expect(r.code, r.out).toBe(1)
        expect(r.out).toMatch(expected)
        expect(r.out).toContain('Nothing was written.')
        expect(existsSync(wt)).toBe(false)
        expect(git(copy.root, 'branch', '--list', 'replant/*')).toBe('')
        expect(snapshot(copy.root)).toBe(before)
      } finally {
        git(world.kit.dir, 'tag', '-f', '1.0.0', at)
      }
    })
  }
})

describe('replant plant: an example 1.x ships only for copying', () => {
  // The doodad example sits in 0.51's tree; 1.0 ships it in a package for `examples add`.
  const doodad = {
    id: 'example-doodad',
    kind: 'example',
    anchor: 'apps/web/src/doodad/index.ts',
    paths: ['apps/web/src/doodad/**'],
  }
  let copying: ReturnType<typeof replantWorld>
  beforeAll(() => {
    copying = replantWorld({
      old: { 'apps/web/src/doodad/index.ts': "export const doodad = 'd'\n" },
      next: {
        'apps/web/src/doodad/index.ts': null,
        'packages/kit-examples/package.json':
          '{ "name": "@rocketflare/kit-examples", "version": "1.0.0" }\n',
        'packages/kit-examples/src/example-doodad/web/index.ts': "export const doodad = 'd1'\n",
      },
      surfaces: {
        old: [doodad],
        next: [{ ...doodad, copyFrom: 'packages/kit-examples/src/example-doodad' }],
      },
    })
  })
  afterAll(() => copying?.cleanup())

  const plant = (copy: { root: string }, wt: string) =>
    replant(
      ['plant', copy.root, '--kit', copying.kit.dir, '--worktree', wt, '--apply', '--install'],
      { PATH: `${pnpmBin}${path.delimiter}${process.env.PATH}` }
    )

  it('a copy that kept it keeps it: the examples phase adds it as the app’s own', () => {
    const { copy, wt } = copying.freshCopy()
    const r = plant(copy, wt)
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('added example-doodad')
    expect(git(wt, 'log', '-1', '--format=%s')).toBe(
      'Replant: remove the examples this app did not have (example-gadget); add the examples this app kept (example-doodad)'
    )
    expect(readFileSync(path.join(wt, 'apps/web/src/doodad/index.ts'), 'utf8')).toContain('d1')
    expect(existsSync(path.join(wt, 'apps/web/src/gadget'))).toBe(false)
    const state = JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
    expect(state.phases[2]).toMatchObject({
      state: 'done',
      remove: ['example-gadget'],
      add: ['example-doodad'],
    })
  })

  it('a copy that removed it gets nothing', () => {
    const { copy, wt } = copying.freshCopy()
    copy.write('apps/web/src/doodad/index.ts', null)
    copy.commit('remove the doodad example')
    const r = plant(copy, wt)
    expect(r.code, r.out).toBe(0)
    expect(existsSync(path.join(wt, 'apps/web/src/doodad'))).toBe(false)
    const state = JSON.parse(readFileSync(statePathOf(wt, '1.0.0'), 'utf8'))
    expect(state.phases[2]).toMatchObject({ remove: ['example-gadget'], add: [] })
  })
})
