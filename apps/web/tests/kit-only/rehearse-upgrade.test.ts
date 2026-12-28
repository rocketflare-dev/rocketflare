// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/**
/**
 * The upgrade rehearsal runner (`scripts/rehearse-upgrade.mjs`, its parts in
 * `scripts/lib/rehearse-upgrade.mjs`). Pinned here: the figures it reads from an upgrade's report,
 * over a fixture app born at 1.5.0 whose edited scaffold the upgrade merges (one file) and leaves as
 * a suggestion (another), planned in-process to this tree with the pending fragments folded (the
 * cases `kit:divergent` cannot express: it gates this tree, never an upgrade to it); the porting
 * items before and after the step gates; the scratch release's steps; and that an app checkout is
 * left exactly as it was. The runner over real apps is the orchestrator's, never the gate's.
 *
 * The `kit-only` project: no database.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { reportJson } from '../../../../packages/kit-tools/src/upgrade/upgrade-report.mjs'
import {
  editApp,
  gatedStepProblems,
  nextVersion,
  planOver,
  releaseAt,
  renamedApp,
  targetTree,
} from '../../../../scripts/lib/note-gates.mjs'
import {
  addWorktree,
  appSpec,
  checkoutState,
  envPairs,
  gateFailures,
  givenRelease,
  outRefusal,
  refCommit,
  removeWorktree,
  reportMetrics,
  SKIP_REASON,
  scratchReleaseSteps,
  stripConditions,
  summaryMarkdown,
} from '../../../../scripts/lib/rehearse-upgrade.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const FROM = '1.5.0'
const tmp = mkdtempSync(path.join(tmpdir(), 'rf-rehearse-test-'))
afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(tmp, { recursive: true, force: true })
})

/** A scaffold file the kit changed since 1.5.0 far from where the app edits it: merged. */
const MERGED = 'apps/web/src/ui/pages/Login.tsx'
/** One the app edited on the line the kit changed: left alone, the kit's change a suggestion. */
const SUGGESTED = 'apps/web/scripts/seed.ts'

describe('an app born at 1.5.0, its scaffold edited, upgraded to this tree', () => {
  let metrics: ReturnType<typeof reportMetrics>
  let problems: string[]

  beforeAll(() => {
    // A package this checkout's `pnpm test --kit` may name and the old release has not: the
    // commands run in the release's trees must not inherit it.
    vi.stubEnv('TEST_KIT_PACKAGES', 'kit-not-in-old-releases')
    const version = nextVersion(FROM)
    const base = releaseAt(FROM, path.join(tmp, 'base'))
    const target = targetTree(path.join(tmp, 'target'), version, FROM)
    const app = renamedApp(base, path.join(tmp, 'app'))
    editApp(app, {
      [MERGED]: old => `// The desk's sign-in page.\n${old}`,
      [SUGGESTED]: old => {
        const line = '  devAccounts: devAccounts(BRAND.devAccountDomain),'
        if (!old.includes(line)) throw new Error(`${SUGGESTED}: the 1.5.0 line moved`)
        return old.replace(line, '  devAccounts: [...devAccounts(BRAND.devAccountDomain)],')
      },
    })
    const plan = planOver({ root: app, base, target, work: path.join(tmp, 'work') })
    metrics = reportMetrics(reportJson(plan))
    problems = gatedStepProblems(plan, version)
  }, 180_000)

  it('merges the scaffold edit clear of the kit’s change, and suggests the one on it', () => {
    expect(metrics.scaffoldMerged).toContain(MERGED)
    expect(metrics.scaffoldSuggestions).toContain(SUGGESTED)
    expect(metrics.scaffoldSuggestions).not.toContain(MERGED)
    expect(metrics.itemsByKind['scaffold-suggestion']).toBeGreaterThanOrEqual(1)
  })

  it('counts the porting items with the step conditions stripped, and as gated', () => {
    expect(metrics.porting.gated).toBeGreaterThan(0)
    expect(metrics.porting.ungated).toBeGreaterThan(metrics.porting.gated)
    expect(metrics.porting.steps['not-applicable']).toBeGreaterThan(0)
    expect(metrics.porting.warnings).toBe(0)
    expect(problems).toEqual([])
  })

  it('an untouched kit package conflicts nowhere', () => {
    expect(metrics.conflicts).toEqual([])
    expect(metrics.conflictKept).toEqual([])
  })
})

describe('the runner’s parts', () => {
  it('strips every step condition and nothing else', () => {
    const text =
      '- Do one. <!-- applies: edited apps/web/a.ts -->\n- Do two.\n- Know three. <!-- applies: info -->'
    expect(stripConditions(text)).toBe('- Do one.\n- Do two.\n- Know three.')
  })

  it('cuts the scratch release with every skip said, verified before the tag', () => {
    const steps = scratchReleaseSteps({ version: '9.9.0', date: '2026-12-31' })
    const release = steps.find(s => s.args[0] === 'scripts/release.mjs')
    expect(release?.args).toEqual(
      expect.arrayContaining([
        '--skip-plugin-check',
        '--skip-matrix',
        '--skip-plugins-gate',
        '--skip-divergent',
        SKIP_REASON,
      ])
    )
    const verify = steps.findIndex(s => s.args.includes('--verify-release'))
    const tag = steps.findIndex(s => s.args.includes('tag'))
    expect(verify).toBeGreaterThan(steps.indexOf(release as (typeof steps)[number]))
    expect(tag).toBeGreaterThan(verify)
    expect(steps.some(s => s.args.includes('push'))).toBe(false)
  })

  it('writes its summary neither in the kit nor in an app', () => {
    const app = path.join(tmp, 'some-app')
    expect(outRefusal(path.join(REPO_ROOT, 'out'), { kitRoot: REPO_ROOT, apps: [app] })).toMatch(
      /inside the kit/
    )
    expect(outRefusal(path.join(app, 'out'), { kitRoot: REPO_ROOT, apps: [app] })).toMatch(
      /inside the app/
    )
    expect(outRefusal(path.join(tmp, 'out'), { kitRoot: REPO_ROOT, apps: [app] })).toBeNull()
  })

  it('reads the gate’s failing steps', () => {
    expect(gateFailures('✔ verify\n✖ test: 2 failed\nok\n')).toEqual(['test: 2 failed'])
  })

  it('leaves the app checkout as it was: HEAD, branch, status and refs', () => {
    const app = path.join(tmp, 'tiny-app')
    mkdirSync(app)
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: app, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    writeFileSync(path.join(app, 'a.txt'), 'a\n')
    git('add', '-A')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a')
    writeFileSync(path.join(app, 'wip.txt'), 'uncommitted\n')
    const before = checkoutState(app)
    const wt = path.join(tmp, 'wt')
    addWorktree(app, wt)
    writeFileSync(path.join(wt, 'a.txt'), 'changed in the worktree\n')
    writeFileSync(path.join(wt, 'new.txt'), 'new\n')
    removeWorktree(app, wt)
    expect(existsSync(wt)).toBe(false)
    expect(checkoutState(app)).toEqual(before)
    expect(readFileSync(path.join(app, 'a.txt'), 'utf8')).toBe('a\n')
    expect(git('worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('rehearses another ref of the checkout without switching it', () => {
    const app = path.join(tmp, 'ref-app')
    mkdirSync(app)
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: app, encoding: 'utf8' }).trim()
    const commit = (text: string) => {
      writeFileSync(path.join(app, 'a.txt'), text)
      git('add', '-A')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', text.trim())
    }
    git('init', '-q', '-b', 'main')
    commit('main\n')
    git('checkout', '-q', '-b', 'replant/1.2.1')
    commit('branch\n')
    const before = checkoutState(app)
    const spec = appSpec(`${app}@main`)
    expect(spec).toEqual({ app, ref: 'main' })
    expect(refCommit(app, spec.ref)).toBe(git('rev-parse', 'main'))
    const wt = path.join(tmp, 'ref-wt')
    addWorktree(app, wt, spec.ref)
    expect(readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('main\n')
    removeWorktree(app, wt)
    expect(checkoutState(app)).toEqual(before)
    expect(before.branch).toBe('replant/1.2.1')
  })

  it('reads --env NAME=value pairs', () => {
    expect(envPairs(['TEST_DB_PORT=5433', 'X=a=b'])).toEqual({ TEST_DB_PORT: '5433', X: 'a=b' })
    expect(() => envPairs(['TEST_DB_PORT'])).toThrow(/NAME=value/)
  })

  it('reads <checkout>@<ref>, a path holding @, and a bare checkout', () => {
    const dirs = new Set(['/x/app', '/x/a@b/app'])
    const isDir = (p: string) => dirs.has(p)
    expect(appSpec('/x/app@replant/1.2.1', { isDir })).toEqual({
      app: '/x/app',
      ref: 'replant/1.2.1',
    })
    expect(appSpec('/x/a@b/app@main', { isDir })).toEqual({ app: '/x/a@b/app', ref: 'main' })
    expect(appSpec('/x/a@b/app', { isDir })).toEqual({ app: '/x/a@b/app', ref: 'HEAD' })
    expect(appSpec('/x/app', { isDir })).toEqual({ app: '/x/app', ref: 'HEAD' })
  })

  it('summarises each app in a table and by file', () => {
    const m = {
      status: 'plan',
      from: '1.5.0',
      to: '1.6.0',
      refusals: 0,
      porting: { ungated: 40, gated: 6, steps: { todo: 6, 'not-applicable': 60 }, warnings: 0 },
      conflicts: ['packages/kit-core/src/a.ts'],
      conflictKept: [],
      packagesMerged: 2,
      scaffoldMerged: [MERGED],
      scaffoldSuggestions: [SUGGESTED],
      takeKit: [],
      items: 9,
      itemsByKind: { 'porting-note': 6, conflict: 1, 'scaffold-suggestion': 1 },
    }
    const md = summaryMarkdown({
      version: '1.6.0',
      from: '1.5.0',
      startedAt: 'now',
      kit: { dir: '/scratch/kit', sha: 'abc', built: true },
      apps: [
        {
          name: '01-desk',
          app: '/apps/desk',
          head: 'def',
          plan: m,
          applied: m,
          gate: { code: 1, failures: ['test: 1 failed'] },
          error: null,
        },
      ],
    })
    expect(md).toMatch(
      /\| 01-desk \| plan \| 40 → 6 \| 1 \| 0 \| 1 \| 1 \| 0 \| 9 \| failed \(1\) \|/
    )
    expect(md).toContain(`scaffold suggestions: \`${SUGGESTED}\``)
    expect(md).toContain('gate: exit 1; test: 1 failed')
  })
})

describe('a release given with --kit', () => {
  it('is recorded by its commit and version, and the summary prints them', () => {
    const dir = path.join(tmp, 'given')
    mkdirSync(dir)
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=t',
          '-c',
          'user.email=t@example.com',
          '-c',
          'init.defaultBranch=main',
          ...args,
        ],
        { cwd: dir, encoding: 'utf8' }
      ).trim()
    git('init', '-q')
    writeFileSync(path.join(dir, 'package.json'), '{ "version": "1.7.0" }\n')
    git('add', '.')
    git('commit', '-q', '-m', 'Release 1.7.0')
    git('tag', '-m', 'Release 1.7.0', '1.7.0')
    const tagged = git('rev-parse', 'HEAD')
    writeFileSync(path.join(dir, 'later.txt'), 'after the tag\n')
    git('add', '.')
    git('commit', '-q', '-m', 'later')
    const kit = givenRelease(dir, '1.7.0')
    expect(kit).toEqual({ dir, version: '1.7.0', sha: tagged, commit: tagged, built: false })
    // No such tag: its HEAD, and the version that commit's package.json says.
    expect(givenRelease(dir, '9.9.9')).toMatchObject({
      sha: git('rev-parse', 'HEAD'),
      version: '1.7.0',
    })
    const md = summaryMarkdown({ version: '1.7.0', from: '1.6.0', startedAt: 'now', kit, apps: [] })
    expect(md).toContain(`Kit ${tagged.slice(0, 12)} (1.7.0), scratch release ${dir} (given)`)
  })
})
