// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/**
/**
 * The replant release (`REPLANT_RELEASE`) is never ported. From it on, `scripts/upgrade.mjs` is a
 * refuser: whatever a 0.x copy's `kit:upgrade` asks of it, it prints the replant guide, exits 1 and
 * writes nothing.
 *
 * A released upgrader cannot be changed, so the refusal has to work through what the 0.x upgraders
 * already do. From 0.44.0 to 0.52.x a copy's upgrader hands every run to the TARGET release's
 * `scripts/upgrade.mjs` (`handOver`): it extracts that file and everything under `scripts/lib/`
 * from its mirror, translates them into the copy's names and runs them. 0.52.3 also refuses a jump
 * to a release tag at or past the replant release by itself, before the hand-over.
 *
 * So the copies here run the REAL released upgraders, taken from the kit's own history (the 0.52.2
 * and 0.52.3 tags), against a fixture kit whose replant release carries this checkout's
 * `scripts/upgrade.mjs` and `scripts/lib/`. Real git over local repositories only.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as kitTools from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import * as replant from '../../../../scripts/lib/replant.mjs'

const { REPLANT_KIT, REPLANT_RELEASE } = replant
/**
 * 0.52.3's own guide, which it prints when it refuses a release tag itself, before any hand-over:
 * a released upgrader cannot be changed, so a 0.52.3 copy keeps saying this.
 */
const GUIDE_0_52_3 =
  '`/rf-replant` (not shipped yet; until it is, read §18 "Replant: how an existing copy crosses" ' +
  "in the kit's docs/plans/hybrid-kit-1-0.md)"
const REPO = path.resolve(__dirname, '../../../..')
const MANIFEST =
  readdirSync(REPO).find(f => /^\.[a-z0-9-]+\.json$/.test(f) && !f.includes('local')) ?? ''
const SCRIPT = 'scripts/upgrade.mjs'
/** The released upgraders the copies run: the last without the refusal, and the last 0.x. */
const BEFORE_REFUSAL = '0.52.2'
const LAST_OLD = '0.52.3'

function git(cwd: string, args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function writeAt(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

/** Writes `scripts/upgrade.mjs` and `scripts/lib/` as they were at `ref` in this repository. */
function writeUpgraderAt(ref: string, dest: string) {
  const tar = execFileSync('git', ['archive', '--format=tar', ref, SCRIPT, 'scripts/lib'], {
    cwd: REPO,
    maxBuffer: 64 * 1024 * 1024,
  })
  execFileSync('tar', ['-x', '-C', dest], { input: tar })
}

/** This checkout's refuser and its library: what the replant release ships. */
function refuserFiles(): Record<string, string> {
  const files: Record<string, string> = {
    [SCRIPT]: readFileSync(path.join(REPO, SCRIPT), 'utf8'),
  }
  for (const f of readdirSync(path.join(REPO, 'scripts/lib'))) {
    files[`scripts/lib/${f}`] = readFileSync(path.join(REPO, 'scripts/lib', f), 'utf8')
  }
  return files
}

let tmp = ''
let kit = ''
let kitManifest: Record<string, any> = {}

const manifestAt = (version: string, app: Record<string, string> | null = null, commit = '') =>
  `${JSON.stringify(
    {
      ...kitManifest,
      kit: { ...kitManifest.kit, repo: kit, version, commit: commit || null },
      app,
      history: [],
    },
    null,
    2
  )}\n`

/** A kit commit recording `version` in its manifest, tagged `tag`, or untagged when it is null. */
function commitKit(
  version: string,
  extra: Record<string, string> = {},
  tag: string | null = version
) {
  writeAt(kit, MANIFEST, manifestAt(version))
  writeAt(kit, 'apps/web/src/api/release.ts', `export const release = '${tag ?? 'next'}'\n`)
  for (const [rel, text] of Object.entries(extra)) writeAt(kit, rel, text)
  git(kit, ['add', '-A'])
  git(kit, ['commit', '-q', '-m', tag ?? 'next'])
  if (tag) git(kit, ['tag', tag])
}

/**
 * A renamed copy on `version`, whose own upgrader is the one released at `upgrader`. `provenance`
 * names its provenance file (a copy renamed before the kit kept the file's name has its own).
 */
function makeApp(name: string, version: string, upgrader: string, provenance = MANIFEST) {
  const app = path.join(tmp, name)
  mkdirSync(app)
  writeUpgraderAt(upgrader, app)
  writeAt(
    app,
    provenance,
    manifestAt(
      version,
      { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
      git(kit, ['rev-parse', version])
    )
  )
  writeAt(app, 'apps/web/src/api/release.ts', `export const release = '${version}'\n`)
  writeAt(app, '.gitignore', '.upgrade/\nnode_modules\n')
  git(app, ['init', '-q', '-b', 'main'])
  git(app, ['add', '-A'])
  git(app, ['commit', '-q', '-m', 'Start'])
  return app
}

/** `pnpm kit:upgrade <args>` in `app`: its own upgrader, as the copy's root script runs it. */
const upgrade = (app: string, args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd: app, encoding: 'utf8' })

/** Nothing tracked changed, nothing untracked appeared, and no plan was written. */
function expectUntouched(app: string) {
  expect(git(app, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
  expect(readdirSync(path.join(app, '.upgrade'))).not.toContain('work')
}

/**
 * The refusal a copy on `from` hears for `to`, with the newest 0.x release it can still port: the
 * commands name the kit's repository from the copy's provenance file and the copy's own checkout.
 */
const refusal = (from: string, to: string) => [
  `error: ${to} is reached by replanting, not by \`kit:upgrade\`. This copy is on ${from}, and no`,
  `Replant from a checkout of the kit at ${REPLANT_KIT}:`,
  `  git clone --branch ${REPLANT_KIT} ${kit} `,
  `/kit-${REPLANT_KIT} && pnpm install`,
  '  node scripts/replant.mjs check ',
  'Guide: docs/REPLANT.md in that checkout.',
  `\`pnpm kit:upgrade --to ${LAST_OLD} --apply\``,
]

/** The plan and apply flags a 0.x upgrader takes and hands over unread. */
const HANDED_OVER_FLAGS: string[][] = [
  [],
  ['--apply'],
  ['--dry-run'],
  ['--apply', '--apply-deletes', '--3way'],
  ['--force'],
  ['--json'],
  ['--include-kit-tooling', '--from', BEFORE_REFUSAL],
]
const label = (flags: string[]) => flags.join(' ') || '(a plan)'

beforeAll(() => {
  if (!MANIFEST) throw new Error('no provenance manifest at the repo root')
  for (const tag of [BEFORE_REFUSAL, LAST_OLD]) {
    const r = spawnSync('git', ['rev-parse', '-q', '--verify', `${tag}^{commit}`], { cwd: REPO })
    if (r.status !== 0) {
      throw new Error(`tag ${tag} is not in this checkout: fetch the tags (git fetch --tags)`)
    }
  }
  tmp = mkdtempSync(path.join(tmpdir(), 'upgrade-replant-'))
  kitManifest = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8'))
  kit = path.join(tmp, 'kit')
  mkdirSync(kit)
  git(kit, ['init', '-q', '-b', 'main'])
  commitKit('0.40.0')
  commitKit(BEFORE_REFUSAL)
  commitKit(LAST_OLD)
  commitKit(REPLANT_RELEASE, refuserFiles())
  // A kit branch past the replant release whose manifest was not stamped yet: 0.52.3 cannot tell
  // it is a 1.x tree, so it hands the run over rather than refusing it itself.
  git(kit, ['checkout', '-q', '-b', 'next'])
  commitKit(LAST_OLD, {}, null)
  git(kit, ['checkout', '-q', 'main'])
})

afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

describe(`a ${BEFORE_REFUSAL} copy, whose own upgrader knows no replant`, () => {
  // One copy for every case: a refusal writes nothing, so each run starts from the same tree.
  let app = ''
  beforeAll(() => {
    app = makeApp('before', BEFORE_REFUSAL, BEFORE_REFUSAL)
  })

  // The refuser reads only `--to` of what it is handed: every other flag is its own describe's.
  it.each([[], ['--apply']].map(f => [label(f), f]))(
    'hands `--to 1.0.0 %s` to the refuser, which refuses it',
    (_name, flags) => {
      const r = upgrade(app, ['--to', REPLANT_RELEASE, ...flags])
      expect(r.status, r.stdout + r.stderr).toBe(1)
      expect(r.stdout).toContain(`upgrader    ${REPLANT_RELEASE}'s, not this copy's`)
      for (const line of refusal(BEFORE_REFUSAL, REPLANT_RELEASE)) expect(r.stderr).toContain(line)
      expectUntouched(app)
    }
  )

  it('carries the refuser across its own name map unchanged', () => {
    expect(upgrade(app, ['--to', REPLANT_RELEASE]).status).toBe(1)
    const tool = path.join(app, '.upgrade/tool', REPLANT_RELEASE)
    for (const rel of [SCRIPT, 'scripts/lib/replant.mjs']) {
      expect(readFileSync(path.join(tool, rel), 'utf8'), rel).toBe(
        readFileSync(path.join(REPO, rel), 'utf8')
      )
    }
  })
})

describe(`a ${LAST_OLD} copy`, () => {
  let app = ''
  beforeAll(() => {
    app = makeApp('last', LAST_OLD, LAST_OLD)
  })

  it.each(HANDED_OVER_FLAGS.map(f => [label(f), f]))(
    'refuses `--to 1.0.0 %s` itself, before any hand-over',
    (_name, flags) => {
      const r = upgrade(app, ['--to', REPLANT_RELEASE, ...flags])
      expect(r.status, r.stdout + r.stderr).toBe(1)
      expect(r.stdout).not.toContain('not this copy')
      expect(r.stderr).toContain(
        `error: ${REPLANT_RELEASE} is reached by replanting, not by \`kit:upgrade\`.`
      )
      expect(r.stderr).toContain(`Replant: ${GUIDE_0_52_3}.`)
      expectUntouched(app)
    }
  )

  it('hands an unstamped 1.x branch to the refuser, which refuses it', () => {
    const r = upgrade(app, ['--to', 'next', '--apply'])
    expect(r.status, r.stdout + r.stderr).toBe(1)
    expect(r.stdout).toContain("upgrader    next's, not this copy's")
    expect(r.stderr).toContain(
      `error: next is reached by replanting, not by \`kit:upgrade\`. This copy is on ${LAST_OLD}`
    )
    expect(r.stderr).toContain('git clone --branch 1.19.0 ')
    expect(r.stderr).toContain('/rf-replant ')
    // Already on the newest 0.x release: there is nothing older to suggest.
    expect(r.stderr).not.toContain('fixes meanwhile')
    expectUntouched(app)
  })
})

describe('the refuser, run as a hand-over runs it', () => {
  let app = ''
  beforeAll(() => {
    app = makeApp('alone', BEFORE_REFUSAL, BEFORE_REFUSAL)
    // The mirror the copy's own upgrader keeps: the newest 0.x release is read from its tags.
    git(app, ['clone', '-q', '--bare', kit, '.upgrade/kit.git'])
  })

  /** This checkout's refuser, run from the copy with the hand-over's variables and flags. */
  const handedOver = (app: string, flags: string[]) =>
    spawnSync(
      process.execPath,
      [path.join(REPO, SCRIPT), ...flags, '--to', REPLANT_RELEASE, '--no-fetch'],
      {
        cwd: app,
        encoding: 'utf8',
        env: {
          ...process.env,
          [replant.UPGRADE_ROOT_ENV]: app,
          [replant.UPGRADE_DELEGATED_ENV]: '1',
        },
      }
    )

  it.each(
    [
      ...HANDED_OVER_FLAGS,
      ['--continue'],
      ['--decide', 'tool-egress', '--plugin', 'analytics'],
      ['--adopt', LAST_OLD],
      ['--help'],
      ['--an-option-no-upgrader-knew', 'value'],
    ].map(f => [label(f), f])
  )('refuses `%s` the same way, and writes nothing', (_name, flags) => {
    const r = handedOver(app, flags)
    expect(r.status, r.stderr).toBe(1)
    expect(r.stdout).toBe('')
    for (const line of refusal(BEFORE_REFUSAL, REPLANT_RELEASE)) expect(r.stderr).toContain(line)
    expect(git(app, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
  })

  it('says the 0.x upgrader is retired to a copy already on the new line', () => {
    const newLine = makeApp('new line', REPLANT_RELEASE, BEFORE_REFUSAL)
    const r = handedOver(newLine, ['--apply'])
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(
      `the 0.x upgrader is retired, and this copy is on ${REPLANT_RELEASE}`
    )
    expect(r.stderr).not.toContain('reached by replanting')
  })

  it('tells the kit itself there is nothing to upgrade', () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--apply'], { cwd: REPO, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('this checkout IS the kit')
  })
})

describe('the replant guide in the refusal', () => {
  it('is these lines, exactly, for a 0.51+ copy whose kit is on GitHub', () => {
    expect(
      replant.replantRefusal({
        from: '0.52.2',
        to: '1.0.0',
        newestOld: '0.52.3',
        repo: 'https://github.com/acme/kit.git',
        root: '/Users/me/work/my app',
      })
    ).toEqual([
      'error: 1.0.0 is reached by replanting, not by `kit:upgrade`. This copy is on 0.52.2, and no',
      'kit release from 1.0.0 on is ported into a 0.x copy.',
      '',
      'Replant from a checkout of the kit at 1.19.0:',
      '  git clone --branch 1.19.0 https://github.com/acme/kit.git /Users/me/work/kit-1.19.0',
      '  cd /Users/me/work/kit-1.19.0 && pnpm install',
      "  node scripts/replant.mjs check '/Users/me/work/my app'",
      "Then open Claude Code in /Users/me/work/kit-1.19.0 and run /rf-replant '/Users/me/work/my app'.",
      'Guide: docs/REPLANT.md in that checkout (to read before cloning: https://github.com/acme/kit/blob/1.19.0/docs/REPLANT.md).',
      'Nothing in this app is changed until `plant`, which works on a new branch in its own worktree.',
      '',
      "The 0.x line's fixes meanwhile: `pnpm kit:upgrade --to 0.52.3 --apply`.",
    ])
  })

  /** This checkout's refuser, run from `app` as a 0.x upgrader's hand-over runs it. */
  const handedOver = (app: string) =>
    spawnSync(process.execPath, [path.join(REPO, SCRIPT), '--apply', '--to', REPLANT_RELEASE], {
      cwd: app,
      encoding: 'utf8',
      env: {
        ...process.env,
        [replant.UPGRADE_ROOT_ENV]: app,
        [replant.UPGRADE_DELEGATED_ENV]: '1',
      },
    })

  it('tells a copy below 0.51.0 to take the newest 0.x release first', () => {
    const old = makeApp('below', '0.40.0', BEFORE_REFUSAL)
    git(old, ['clone', '-q', '--bare', kit, '.upgrade/kit.git'])
    const r = handedOver(old)
    expect(r.status, r.stderr).toBe(1)
    expect(r.stderr).toContain(
      `First take ${LAST_OLD} with this app's own upgrader (\`pnpm kit:upgrade --to ${LAST_OLD} --apply\`, then`
    )
    expect(r.stderr).toContain(
      'the replant starts from 0.51.0 or later, and this app is on 0.40.0.'
    )
    expect(r.stderr).toContain(`git clone --branch ${REPLANT_KIT} ${kit} `)
    // The first step already names the newest 0.x release: no second pointer to it.
    expect(r.stderr).not.toContain('fixes meanwhile')
    expect(git(old, ['status', '--porcelain', '--untracked-files=all'])).toBe('')
  })

  it('reads a renamed provenance file, and names no kit word of its own', () => {
    const renamed = makeApp('renamed', BEFORE_REFUSAL, BEFORE_REFUSAL, '.acme.json')
    const r = handedOver(renamed)
    expect(r.status, r.stderr).toBe(1)
    expect(r.stderr).toContain(`This copy is on ${BEFORE_REFUSAL}`)
    expect(r.stderr).toContain(`git clone --branch ${REPLANT_KIT} ${kit} `)
    expect(r.stderr).toContain(`node scripts/replant.mjs check ${renamed}`)
    const slug = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8')).kit.name as string
    expect(r.stderr.toLowerCase()).not.toContain(slug.toLowerCase())
  })
})

describe('the refuser and kit-tools agree', () => {
  it('on the replant release, its guide and the hand-over variables', () => {
    expect(replant.REPLANT_RELEASE).toBe(kitTools.REPLANT_RELEASE)
    expect(replant.REPLANT_KIT).toBe(kitTools.REPLANT_KIT)
    expect(replant.REPLANT_FIRST_PIN).toBe(kitTools.REPLANT_FIRST_PIN)
    expect(replant.REPLANT_DOC).toBe(kitTools.REPLANT_DOC)
    for (const repo of [null, 'https://github.com/acme/kit.git', '/srv/git/kit.git']) {
      expect(replant.replantGuideLine({ repo })).toBe(kitTools.replantGuideLine({ repo }))
      expect(replant.guideUrl(repo)).toBe(kitTools.guideUrl(repo))
    }
    expect(replant.UPGRADE_ROOT_ENV).toBe(kitTools.UPGRADE_ROOT_ENV)
    expect(replant.UPGRADE_DELEGATED_ENV).toBe(kitTools.UPGRADE_DELEGATED_ENV)
    expect(replant.preReplantLine()).toBe(kitTools.preReplantLine())
  })

  it('on the words of the refusal', () => {
    for (const args of [
      { from: '0.51.0', to: '1.0.0', newestOld: '0.52.3' },
      { from: '0.52.3', to: 'next', newestOld: '0.52.3' },
      { from: '0.51.0', to: '1.1.0', newestOld: null },
      { from: '0.40.0', to: '1.0.0', newestOld: '0.52.3', repo: '/srv/kit', root: '/w/my app' },
      { from: 'the 0.x line', to: '1.0.0', newestOld: null, repo: null, root: '/w/app' },
      { from: '0.52.2', to: '1.0.0', newestOld: '0.52.3', repo: 'git@github.com:a/b.git' },
    ]) {
      expect(replant.replantRefusal(args)).toEqual(kitTools.replantRefusal(args))
    }
  })

  it('on the newest release before the replant', () => {
    const tags = ['0.51.4', '0.52.3', '0.52.10', '1.0.0', '1.1.0', 'trunk']
    expect(replant.newestBeforeReplant(tags)).toBe(kitTools.newestBeforeReplant(tags))
  })
})

/**
 * What a released upgrader (0.44.0 to 0.52.x) relies on to hand a run to this release's: it
 * extracts `scripts/upgrade.mjs` and everything under `scripts/lib/` at the target and runs it,
 * but only when that script names `UPGRADE_ROOT_ENV`. Moved, renamed or reaching outside those
 * files, it would not run, and the old upgrader would plan the jump across the replant release
 * itself. Keep the path while any such copy exists.
 */
describe('the hand-over contract', () => {
  it('keeps scripts/upgrade.mjs, names UPGRADE_ROOT_ENV, and imports only scripts/lib and node:', () => {
    const entry = path.join(REPO, SCRIPT)
    expect(readFileSync(entry, 'utf8')).toMatch(/\bUPGRADE_ROOT_ENV\b/)
    const lib = `${path.join(REPO, 'scripts/lib')}${path.sep}`
    const seen = new Set<string>()
    const outside: string[] = []
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const text = readFileSync(file, 'utf8')
      const specs = [
        ...text.matchAll(/^(?:import\b[^'\n]*?from\s*|\}\s*from\s*|import\s*)'([^']+)'/gm),
        ...text.matchAll(/\bawait import\(\s*'([^']+)'\s*\)/g),
      ].map(m => m[1] ?? '')
      for (const spec of specs) {
        if (spec.startsWith('node:')) continue
        if (!spec.startsWith('.')) {
          outside.push(`${path.relative(REPO, file)} imports '${spec}'`)
          continue
        }
        const target = path.resolve(path.dirname(file), spec)
        if (!target.startsWith(lib)) outside.push(`${path.relative(REPO, file)} imports '${spec}'`)
        else walk(target)
      }
    }
    walk(entry)
    expect(outside).toEqual([])
    expect([...seen].map(f => path.relative(REPO, f)).sort()).toEqual([
      'scripts/lib/replant.mjs',
      SCRIPT,
    ])
  })

  it('names nothing a copy would translate into its own names', () => {
    // A 0.x copy rewrites every extracted file outside its own exclusion list through its rename
    // map, and the refuser's library is on no such list: a kit name in it would reach the copy as
    // the app's.
    const slug = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8')).kit.name as string
    const text = readFileSync(path.join(REPO, 'scripts/lib/replant.mjs'), 'utf8')
    expect(slug.length).toBeGreaterThan(0)
    expect(text.toLowerCase()).not.toContain(slug.toLowerCase())
  })
})
