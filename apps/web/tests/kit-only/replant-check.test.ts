/**
 * `replant check` (and `plant`, which runs the same checks first): every precondition refuses with
 * its way out, before any write. On git fixtures (`fixtures/replant-kit.ts`), through the command
 * as a person runs it; the copy's HEAD, index, refs and working tree are compared byte for byte.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Copy, DAY, git, replant, replantWorld, snapshot } from './fixtures/replant-kit'

let world: ReturnType<typeof replantWorld>
beforeAll(() => {
  world = replantWorld()
})
afterAll(() => world?.cleanup())

const edit = (fn: (c: Copy) => void) => (c: Copy) => {
  fn(c)
  return undefined
}
const manifest = (fn: (m: any) => void, message: string) =>
  edit(c => {
    c.setManifest(fn)
    c.commit(message)
  })

describe('replant check', () => {
  it('passes a 0.51 copy, names the examples it lacks, and writes nothing', () => {
    const { copy } = world.freshCopy()
    const before = snapshot(copy.root)
    const r = replant(['check', copy.root, '--kit', world.kit.dir])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('✔ release: 1.0.0')
    expect(r.out).toContain('removed after the install: example-gadget')
    expect(snapshot(copy.root)).toBe(before)
  })

  const cases: [string, (c: Copy, kit: string) => string[] | undefined, RegExp][] = [
    [
      'a folder inside the repository',
      c => ['check', path.join(c.root, 'apps')],
      /inside the repository/,
    ],
    [
      'no provenance file',
      edit(c => {
        c.write('.rocketflare.json', null)
        c.commit('gone')
      }),
      /no provenance file/,
    ],
    [
      'the kit itself',
      manifest(m => {
        m.app = null
      }, 'kit'),
      /the kit itself/,
    ],
    [
      'an app already replanted',
      manifest(m => {
        m.replanted = { from: '0.51.0', at: DAY, legacyRole: 'x_app' }
      }, 'r'),
      /already replanted/,
    ],
    [
      'an app on 1.0',
      manifest(m => {
        m.kit.version = '1.0.0'
      }, 'one'),
      /is on 1\.0\.0/,
    ],
    [
      'a pin below 0.51.0',
      manifest(m => {
        m.kit.version = '0.40.0'
      }, 'old'),
      /below 0\.51\.0[\s\S]*kit:upgrade --to 0\.52\.3/,
    ],
    [
      'a name the rename does not take',
      manifest(m => {
        m.app.domain = 'not a domain'
      }, 'bad'),
      /not ones the rename takes/,
    ],
    [
      'a dirty tree',
      edit(c => c.write('apps/web/src/home.ts', 'changed\n')),
      /uncommitted changes/,
    ],
    [
      'a 0.x upgrade in flight',
      edit(c => {
        mkdirSync(path.join(c.root, '.upgrade/work/0.51.4'), { recursive: true })
        writeFileSync(
          path.join(c.root, '.upgrade/work/0.51.4/plan.json'),
          JSON.stringify({ applied: { conflicted: [] } })
        )
      }),
      /0\.x upgrade is not finished/,
    ],
    [
      'a release the kit does not have',
      (c, kit) => ['check', c.root, '--kit', kit, '--to', '1.9.0'],
      /no release tag 1\.9\.0/,
    ],
    [
      'a branch of that name that is not a replant',
      edit(c => {
        c.write('x.txt', 'x\n')
        c.commit('x')
        git(c.root, 'branch', 'replant/1.0.0')
        git(c.root, 'reset', '-q', '--hard', 'HEAD~1')
      }),
      /exists and is not a replant/,
    ],
    [
      'a worktree inside the copy',
      (c, kit) => ['check', c.root, '--kit', kit, '--worktree', path.join(c.root, 'replant')],
      /inside the copy's checkout/,
    ],
    [
      'a worktree folder already in use',
      edit(c => {
        mkdirSync(`${c.root}-replant`, { recursive: true })
        writeFileSync(`${c.root}-replant/mine.txt`, 'x')
      }),
      /exists and is not empty/,
    ],
  ]
  for (const [name, arrange, expected] of cases) {
    it(`refuses ${name}, writing nothing`, () => {
      const { copy } = world.freshCopy()
      const args = arrange(copy, world.kit.dir) ?? ['check', copy.root]
      if (!args.includes('--kit')) args.push('--kit', world.kit.dir)
      const before = snapshot(copy.root)
      const r = replant(args)
      expect(r.code, r.out).toBe(1)
      expect(r.out).toMatch(expected)
      expect(r.out).toContain('Nothing was written.')
      expect(snapshot(copy.root)).toBe(before)
      // plant refuses on the same checks, and writes nothing either.
      const p = replant(['plant', ...args.slice(1), '--apply'])
      expect(p.code, p.out).toBe(1)
      expect(git(copy.root, 'worktree', 'list').split('\n')).toHaveLength(1)
      expect(snapshot(copy.root)).toBe(before)
    })
  }
})

describe('replant entry point', () => {
  it('dispatches every command, documents each, and guards a command not on this checkout', () => {
    for (const command of ['check', 'plant', 'status', 'refresh']) {
      const r = replant([command, '--help'])
      expect(r.code, command).toBe(0)
      expect(r.out, command).toContain(`replant.mjs ${command}`)
    }
    // inventory is built by its own slice: until it is here, a usage error naming the file.
    expect([0, 2]).toContain(replant(['inventory', '--help']).code)
    expect(replant(['nope']).code).toBe(2)
    expect(replant([]).code).toBe(2)
  })
})
