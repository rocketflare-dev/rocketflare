// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * Where an upgrade reads its releases, and a release cut again under the same version. `--repo`
 * takes the releases from another repository (a local release) for one run, with a mirror of its
 * own, and never writes it into `.rocketflare.json`. "Already on X" is a claim about a commit: a
 * tag that moved is refused as moved (git's own refusal shown), the same version at another
 * commit is refused unless asked for by name, and then taken with the base in a folder of its own.
 * Local git only.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clobberedTags } from '../../src/repository/git-lib.mjs'
import { identityFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { runUpgrade } from '../../src/upgrade/upgrade-run.mjs'
import { type Copy, gitIn, type Kit, kitRepo, renamedCopy } from './fixtures/upgrade-kit'
import { upgrade } from './fixtures/upgrade-run'

let made: { cleanup(): void }[] = []
afterEach(() => {
  for (const m of made) m.cleanup()
  made = []
})

function scene(): { kit: Kit; copy: Copy } {
  const kit = kitRepo()
  const copy = renamedCopy(kit)
  made.push(copy, kit)
  return { kit, copy }
}

/** Cut `version` again at a new commit, the first one kept on a branch (`first-<version>`). */
function recut(kit: Kit, version: string, files: Record<string, string>): string {
  gitIn(kit.dir, 'branch', `first-${version}`, version)
  for (const [rel, text] of Object.entries(files)) kit.write(rel, text)
  gitIn(kit.dir, 'tag', '-d', version)
  return kit.release(version)
}

describe('--repo: the source for this run only', () => {
  it('reads the releases from the path given, in a mirror of its own, and never records it', () => {
    const { kit, copy } = scene()
    copy.setManifest(m => {
      m.kit.repo = 'https://example.invalid/kit.git'
    })
    copy.commit('the published repository, unreachable here')
    kit.release('1.0.1', { 'README.md': '# Rocketflare\n\none\n' })
    const plan = upgrade(copy, ['--to', '1.0.1', '--repo', kit.dir])
    expect(plan.exitCode, plan.out).toBe(0)
    expect(plan.out).toContain(`Reading the kit's releases from ${kit.dir} (--repo, this run only`)
    expect(plan.plan.source).toEqual({ repo: kit.dir, override: true })
    const md = readFileSync(plan.report?.md ?? '', 'utf8')
    expect(md).toContain(`Read from \`${kit.dir}\`, given with \`--repo\` for this run only`)
    const mirrors = readdirSync(path.join(copy.root, '.upgrade')).filter(d => d.endsWith('.git'))
    expect(mirrors).toEqual([expect.stringMatching(/^kit-repo-[0-9a-f]{12}\.git$/)])
    const applied = upgrade(copy, ['--to', '1.0.1', '--repo', kit.dir, '--apply', '--no-fetch'])
    expect(applied.exitCode, applied.out).toBe(0)
    expect(copy.manifest().kit).toMatchObject({
      repo: 'https://example.invalid/kit.git',
      version: '1.0.1',
    })
  })

  it('without --repo, an unreachable kit.repo is refused as before', () => {
    const { copy } = scene()
    copy.setManifest(m => {
      m.kit.repo = path.join(copy.root, 'no-such-kit')
    })
    copy.commit('a repository that is not there')
    const r = upgrade(copy, ['--to', '1.0.1'])
    expect(r.exitCode).toBe(1)
    expect(r.out).toContain("cannot read the kit's repository")
  })
})

describe('the same version cut again', () => {
  it('a mirror holding the old tag: refused as a moved tag, with git’s words, not "nothing to do"', () => {
    const { kit, copy } = scene()
    expect(upgrade(copy, ['--to', '1.0.0']).out).toContain('Already on 1.0.0')
    recut(kit, '1.0.0', { 'apps/web/src/widget/index.ts': "export const widget = 'cut again'\n" })
    const r = upgrade(copy, ['--to', '1.0.0'])
    expect(r.exitCode, r.out).toBe(1)
    expect(r.out).not.toContain('Nothing to do')
    expect(r.out).toContain('git said:')
    expect(r.out).toContain('would clobber existing tag')
    expect(r.out).toMatch(/release 1\.0\.0's tag moved: this app's mirror of .+ holds it at \w{12}/)
    expect(r.out).toContain('delete .upgrade/kit.git and run the upgrade again, with --to 1.0.0')
  })

  it('a fresh mirror: refused without --to; with it, planned and applied from a base folder of its own', () => {
    const { kit, copy } = scene()
    const first = copy.manifest().kit.commit as string
    const now = recut(kit, '1.0.0', {
      'apps/web/src/widget/index.ts': "export const widget = 'cut again'\n",
      'docs/upgrades/1.0.0.md': `---\nversion: 1.0.0\nprevious: 0.52.4\ndate: 2026-12-05\nbreaking: false\nmigrations: []\nareas: []\ntouches_surfaces: []\nrequires_surfaces: []\nmanual: true\n---\n\n## What changed\n\nx\n\n## How to apply\n\n1. Run \`pnpm db:migrate\`.\n\n## Conflicts to expect\n\nNone.\n\n## Verify\n\n1. ok\n`,
    })
    const unasked = upgrade(copy, [])
    expect(unasked.exitCode, unasked.out).toBe(1)
    expect(unasked.out).toContain(
      `release 1.0.0's tag names commit ${now.slice(0, 12)}, and this app records ${first.slice(0, 12)}: 1.0.0 was cut again after this app took it`
    )
    expect(unasked.out).toContain('pnpm kit:upgrade --to 1.0.0')
    const r = upgrade(copy, ['--to', '1.0.0', '--no-fetch'])
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toContain(
      `Upgrade 1.0.0 (commit ${first.slice(0, 12)}) → 1.0.0 cut again (commit ${now.slice(0, 12)})`
    )
    expect(existsSync(path.join(copy.root, `.upgrade/1.0.0-${first.slice(0, 12)}/tree`))).toBe(true)
    expect(r.plan.scaffold.replaced.map((f: { path: string }) => f.path)).toEqual([
      'apps/web/src/widget/index.ts',
    ])
    // The release's own note is crossed: the version did not change, the release did.
    expect(r.plan.notes.map((n: { version: string }) => n.version)).toEqual(['1.0.0'])
    const applied = upgrade(copy, ['--to', '1.0.0', '--no-fetch', '--apply'])
    expect(applied.exitCode, applied.out).toBe(0)
    expect(copy.manifest().kit).toMatchObject({ version: '1.0.0', commit: now })
    expect(copy.read('apps/web/src/widget/index.ts')).toContain('cut again')
    copy.commit('take 1.0.0 cut again')
    expect(upgrade(copy, ['--to', '1.0.0', '--no-fetch']).out).toContain('Already on 1.0.0')
  })

  it("run as the release's own upgrader (KIT_UPGRADE_ROOT): the same plan, for an app whose own predates it", () => {
    const { kit, copy } = scene()
    const now = recut(kit, '1.0.0', {
      'apps/web/src/widget/index.ts': "export const widget = 'cut again'\n",
    })
    const lines: string[] = []
    const r = runUpgrade({
      root: copy.root,
      argv: ['--to', '1.0.0', '--repo', kit.dir],
      self: { version: '1.0.0', toolsDir: '' },
      handedOver: true,
      format: identityFormatter,
      log: l => lines.push(l),
      warn: l => lines.push(l),
    })
    expect(r.exitCode, lines.join('\n')).toBe(0)
    expect(r.plan?.commit).toBe(now)
    expect(r.plan?.scaffold.replaced.map(f => f.path)).toEqual(['apps/web/src/widget/index.ts'])
  })

  it('a repository that no longer holds the commit the app took: refused, naming it', () => {
    const { kit, copy } = scene()
    // Cut again in place of the first: the commit the app took is on no branch and no tag.
    kit.write('README.md', '# Rocketflare\n\ncut again\n')
    gitIn(kit.dir, 'tag', '-d', '1.0.0')
    gitIn(kit.dir, 'add', '-A')
    gitIn(kit.dir, 'commit', '-q', '--amend', '-m', 'release 1.0.0, cut again')
    gitIn(kit.dir, 'tag', '1.0.0')
    gitIn(kit.dir, 'reflog', 'expire', '--expire=now', '--all')
    gitIn(kit.dir, 'gc', '-q', '--prune=now')
    rmSync(path.join(copy.root, '.upgrade'), { recursive: true, force: true })
    const r = upgrade(copy, ['--to', '1.0.0'])
    expect(r.exitCode, r.out).toBe(1)
    expect(r.out).toContain('does not hold the commit this app records')
  })
})

describe('--base: an app that holds an unreleased kit', () => {
  const ALPHA = 'packages/kit-alpha/src/alpha.ts'
  /** The app says 1.0.0 and holds the kit at a commit after it; then 1.0.1 changes the same line. */
  function ahead() {
    const { kit, copy } = scene()
    const line = (n: string) => kit.read(ALPHA).replace(/^.*\n/, `export const line1 = '${n}'\n`)
    const [between, released] = [line('unreleased'), line('released')]
    const commit = kit.release('1.0.9', { [ALPHA]: between })
    gitIn(kit.dir, 'tag', '-d', '1.0.9')
    copy.write(ALPHA, between)
    copy.commit('take the unreleased kit')
    kit.release('1.0.1', { [ALPHA]: released })
    return { kit, copy, commit, released }
  }

  it('merges from the commit named, where the release recorded conflicts', () => {
    const { copy, commit, released } = ahead()
    const stamped = upgrade(copy, ['--to', '1.0.1'])
    expect(stamped.plan.packages.conflicts.map((c: { path: string }) => c.path)).toEqual([ALPHA])
    const named = upgrade(copy, ['--to', '1.0.1', '--base', commit, '--apply'])
    expect(named.exitCode, named.out).toBe(0)
    expect(named.plan.packages.conflicts).toEqual([])
    expect(named.out).toContain(`Merging from commit ${commit} (--base), not from the 1.0.0`)
    expect(copy.read(ALPHA)).toBe(released)
    expect(copy.manifest().kit).toMatchObject({ version: '1.0.1' })
  })

  it('refuses a commit the repository does not hold, a name that is none, and no --to', () => {
    const { copy, commit } = ahead()
    const said = (...argv: string[]) => {
      const r = upgrade(copy, argv)
      return [r.exitCode, r.out] as const
    }
    const unknown = said('--to', '1.0.1', '--base', 'a'.repeat(40))
    expect(unknown).toEqual([1, expect.stringContaining('does not hold the commit --base names')])
    const branch = said('--to', '1.0.1', '--base', 'main')
    expect(branch).toEqual([2, expect.stringContaining('--base takes a commit of the kit')])
    expect(said('--base', commit)).toEqual([2, expect.stringContaining('--base needs --to')])
  })
})

describe('--base naming a commit the app does not hold', () => {
  const ALPHA = 'packages/kit-alpha/src/alpha.ts'
  const LATER = 'packages/kit-alpha/src/later.ts'
  /**
   * The app holds the kit at `held`. The kit then changes ALPHA and adds LATER at `later`, and
   * 1.0.1 ships both as they were there: with `--base later`, neither is a change since the base.
   */
  function scenes() {
    const { kit, copy } = scene()
    const first = (n: string) => kit.read(ALPHA).replace(/^.*\n/, `export const line1 = '${n}'\n`)
    const untagged = (files: Record<string, string>) => {
      const commit = kit.release('1.0.9', files)
      gitIn(kit.dir, 'tag', '-d', '1.0.9')
      return commit
    }
    const [mine, theirs] = [first('held'), first('later')]
    const held = untagged({ [ALPHA]: mine })
    copy.write(ALPHA, mine)
    copy.commit('take the unreleased kit')
    const later = untagged({ [ALPHA]: theirs, [LATER]: 'export const later = 1\n' })
    kit.release('1.0.1', { 'README.md': '# Rocketflare\n\none\n' })
    return { kit, copy, held, later, mine, theirs }
  }
  const to = (base: string, ...more: string[]) => ['--to', '1.0.1', '--base', base, ...more]

  it('is refused, naming the files, the commit each is from and the commit to name instead', () => {
    const { copy, held, later, mine, theirs } = scenes()
    for (const argv of [to(later), to(later, '--apply')]) {
      const r = upgrade(copy, argv)
      expect(r.exitCode, r.out).toBe(1)
      expect(r.out).toContain(`this app does not hold the kit at commit ${later}`)
      expect(r.out).toContain(`${ALPHA}: as commit ${held.slice(0, 12)} wrote it`)
      expect(r.out).toContain(`${held.slice(0, 12)} is the closest to its files`)
      expect(r.out).toContain('Nothing was written.')
    }
    expect(copy.read(ALPHA)).toBe(mine)
    const right = upgrade(copy, to(held, '--apply'))
    expect(right.exitCode, right.out).toBe(0)
    expect(right.out).not.toContain("Taken as the app's own edits")
    expect(copy.read(ALPHA)).toBe(theirs)
    expect(copy.exists(LATER)).toBe(true)
  })

  it('--own takes the file as the app’s, and the rest is listed before a plan and before a write', () => {
    const { copy, later, mine } = scenes()
    for (const argv of [to(later, '--own', ALPHA), to(later, `--own=${ALPHA}`, '--apply')]) {
      const r = upgrade(copy, argv)
      expect(r.exitCode, r.out).toBe(0)
      expect(r.out).toContain("Taken as the app's own edits (2)")
      expect(r.out).toContain(`  - ${ALPHA}\n`)
      expect(r.out).toContain(`  - ${LATER} (not in the app)`)
      expect(readFileSync(r.report?.md ?? '', 'utf8')).toContain(`${LATER}: not in the app`)
    }
    expect(copy.read(ALPHA)).toBe(mine)
  })

  it('an app with its own edit of a package file upgrades, the edit listed and kept', () => {
    const { copy, held, theirs } = scenes()
    copy.write(ALPHA, `${copy.read(ALPHA)}export const ours = 1\n`)
    copy.commit('an edit of ours')
    const r = upgrade(copy, to(held, '--apply'))
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toContain(`  - ${ALPHA}`)
    expect(r.out.indexOf("Taken as the app's own edits")).toBeGreaterThan(-1)
    expect(copy.read(ALPHA)).toBe(`${theirs}export const ours = 1\n`)
  })

  it('a file the app already took from the release is not asked about', () => {
    const { copy, held, theirs } = scenes()
    copy.write(ALPHA, theirs)
    copy.commit('take the release’s file early')
    const r = upgrade(copy, to(held))
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).not.toContain("Taken as the app's own edits")
  })

  it('says when the commit is not in the release’s history, and goes by the files', () => {
    const { kit, copy, held, theirs } = scenes()
    expect(upgrade(copy, to(held)).out).not.toContain('is not in the history of release')
    // The release as one commit of its own, on no branch the commit is on.
    gitIn(kit.dir, 'branch', 'work')
    gitIn(kit.dir, 'tag', '-d', '1.0.1')
    gitIn(kit.dir, 'checkout', '-q', '--orphan', 'squashed')
    const squashed = kit.release('1.0.1')
    rmSync(path.join(copy.root, '.upgrade'), { recursive: true, force: true })
    // Named by mistake, the squashed commit shares no history with the one the app holds.
    expect(upgrade(copy, to(squashed)).out).toContain(`as commit ${held.slice(0, 12)} wrote it`)
    const r = upgrade(copy, to(held, '--apply'))
    expect(r.exitCode, r.out).toBe(0)
    expect(r.out).toContain(`commit ${held} is not in the history of release 1.0.1`)
    expect(copy.read(ALPHA)).toBe(theirs)
  })

  it('--own without --base is a usage error', () => {
    const { copy } = scene()
    const r = upgrade(copy, ['--own', ALPHA])
    expect([r.exitCode, r.out]).toEqual([2, expect.stringContaining('--own needs --base')])
  })
})

describe("git's refusal of a moved tag", () => {
  it('names the tags a fetch would have clobbered', () => {
    expect(
      clobberedTags([
        'From /tmp/kit',
        ' ! [rejected]        1.0.0      -> 1.0.0  (would clobber existing tag)',
        ' * [new tag]         1.0.1      -> 1.0.1',
      ])
    ).toEqual(['1.0.0'])
  })
})
