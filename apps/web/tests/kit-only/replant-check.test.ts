// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * `replant check` (and `plant`, which runs the same checks first): every precondition refuses with
 * its way out, before any write. On git fixtures (`fixtures/replant-kit.ts`), through the command
 * as a person runs it; the copy's HEAD, index, refs and working tree are compared byte for byte.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { defaultRelease, WORKBENCH_VERSION } from '../../../../scripts/replant/common.mjs'
import { lockedWorktree, TREE_LOCK_MODULE } from '../../../../scripts/replant/tree-lock.mjs'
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

  it('passes a copy whose finished hops left plans an older upgrader never marked continued', () => {
    const { copy } = world.freshCopy()
    for (const hop of ['0.44.1', '0.45.0']) {
      mkdirSync(path.join(copy.root, '.upgrade/work', hop), { recursive: true })
      writeFileSync(
        path.join(copy.root, '.upgrade/work', hop, 'plan.json'),
        JSON.stringify({ applied: { conflicted: [] } })
      )
    }
    const r = replant(['check', copy.root, '--kit', world.kit.dir])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('✔ upgrade: no 0.x upgrade in flight')
  })

  const plan = (c: Copy, release: string) => {
    mkdirSync(path.join(c.root, '.upgrade/work', release), { recursive: true })
    writeFileSync(
      path.join(c.root, '.upgrade/work', release, 'plan.json'),
      JSON.stringify({ applied: { conflicted: [] } })
    )
  }

  it('passes a plan for the release main is on: the hop main landed, never marked continued', () => {
    const { copy } = world.freshCopy()
    plan(copy, '0.51.0')
    const r = replant(['check', copy.root, '--kit', world.kit.dir])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('✔ upgrade: no 0.x upgrade in flight')
  })

  it('passes an upgrade left on another branch with a note: the replant reads main and leaves it out', () => {
    const { copy } = world.freshCopy()
    git(copy.root, 'checkout', '-q', '-b', 'chore/kit-upgrade')
    plan(copy, '0.51.4')
    const before = snapshot(copy.root)
    const r = replant(['check', copy.root, '--kit', world.kit.dir])
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('✔ upgrade: no 0.x upgrade in flight on main')
    expect(r.out).toMatch(
      /a 0\.x upgrade is not finished on chore\/kit-upgrade \(\.upgrade\/work\/0\.51\.4: applied, not continued\)[\s\S]*leaves it out[\s\S]*abandon it by deleting those `\.upgrade\/work\/<release>` folders/
    )
    expect(snapshot(copy.root)).toBe(before)
  })

  const cases: [string, (c: Copy, kit: string) => string[] | undefined, RegExp][] = [
    [
      'a folder inside the repository',
      c => ['check', path.join(c.root, 'apps')],
      /inside the repository/,
    ],
    [
      'a main behind its remote (the replant would start from a stale main)',
      edit(c => {
        c.write('apps/web/src/later.ts', 'export const later = 1\n')
        c.commit('merged on the remote')
        git(c.root, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        git(c.root, 'reset', '-q', '--hard', 'HEAD~1')
      }),
      /main is 1 commit behind origin\/main[\s\S]*(fetch origin main:main|pull --ff-only)/,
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
      /below 0\.51\.0[\s\S]*kit:upgrade --apply` aims a 0\.x app at the newest 0\.x release/,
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
      /0\.x upgrade is not finished[\s\S]*abandon it by deleting those `\.upgrade\/work\/<release>` folders/,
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

describe('started through a symlink', () => {
  // macOS's /tmp is a symlink to /private/tmp: a script compared its own URL with the path it was
  // started by, so through the symlink it ran nothing and exited 0.
  it('runs every replant script whose module is also an entry point', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'replant-link-'))
    try {
      const link = path.join(dir, 'replant')
      symlinkSync(path.resolve(import.meta.dirname, '../../../../scripts/replant'), link)
      for (const script of ['rewrite.mjs', 'inventory.mjs', 'parity.mjs']) {
        const r = spawnSync(process.execPath, [path.join(link, script), '--help'], {
          encoding: 'utf8',
        })
        expect(`${r.stdout}${r.stderr}`, script).toContain('usage:')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("the worktree's tree lock", () => {
  it('is taken by the commands that write the worktree, on the worktree they name', () => {
    expect(lockedWorktree('carry', ['/w', '--apply'])).toBe('/w')
    expect(lockedWorktree('carry', ['/w'])).toBeNull()
    expect(lockedWorktree('done', ['--note', 'x', '/w', 'item-1'])).toBe('/w')
    expect(lockedWorktree('plugins', ['--plugin-source', '/clone', '/w', '--apply'])).toBe('/w')
    // next commits what the rules close; a batch's file is no worktree.
    expect(lockedWorktree('next', ['--kind', 'import', '/w', '--all'])).toBe('/w')
    expect(lockedWorktree('done', ['--batch', '/d.json', '/w'])).toBe('/w')
    expect(lockedWorktree('status', ['/w'])).toBeNull()
    // plant's worktree does not exist yet: the rename it runs there takes the lock itself.
    expect(lockedWorktree('plant', ['/app', '--apply'])).toBeNull()
  })

  it.skipIf(!existsSync(TREE_LOCK_MODULE))(
    "refuses beside another writer, and goes on under its own parent's lock [skipped: this checkout's kit-tools has no tree-lock module]",
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'replant-lock-'))
      // A live process holding the lock: another command writing this checkout.
      const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'])
      try {
        git(dir, 'init', '-q')
        mkdirSync(path.join(dir, '.upgrade'))
        writeFileSync(
          path.join(dir, '.upgrade/tree.lock'),
          `${JSON.stringify({ pid: other.pid, command: 'pnpm plugin add orders --apply' })}\n`
        )
        const refused = replant(['carry', dir, '--apply'])
        expect(refused.code).toBe(1)
        expect(refused.out).toContain('another command is writing this checkout')
        // Run by that holder (its pid in the environment): the replant goes on under its lock.
        const child = replant(['carry', dir, '--apply'], { RF_TREE_LOCK_PID: String(other.pid) })
        expect(child.out).not.toContain('another command is writing this checkout')
      } finally {
        other.kill()
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )
})

describe('the release a replant goes to by default', () => {
  const repoWithTags = (tags: string[]) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'replant-tags-'))
    git(dir, 'init', '-q')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'x')
    for (const t of tags) git(dir, 'tag', t)
    return dir
  }

  it("is the kit's newest 1.x release up to the workbench's own, never one newer than its tooling", () => {
    const own = WORKBENCH_VERSION ?? ''
    expect(own).toMatch(/^\d+\.\d+\.\d+$/)
    const dir = repoWithTags(['0.51.4', '1.0.0', '1.0.1', own, '99.0.0', 'v2', 'nightly'])
    try {
      expect(defaultRelease(dir)).toBe(own)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is 1.0.0 in a kit that has nothing later', () => {
    const dir = repoWithTags(['0.51.4', '1.0.0'])
    try {
      expect(defaultRelease(dir)).toBe('1.0.0')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
