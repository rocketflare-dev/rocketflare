/**
 * The parts of kit-tools' upgrade library that outlive the 0.x upgrader, each with a live caller:
 * the globs (rename, the guard, the gate), the kit predicate, the rename's kit-only stripping of
 * scripts and hooks, the vendored-plugin test and the default-plugin checks (`plugin`, bootstrap,
 * `kit:release`), the deploy gate (`release-check --deployable`), the diff splitter and translator
 * (`plugin upgrade`), the note parser and paths (`release-check`, `kit:release`), the mirror's
 * ancestry (`plugin upgrade`) and the update check's stops. Carried over from the 0.x upgrader's
 * own suite when that upgrader was cut to its refuser.
 *
 * The translator is the risky part. It rewrites a diff into an app's names before anything is
 * applied, and it is only safe because of two properties asserted below: a substitution moves
 * columns and never lines (so `@@` headers stay valid), and `index` lines are stripped (so
 * `git apply --3way` cannot silently merge against a preimage that no longer describes anything).
 *
 * The `config` project: no database and no network; one case runs git in a temporary directory.
 */
import { describe, expect, it } from 'vitest'
import { deriveNames, KIT } from '../../src/setup/internal/rename-lib.mjs'
import type { Manifest } from '../../src/upgrade/internal/upgrade-lib.d.mts'
import {
  BinaryPatchError,
  countLines,
  defaultPluginEntries,
  defaultPluginEntryProblems,
  defaultPluginProblems,
  globToRegExp,
  isDeployable,
  isKitManifest,
  isVendored,
  KIT_ONLY_PATHS,
  kitOnlyGlobs,
  matchesAny,
  notePath,
  parseNote,
  splitDiff,
  stopBefore,
  stripIndexLines,
  stripKitOnlyHooks,
  stripKitOnlyWiring,
  translateBlock,
} from '../../src/upgrade/internal/upgrade-lib.mjs'

const names = deriveNames('acme', 'Acme Logistics', { domain: 'acme.io' })

describe('globs', () => {
  it('* stops at a slash, ** does not', () => {
    expect(globToRegExp('apps/*/src').test('apps/web/src')).toBe(true)
    expect(globToRegExp('apps/*/src').test('apps/web/deep/src')).toBe(false)
    expect(globToRegExp('apps/**').test('apps/web/deep/src/x.ts')).toBe(true)
    expect(globToRegExp('apps/web/src/**').test('apps/web/src/x.ts')).toBe(true)
  })

  it('matchesAny is an or over globs', () => {
    expect(matchesAny('LICENSE', ['LICENSE', 'README.md'])).toBe(true)
    expect(matchesAny('CHANGELOG.md', ['LICENSE', 'README.md'])).toBe(false)
  })
})

describe('the manifest predicate', () => {
  it('says the kit is the kit and a copy is not', () => {
    // The predicate, both ways, on values rather than on whichever checkout is running this —
    // `app === null` IS the question, so a renamed copy answers `false` and is RIGHT to. Asserting
    // `isKitManifest(manifest) === true` against the repo's own file made every adopted copy's
    // `pnpm test` red on its first run, which is the opposite of what adopting a copy promises.
    const manifest = { kit: { name: KIT.slug, repo: 'r', version: '1.0.0', commit: null } }
    expect(isKitManifest({ ...manifest, app: null } as unknown as Manifest)).toBe(true)
    expect(
      isKitManifest({
        ...manifest,
        app: { slug: 'acme', display: 'Acme', domain: 'acme.io' },
      } as unknown as Manifest)
    ).toBe(false)
  })
})

const PATCH = `diff --git a/apps/web/src/api/index.ts b/apps/web/src/api/index.ts
index 1234abc..5678def 100644
--- a/apps/web/src/api/index.ts
+++ b/apps/web/src/api/index.ts
@@ -1,4 +1,4 @@ export function createApp(${KIT.slug}: string) {
 import { thing } from '@${KIT.slug}/shared/errors'
-const name = '${KIT.slug}-web'
+const name = '${KIT.slug}-worker'
 export const ${KIT.upper}_KEY = '${KIT.slug}_'
diff --git a/LICENSE b/LICENSE
index aaa..bbb 100644
--- a/LICENSE
+++ b/LICENSE
@@ -1,2 +1,2 @@
-Copyright ${KIT.display}
+Copyright ${KIT.display} Ltd
`

describe('kit-only wiring', () => {
  it('unions the floor, the manifest and the extra list, once each', () => {
    expect(kitOnlyGlobs(null)).toEqual([...KIT_ONLY_PATHS])
    expect(kitOnlyGlobs({ kitOnly: ['a/**', ...KIT_ONLY_PATHS] }, ['a/**', 'b/**'])).toEqual([
      ...KIT_ONLY_PATHS,
      'a/**',
      'b/**',
    ])
  })

  it('drops `--project kit-only` from every script and removes a script that only runs it', () => {
    const pkg = `${JSON.stringify(
      {
        name: '@acme/web',
        scripts: {
          'test:isolated': 'vitest run --project api-isolated --project config --project kit-only',
          'test:ephemeral': 'X=1 vitest run --project kit-only --project ui && echo done',
          'test:kit-only': 'vitest run --project kit-only',
          'test:config': 'vitest run --project config',
          other: 'vitest run --project kit-only-lookalike',
        },
      },
      null,
      2
    )}\n`
    const { text, removed, edited } = stripKitOnlyWiring(pkg)
    expect(removed).toEqual(['test:kit-only'])
    expect(edited).toEqual(['test:isolated', 'test:ephemeral'])
    const scripts = JSON.parse(text).scripts
    expect(scripts['test:isolated']).toBe('vitest run --project api-isolated --project config')
    expect(scripts['test:ephemeral']).toBe('X=1 vitest run --project ui && echo done')
    expect(scripts.other).toBe('vitest run --project kit-only-lookalike')
    expect(text.endsWith('}\n')).toBe(true)
  })

  it('returns the text untouched when there is nothing to unwire', () => {
    const pkg = '{\n  "scripts": { "test": "vitest run" }\n}\n'
    expect(stripKitOnlyWiring(pkg)).toEqual({ text: pkg, removed: [], edited: [] })
  })

  it('removes a script that runs a kit-only file, and keeps its look-alike', () => {
    const pkg = `${JSON.stringify(
      {
        scripts: {
          'kit:release': 'node scripts/release.mjs',
          'release:check': 'node scripts/release-check.mjs --deployable',
          'kit:upgrade': 'node scripts/upgrade.mjs',
        },
      },
      null,
      2
    )}\n`
    const { text, removed } = stripKitOnlyWiring(pkg, ['scripts/release.mjs'])
    expect(removed).toEqual(['kit:release'])
    expect(Object.keys(JSON.parse(text).scripts)).toEqual(['release:check', 'kit:upgrade'])
  })
})

describe('stripKitOnlyHooks', () => {
  const hook = (script: string) => ({
    type: 'command',
    command: `node "$CLAUDE_PROJECT_DIR/scripts/${script}"`,
    timeout: 10,
  })
  const settings = `${JSON.stringify(
    {
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [hook('changelog-nudge.mjs'), hook('release-site-nudge.mjs')] },
        ],
        SessionStart: [{ hooks: [hook('kit-update-check.mjs')] }],
      },
    },
    null,
    2
  )}\n`
  const globs = ['scripts/changelog-nudge.mjs', 'scripts/release-site-nudge.mjs']

  it('drops the maintainer nudges, the emptied group and the emptied event', () => {
    const { text, removed } = stripKitOnlyHooks(settings, globs)
    expect(removed).toHaveLength(2)
    expect(JSON.parse(text).hooks).toEqual({
      SessionStart: [{ hooks: [hook('kit-update-check.mjs')] }],
    })
  })

  it('returns the text untouched when no hook names a kit-only file', () => {
    expect(stripKitOnlyHooks(settings, ['scripts/release.mjs'])).toEqual({
      text: settings,
      removed: [],
    })
  })
})

describe('isVendored', () => {
  // ONE implementation, in this file, re-exported by plugin-lib. The two that existed disagreed:
  // this one normalises the URL, the other compared strings exactly — so the same plugin could be
  // vendored for `kit:release` and third-party for `plugin check`, over one manifest.
  const KIT_REPO = 'https://github.com/rocketflare-dev/rocketflare.git'

  it('is the same answer from either module', async () => {
    const { isVendored: fromPluginLib } = await import('../../src/plugins/internal/plugin-lib.mjs')
    expect(fromPluginLib).toBe(isVendored)
  })

  it('normalises a trailing slash and a missing .git, and refuses a subdirectory', () => {
    expect(isVendored({ repo: KIT_REPO, subdir: '' }, KIT_REPO)).toBe(true)
    expect(isVendored({ repo: KIT_REPO }, KIT_REPO)).toBe(true)
    expect(isVendored({ repo: 'https://github.com/rocketflare-dev/rocketflare' }, KIT_REPO)).toBe(
      true
    )
    expect(isVendored({ repo: `${KIT_REPO}/` }, KIT_REPO)).toBe(true)
    expect(isVendored({ repo: KIT_REPO, subdir: 'plugins/x' }, KIT_REPO)).toBe(false)
    expect(isVendored({ repo: 'https://github.com/acme/p.git' }, KIT_REPO)).toBe(false)
    expect(isVendored(null, KIT_REPO)).toBe(false)
    expect(isVendored({ repo: '' }, KIT_REPO)).toBe(false)
  })
})

describe('default plugins', () => {
  // `defaultPlugins` is what a fresh clone installs and what `kit:release` refuses to ship past
  //. The entries are OBJECTS because a bare id says nothing about where the
  // plugin comes from; a string still parses, and is then reported as having no repo rather than
  // having a URL guessed for it.
  const KIT_REPO = 'https://github.com/rocketflare-dev/rocketflare.git'
  const ok = (minKit: string | null) => () => ({ ok: true, minKit })

  it('normalises both shapes and defaults the optional fields', () => {
    expect(
      defaultPluginEntries({
        defaultPlugins: [{ id: 'analytics', repo: KIT_REPO, ref: '0.6.0' }, 'legacy'],
      } as never)
    ).toEqual([
      { id: 'analytics', repo: KIT_REPO, ref: '0.6.0', subdir: '' },
      { id: 'legacy', repo: null, ref: null, subdir: '' },
    ])
    expect(defaultPluginEntries(null)).toEqual([])
    expect(defaultPluginEntries({} as never)).toEqual([])
  })

  it('passes a plugin whose floor is at or below the version being cut', () => {
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'analytics', repo: 'https://example.test/a.git', ref: '0.2.0' }],
    } as never)
    expect(defaultPluginProblems(entries, '0.6.0', ok('0.5.0'))).toEqual([])
    // The floor is a floor: equal passes, and there is no ceiling to fall off the top of.
    expect(defaultPluginProblems(entries, '0.6.0', ok('0.6.0'))).toEqual([])
    expect(defaultPluginProblems(entries, '9.9.9', ok('0.5.0'))).toEqual([])
  })

  it('refuses a version BELOW the floor, naming the floor and the release', () => {
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'analytics', repo: 'https://example.test/a.git' }],
    } as never)
    const problems = defaultPluginProblems(entries, '0.6.0', ok('0.7.0'))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/analytics.*needs kit 0\.7\.0 or newer.*this release is 0\.6\.0/)
  })

  it('refuses an entry the resolver cannot reach, and one with no repo', () => {
    const entries = defaultPluginEntries({
      defaultPlugins: [
        { id: 'gone', repo: 'https://example.test/gone.git', ref: '9.9.9' },
        'nameless',
      ],
    } as never)
    const problems = defaultPluginProblems(entries, '0.6.0', entry =>
      entry.id === 'gone' ? { ok: false, reason: 'no such ref' } : { ok: true, minKit: '0.1.0' }
    )
    // Shape problems come first now: they are the whole of `defaultPluginEntryProblems`, and
    // somebody fixing a hand-edited list wants every one of them in one run.
    expect(problems).toEqual([
      expect.stringContaining('has no "repo"'),
      expect.stringContaining('no such ref'),
    ])
  })

  it('tells an unread floor, an OLD-SHAPE declaration and a real refusal apart', () => {
    // "I could not check", "this plugin was written against a contract this kit no longer reads"
    // and "I checked and it is too old" are three different answers with three different fixes,
    // and only the absence of all three may cut a release.
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'analytics', repo: 'https://example.test/a.git' }],
    } as never)
    expect(defaultPluginProblems(entries, '0.6.0', ok(null))[0]).toMatch(
      /cannot read its minKit floor/
    )
    // A manifest still carrying `requires.kit` is named, never silently skipped — the range is
    // carried out of the resolver for exactly this sentence, and is never used as a floor.
    const legacy = () => ({ ok: true, minKit: null, legacyRange: '>=0.5.0 <1.0.0' })
    const problem = defaultPluginProblems(entries, '0.6.0', legacy)[0]
    expect(problem).toMatch(/declares requires\.kit '>=0\.5\.0 <1\.0\.0'/)
    expect(problem).toMatch(/"minKit"/)
    // And a floor wearing range language is reported, not approximated: nothing here can read it.
    expect(defaultPluginProblems(entries, '0.6.0', ok('>=0.5.0'))[0]).toMatch(
      /not a bare X\.Y\.Z version/
    )
  })

  it('exempts a VENDORED plugin from the floor check, as §16 says', () => {
    // Same repository, no subdirectory: the same release cut both, so the floor describes the kit
    // it shipped inside rather than a compatibility claim.
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'example-feature', repo: KIT_REPO, ref: '0.4.0' }],
    } as never)
    expect(defaultPluginProblems(entries, '0.6.0', ok('9.9.9'), { kitRepo: KIT_REPO })).toEqual([])
    // …but a plugin in a SUBDIRECTORY of the kit repo is not vendored, and is checked.
    const sub = [{ id: 'x', repo: KIT_REPO, ref: null, subdir: 'plugins/x' }]
    expect(defaultPluginProblems(sub, '0.6.0', ok('9.9.9'), { kitRepo: KIT_REPO })).toHaveLength(1)
  })

  it('catches the same plugin listed twice', () => {
    const entries = defaultPluginEntries({
      defaultPlugins: [
        { id: 'a', repo: 'https://example.test/a.git' },
        { id: 'a', repo: 'https://example.test/a.git' },
      ],
    } as never)
    expect(defaultPluginProblems(entries, '0.6.0', ok('0.1.0'))).toEqual([
      expect.stringContaining("lists 'a' twice"),
    ])
  })
})

describe('defaultPluginEntryProblems', () => {
  // The shape check, alone. Four callers share it — `kit:release`, the bootstrap's plugins step and
  // both GitHub workflows (through `scripts/default-plugins.mjs`) — and before that they answered
  // the same question three different ways.
  const entries = (list: unknown[]) =>
    defaultPluginEntries({ defaultPlugins: list } as unknown as Manifest)

  it('passes a well-formed list', () => {
    expect(
      defaultPluginEntryProblems(entries([{ id: 'a', repo: 'https://x.test/a.git', ref: '1.0.0' }]))
    ).toEqual([])
    expect(defaultPluginEntryProblems([])).toEqual([])
    expect(defaultPluginEntryProblems(undefined)).toEqual([])
  })

  it('reports a missing id, a missing repo and a duplicate — all of them, in one pass', () => {
    const problems = defaultPluginEntryProblems(
      entries([
        { repo: 'https://x.test/a.git' },
        { id: 'b' },
        { id: 'c', repo: 'https://x.test/c.git' },
        { id: 'c', repo: 'https://x.test/c.git' },
      ])
    )
    expect(problems).toEqual([
      expect.stringContaining('has no "id"'),
      expect.stringContaining(`'b' has no "repo"`),
      expect.stringContaining(`lists 'c' twice`),
    ])
  })

  it('treats a bare STRING as an id with no repo, which is what it is', () => {
    // Not "not an object": the entry names something, it just cannot be fetched.
    expect(defaultPluginEntryProblems(entries(['analytics']))[0]).toMatch(
      /'analytics' has no "repo"/
    )
  })
})

describe('isDeployable', () => {
  // This gates the deploy workflow, so the expensive mistake is a false "skip": somebody's
  // production release quietly not happening. Every ambiguous case must deploy.
  const THE_KIT = { app: null } as unknown as Manifest
  const APP = { app: { slug: 'acme', display: 'Acme', domain: 'acme.io' } } as unknown as Manifest
  const placeholder = { 'apps/web/wrangler.toml': 'id = "<KV_NAMESPACE_ID>"' }
  const provisioned = { 'apps/web/wrangler.toml': 'id = "0f1e2d3c4b5a69788796a5b4c3d2e1f0"' }

  it('skips only the kit that has never been provisioned', () => {
    const d = isDeployable(THE_KIT, placeholder)
    expect(d.deployable).toBe(false)
    expect(d.reason).toContain('apps/web/wrangler.toml')
  })

  it('deploys an app even when its tomls still hold placeholders', () => {
    // Their parity check fails loudly a step later; that is the gate, and it is meant to be seen.
    expect(isDeployable(APP, placeholder).deployable).toBe(true)
  })

  it('deploys a kit-shaped repo that someone pointed at real resources', () => {
    expect(isDeployable(THE_KIT, provisioned).deployable).toBe(true)
  })

  it('deploys when there is no manifest at all', () => {
    expect(isDeployable(null, placeholder).deployable).toBe(true)
  })

  it('names both tomls when both are unprovisioned', () => {
    const d = isDeployable(THE_KIT, {
      'apps/web/wrangler.toml': '<A_ID>',
      'apps/web/wrangler.staging.toml': '<B_ID>',
    })
    expect(d.reason).toContain('apps/web/wrangler.toml and apps/web/wrangler.staging.toml')
  })
})

describe('splitDiff', () => {
  it('splits on the file header and keeps each block whole', () => {
    const blocks = splitDiff(PATCH)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].header).toContain('apps/web/src/api/index.ts')
    expect(blocks[1].header).toContain('LICENSE')
    expect(blocks[0].raw).toContain('@@ -1,4 +1,4 @@')
  })

  it('is empty for an empty diff', () => {
    expect(splitDiff('')).toEqual([])
  })
})

describe('translateBlock', () => {
  const [source, license] = splitDiff(PATCH)

  it('rewrites the body into the app’s names', () => {
    const t = translateBlock(source, names)
    expect(t).toContain("from '@acme/shared/errors'")
    expect(t).toContain("-const name = 'acme-web'")
    expect(t).toContain("+const name = 'acme-worker'")
    expect(t).toContain('ACME_KEY')
    expect(t).toContain("'acme_'")
    expect(t).not.toContain(KIT.slug)
  })

  it('leaves the hunk header counts byte-identical', () => {
    const t = translateBlock(source, names)
    expect(t).toContain('@@ -1,4 +1,4 @@')
    // Against the STRIPPED original: dropping `index` lines is the only length change allowed.
    expect(countLines(stripIndexLines(source.raw))).toBe(countLines(t))
  })

  it('strips the index lines so --3way cannot silently misbehave', () => {
    expect(source.raw).toMatch(/^index /m)
    expect(translateBlock(source, names)).not.toMatch(/^index /m)
  })

  it('translates the path lines even when the body is left alone', () => {
    const t = translateBlock(license, names, { translate: false })
    expect(t).toContain(`-Copyright ${KIT.display}`)
    expect(t).toContain(`+Copyright ${KIT.display} Ltd`)
    expect(countLines(stripIndexLines(license.raw))).toBe(countLines(t))
  })

  it('refuses a binary block rather than corrupting base85', () => {
    const binary = splitDiff(
      `diff --git a/logo.png b/logo.png
index a..b 100644
GIT binary patch
literal 12
zcmZQ
`
    )[0]
    expect(() => translateBlock(binary, names)).toThrow(BinaryPatchError)
  })
})

describe('parseNote', () => {
  it('reads scalars, booleans, lists and a literal null', () => {
    const note = parseNote(`---
version: 0.5.0
previous: null
breaking: true
migrations: ["a budget column"]
areas: [api, ui]
---

## What changed
body
`)
    expect(note?.data).toMatchObject({
      version: '0.5.0',
      previous: null,
      breaking: true,
      migrations: ['a budget column'],
      areas: ['api', 'ui'],
    })
    expect(note?.body).toContain('## What changed')
  })

  it('reads a block sequence, which is how three long migrations are written', () => {
    const note = parseNote(`---
version: 0.6.0
migrations:
  - "conversations gains a rolling summary"
  - "messages gains nullable provider and model columns"
areas: [api]
---

## What changed
`)
    expect(note?.data.migrations).toEqual([
      'conversations gains a rolling summary',
      'messages gains nullable provider and model columns',
    ])
    expect(note?.data.areas).toEqual(['api'])
  })

  it('keeps a comma inside a quoted item instead of splitting on it', () => {
    // A migrations entry is a human sentence, and sentences contain commas. Splitting on every
    // one turns a description into fragments — a corrupted note rather than a rejected one.
    const note = parseNote(`---
migrations: ["group types, groups and membership, and a visibility column", "a second one"]
---

## What changed
`)
    expect(note?.data.migrations).toEqual([
      'group types, groups and membership, and a visibility column',
      'a second one',
    ])
  })

  it('reads an empty key as null, not as an empty list', () => {
    const note = parseNote(`---
previous:
areas: [api]
---

## What changed
`)
    expect(note?.data.previous).toBeNull()
  })

  it('is null without frontmatter', () => {
    expect(parseNote('# just a heading\n')).toBeNull()
  })
})

/**
 * `mirror().isAncestor` — the predicate behind `kit:upgrade`'s "this diff runs BACKWARDS" warning.
 *
 * The failure it guards against is not a crash: with an untagged branch head as `--from`,
 * `latestTag()` picks an OLDER release as `--to` and the report says "the kit deleted 22 file(s)",
 * listing whole subsystems. Exercised against a two-commit repository of its own, so it holds in a
 * shallow CI checkout and in a copy whose history is one commit.
 */
describe('mirror().isAncestor', () => {
  it('knows which way round two commits are', async () => {
    const { execFileSync } = await import('node:child_process')
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const path = await import('node:path')
    const { mirror } = await import('../../src/repository/git-lib.mjs')
    const dir = mkdtempSync(path.join(tmpdir(), 'ancestor-'))
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
    try {
      git('init', '-q')
      git('commit', '-q', '--allow-empty', '-m', 'one')
      git('commit', '-q', '--allow-empty', '-m', 'two')
      const repo = mirror(dir)
      expect(repo.isAncestor('HEAD~1', 'HEAD')).toBe(true)
      expect(repo.isAncestor('HEAD', 'HEAD~1')).toBe(false)
      // A commit is its own ancestor, which is why `upgrade.mjs` answers "already on it" first.
      expect(repo.isAncestor('HEAD', 'HEAD')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('stopBefore', () => {
  it('stops a copy below 0.44.0 at 0.44.1, and nothing else', () => {
    expect(stopBefore('0.36.1', '0.51.0')?.at).toBe('0.44.1')
    expect(stopBefore('0.36.1', null)?.at).toBe('0.44.1')
    expect(stopBefore('0.36.1', '0.44.1')).toBeNull()
    expect(stopBefore('0.36.1', '0.40.0')).toBeNull()
    expect(stopBefore('0.44.0', '0.51.0')).toBeNull()
    expect(stopBefore(null, '0.51.0')).toBeNull()
  })
})

describe('notePath', () => {
  it('keeps only the basename under notes/', () => {
    expect(notePath('.upgrade/work/0.3.0', 'docs/upgrades/0.3.0.md')).toBe(
      '.upgrade/work/0.3.0/notes/0.3.0.md'
    )
  })
})
