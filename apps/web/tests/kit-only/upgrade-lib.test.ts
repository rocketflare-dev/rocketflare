/**
 * `scripts/upgrade.mjs`'s pure half: path classification against `.rocketflare.json` and the diff
 * translator. The `config` project — no database, no git, no network.
 *
 * The translator is the risky part. It rewrites a kit diff into an adopted app's names before
 * anything is applied, and it is only safe because of two properties asserted below: a
 * substitution moves columns and never lines (so `@@` headers stay valid), and `index` lines are
 * stripped (so `git apply --3way` cannot silently merge against a preimage that no longer
 * describes anything).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import rawManifest from '../../../../.rocketflare.json'
import { deriveNames } from '../../../../scripts/lib/rename-lib.mjs'
import type { Manifest } from '../../../../scripts/lib/upgrade-lib.d.mts'
import {
  ALWAYS_PORTED_TOOLING,
  absentSurfaces,
  BinaryPatchError,
  classifyPath,
  countLines,
  defaultPluginEntries,
  defaultPluginEntryProblems,
  defaultPluginProblems,
  dropAppliedRemovals,
  globToRegExp,
  isDeployable,
  isKitManifest,
  isVendored,
  KIT_ONLY_PATHS,
  kitOnlyGlobs,
  localEditFor,
  matchesAny,
  parseNote,
  retiredManual,
  splitDiff,
  stripIndexLines,
  stripKitOnlyHooks,
  stripKitOnlyWiring,
  translateBlock,
  upgraderHandoff,
} from '../../../../scripts/lib/upgrade-lib.mjs'

// A JSON import widens every literal to `string`; the manifest's shape is the lib's contract.
const manifest = rawManifest as unknown as Manifest

const REPO_ROOT = path.resolve(__dirname, '../../../..')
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
    expect(isKitManifest({ ...manifest, app: null })).toBe(true)
    expect(
      isKitManifest({ ...manifest, app: { slug: 'acme', display: 'Acme', domain: 'acme.io' } })
    ).toBe(false)
    // …and this checkout agrees with itself, whichever of the two it is.
    expect(isKitManifest(manifest)).toBe(manifest.app === null)
  })

  it('finds the surfaces whose anchor is gone', () => {
    const withoutAgent = ['README.md']
    expect(absentSurfaces(manifest, withoutAgent)).toContain(manifest.surfaces[0]?.id)
    expect(absentSurfaces(manifest, withoutAgent).length).toBe(manifest.surfaces.length)
  })
})

describe('retiredManual', () => {
  it("names the kit's own manual entries the target release dropped, never the copy's", () => {
    const from = { manual: ['README.md', 'old.kit.json'] }
    expect(retiredManual(from, { manual: ['README.md'] })).toEqual(['old.kit.json'])
    expect(retiredManual(from, { manual: ['README.md', 'old.kit.json', 'new.md'] })).toEqual([])
    expect(retiredManual(null, { manual: [] })).toEqual([])
    expect(retiredManual(from, {})).toEqual([])
  })
})

describe('classifyPath', () => {
  const base = { manifest, existsLocally: true, change: 'modified' as const }

  it('drops anything under a surface this app deleted — the rule that matters most', () => {
    // Whichever surface this checkout lists first — an app may have deleted any one of them.
    const surface = manifest.surfaces[0]
    if (!surface) throw new Error('the manifest lists no surfaces')
    const c = classifyPath(surface.anchor, { ...base, absent: [surface.id] })
    expect(c.class).toBe('skipped-surface-absent')
    expect(c.surface).toBe(surface.id)
    expect(c.translate).toBe(false)
  })

  it('never touches a file an installed plugin owns, even though the kit shipped it', () => {
    // A plugin has its own repository and its own release chain. A kit diff that rewrote its
    // files would be porting one version of a plugin over another, with neither side told.
    const withPlugin = {
      ...manifest,
      surfaces: [
        ...manifest.surfaces,
        {
          id: 'approvals',
          kind: 'plugin' as const,
          label: 'Approvals',
          anchor: 'apps/web/src/plugins/approvals/plugin.json',
          paths: ['apps/web/src/plugins/approvals/**'],
          registries: ['apps/web/src/plugins/server.ts'],
        },
      ],
    }
    const c = classifyPath('apps/web/src/plugins/approvals/api/routes.ts', {
      ...base,
      manifest: withPlugin,
    })
    expect(c.class).toBe('skipped-plugin-owned')
    expect(c.surface).toBe('approvals')
    expect(c.translate).toBe(false)
    expect(c.reason).toMatch(/pnpm plugin upgrade approvals/)
  })

  it('ports a VENDORED plugin (the kit repo, no subdirectory) as core', () => {
    // `pnpm plugin upgrade` refuses a vendored plugin and points at `kit:upgrade`; if this skipped
    // it too, the reference plugin would never move. Its files are the kit's, translated as core.
    const withVendored = {
      ...manifest,
      kit: { ...manifest.kit, repo: 'https://github.com/acme/kit.git' },
      surfaces: [
        ...manifest.surfaces.filter(s => s.kind !== 'plugin'),
        {
          id: 'example-feature',
          kind: 'plugin' as const,
          label: 'Example',
          anchor: 'apps/web/src/plugins/example-feature/plugin.json',
          paths: ['apps/web/src/plugins/example-feature/**'],
          registries: [],
          source: { repo: 'https://github.com/acme/kit/', subdir: '', version: '0.1.0' },
        },
      ],
    }
    const c = classifyPath('apps/web/src/plugins/example-feature/server.ts', {
      ...base,
      manifest: withVendored,
      existsLocally: true,
    })
    expect(c.class).toBe('modified')
    expect(c.translate).toBe(true)
    const added = classifyPath('apps/web/src/plugins/example-feature/tests/api/mcp.test.ts', {
      ...base,
      manifest: withVendored,
      existsLocally: false,
      change: 'added',
    })
    expect(added.class).toBe('added')
    // The same repository with a subdirectory is a third-party plugin and stays skipped.
    const sub = {
      ...withVendored,
      surfaces: withVendored.surfaces.map(s =>
        s.id === 'example-feature'
          ? { ...s, source: { repo: 'https://github.com/acme/kit.git', subdir: 'plugins/x' } }
          : s
      ),
    }
    expect(
      classifyPath('apps/web/src/plugins/example-feature/server.ts', { ...base, manifest: sub })
        .class
    ).toBe('skipped-plugin-owned')
  })

  it('still drops a plugin whose anchor is gone as absent, not as plugin-owned', () => {
    // Order matters: "the adopter removed it" is the stronger statement, and an uninstalled
    // plugin's leftovers must not be recreated by an upgrade any more than a deleted example is.
    const withPlugin = {
      ...manifest,
      surfaces: [
        ...manifest.surfaces,
        {
          id: 'approvals',
          kind: 'plugin' as const,
          label: 'Approvals',
          anchor: 'apps/web/src/plugins/approvals/plugin.json',
          paths: ['apps/web/src/plugins/approvals/**'],
          registries: [],
        },
      ],
    }
    const c = classifyPath('apps/web/src/plugins/approvals/api/routes.ts', {
      ...base,
      manifest: withPlugin,
      absent: ['approvals'],
    })
    expect(c.class).toBe('skipped-surface-absent')
  })

  it('never applies a kit migration', () => {
    const c = classifyPath('apps/web/migrations/0007_add_thing.sql', base)
    expect(c.class).toBe('migration-derived')
    expect(classifyPath('apps/web/migrations/meta/_journal.json', base).class).toBe(
      'migration-derived'
    )
    expect(c.reason).toMatch(/db:generate/)
  })

  it('sends the wrangler tomls and the env examples to a human', () => {
    expect(classifyPath('apps/web/wrangler.toml', base).class).toBe('manual-toml')
    expect(classifyPath('apps/web/wrangler.staging.toml', base).class).toBe('manual-toml')
    expect(classifyPath('apps/web/.dev.vars.example', base).class).toBe('manual-env')
  })

  it('keeps kit-only files out of an app', () => {
    for (const p of [
      'LICENSE',
      'SECURITY.md',
      'scripts/install.sh',
      'docs/ADAPTING.md',
      'pnpm-lock.yaml',
    ]) {
      expect(classifyPath(p, base).class, p).toBe('skipped-kit-only')
    }
  })

  it("never ports the kit's own tests, whatever the kit did to them", () => {
    // `kitOnly` (docs/CONCEPTS.md §13): true of the kit repository and of nothing made from it.
    for (const change of ['added', 'modified', 'deleted'] as const) {
      const c = classifyPath('apps/web/tests/kit-only/upgrade-notes.test.ts', {
        ...base,
        change,
        existsLocally: false,
        includeKitTooling: true,
      })
      expect(c.class, change).toBe('skipped-kit-only')
      expect(c.translate).toBe(false)
    }
  })

  it("honours the floor for a manifest that predates `kitOnly`, and the TARGET kit's list", () => {
    // `.rocketflare.json` is never ported, so an older copy's file has no `kitOnly` key at all.
    const older = { ...manifest, kitOnly: undefined }
    expect(
      classifyPath('apps/web/tests/kit-only/x.test.ts', { ...base, manifest: older }).class
    ).toBe('skipped-kit-only')
    // A path a LATER kit declares kit-only, which this copy's manifest has never heard of.
    const later = 'apps/cli/tests/kit-only/release.test.ts'
    expect(
      classifyPath(later, { ...base, manifest: older, change: 'added', existsLocally: false }).class
    ).toBe('added')
    expect(
      classifyPath(later, {
        ...base,
        manifest: older,
        change: 'added',
        existsLocally: false,
        kitOnly: ['apps/cli/tests/kit-only/**'],
      }).class
    ).toBe('skipped-kit-only')
  })

  it("ports rename-lib verbatim even off a copy's neverPort — ported tools import it (#178)", () => {
    // Every copy made before 0.44.0 lists it in its own (never-ported) neverPort, beside the 0.x
    // rename CLI (this checkout's manifest names the CLI where kit-tools keeps it).
    const older = {
      ...manifest,
      neverPort: [...manifest.neverPort, ...ALWAYS_PORTED_TOOLING, 'scripts/rename.mjs'],
    }
    for (const p of ALWAYS_PORTED_TOOLING) {
      const c = classifyPath(p, { ...base, manifest: older })
      expect(c.class, p).toBe('modified')
      expect(c.translate, p).toBe(false)
    }
    // The CLI that drives the rename is still the kit's alone.
    expect(classifyPath('scripts/rename.mjs', { ...base, manifest: older }).class).toBe(
      'skipped-kit-only'
    )
  })

  it('ports the kit tooling untranslated when asked', () => {
    // A 0.x manifest, which lists the rename CLI at its 0.x path.
    const zeroX = { ...manifest, neverPort: [...manifest.neverPort, 'scripts/rename.mjs'] }
    const c = classifyPath('scripts/rename.mjs', {
      ...base,
      manifest: zeroX,
      includeKitTooling: true,
    })
    expect(c.class).toBe('verbatim')
    expect(c.translate).toBe(false)
  })

  it('treats the README and CI as decisions, not edits', () => {
    expect(classifyPath('README.md', base).class).toBe('manual')
    expect(classifyPath('.github/workflows/deploy.yml', base).class).toBe('manual')
  })

  it('reads a file the adopter deleted as skipped, not as an error', () => {
    const c = classifyPath('apps/web/src/api/routes/members.ts', { ...base, existsLocally: false })
    expect(c.class).toBe('skipped-locally-deleted')
  })

  it('separates a clean add from one that collides', () => {
    expect(
      classifyPath('apps/web/src/api/routes/new.ts', {
        ...base,
        change: 'added',
        existsLocally: false,
      }).class
    ).toBe('added')
    expect(
      classifyPath('apps/web/src/api/routes/new.ts', {
        ...base,
        change: 'added',
        existsLocally: true,
      }).class
    ).toBe('added-collides')
  })

  it('never deletes on its own', () => {
    expect(
      classifyPath('apps/web/src/api/routes/old.ts', { ...base, change: 'deleted' }).class
    ).toBe('deleted')
  })

  it('classifies an ordinary source change as modified and translated', () => {
    const c = classifyPath('apps/web/src/api/index.ts', base)
    expect(c.class).toBe('modified')
    expect(c.translate).toBe(true)
  })
})

const PATCH = `diff --git a/apps/web/src/api/index.ts b/apps/web/src/api/index.ts
index 1234abc..5678def 100644
--- a/apps/web/src/api/index.ts
+++ b/apps/web/src/api/index.ts
@@ -1,4 +1,4 @@ export function createApp(rocketflare: string) {
 import { thing } from '@rocketflare/shared/errors'
-const name = 'rocketflare-web'
+const name = 'rocketflare-worker'
 export const ROCKETFLARE_KEY = 'rocketflare_'
diff --git a/LICENSE b/LICENSE
index aaa..bbb 100644
--- a/LICENSE
+++ b/LICENSE
@@ -1,2 +1,2 @@
-Copyright Rocketflare
+Copyright Rocketflare Ltd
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

  it("strips exactly what the kit's own settings and manifest name", () => {
    const own = readFileSync(path.join(REPO_ROOT, '.claude/settings.json'), 'utf8')
    const { text } = stripKitOnlyHooks(own, kitOnlyGlobs(manifest))
    const commands = JSON.stringify(JSON.parse(text))
    expect(commands).not.toMatch(/nudge/)
    expect(commands).toContain('update-check.mjs')
  })
})

describe('isVendored', () => {
  // ONE implementation, in this file, re-exported by plugin-lib. The two that existed disagreed:
  // this one normalises the URL, the other compared strings exactly — so the same plugin could be
  // vendored for `kit:release` and third-party for `plugin check`, over one manifest.
  const KIT_REPO = 'https://github.com/rocketflare-dev/rocketflare.git'

  it('is the same answer from either module', async () => {
    const { isVendored: fromPluginLib } = await import('../../../../scripts/lib/plugin-lib.mjs')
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
  const KIT = 'https://github.com/rocketflare-dev/rocketflare.git'
  const ok = (minKit: string | null) => () => ({ ok: true, minKit })

  it('normalises both shapes and defaults the optional fields', () => {
    expect(
      defaultPluginEntries({
        defaultPlugins: [{ id: 'analytics', repo: KIT, ref: '0.6.0' }, 'legacy'],
      } as never)
    ).toEqual([
      { id: 'analytics', repo: KIT, ref: '0.6.0', subdir: '' },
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
      defaultPlugins: [{ id: 'example-feature', repo: KIT, ref: '0.4.0' }],
    } as never)
    expect(defaultPluginProblems(entries, '0.6.0', ok('9.9.9'), { kitRepo: KIT })).toEqual([])
    // …but a plugin in a SUBDIRECTORY of the kit repo is not vendored, and is checked.
    const sub = [{ id: 'x', repo: KIT, ref: null, subdir: 'plugins/x' }]
    expect(defaultPluginProblems(sub, '0.6.0', ok('9.9.9'), { kitRepo: KIT })).toHaveLength(1)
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
  const KIT = { app: null } as unknown as Manifest
  const APP = { app: { slug: 'acme', display: 'Acme', domain: 'acme.io' } } as unknown as Manifest
  const placeholder = { 'apps/web/wrangler.toml': 'id = "<KV_NAMESPACE_ID>"' }
  const provisioned = { 'apps/web/wrangler.toml': 'id = "0f1e2d3c4b5a69788796a5b4c3d2e1f0"' }

  it('skips only the kit that has never been provisioned', () => {
    const d = isDeployable(KIT, placeholder)
    expect(d.deployable).toBe(false)
    expect(d.reason).toContain('apps/web/wrangler.toml')
  })

  it('deploys an app even when its tomls still hold placeholders', () => {
    // Their parity check fails loudly a step later; that is the gate, and it is meant to be seen.
    expect(isDeployable(APP, placeholder).deployable).toBe(true)
  })

  it('deploys a kit-shaped repo that someone pointed at real resources', () => {
    expect(isDeployable(KIT, provisioned).deployable).toBe(true)
  })

  it('deploys when there is no manifest at all', () => {
    expect(isDeployable(null, placeholder).deployable).toBe(true)
  })

  it('names both tomls when both are unprovisioned', () => {
    const d = isDeployable(KIT, {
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
    expect(t).not.toContain('rocketflare')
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
    expect(t).toContain('-Copyright Rocketflare')
    expect(t).toContain('+Copyright Rocketflare Ltd')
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
    const { mirror } = await import('../../../../scripts/lib/git-lib.mjs')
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

describe('upgraderHandoff (#178)', () => {
  it("runs the target's upgrader only when it differs and reads the hand-over", () => {
    const here = readFileSync(path.join(REPO_ROOT, 'scripts/upgrade.mjs'), 'utf8')
    expect(upgraderHandoff({ local: here, target: here })).toBe('same')
    expect(upgraderHandoff({ local: here, target: null })).toBe('same')
    expect(upgraderHandoff({ local: here, target: `${here}\n// later` })).toBe('delegate')
    expect(upgraderHandoff({ local: here, target: '// an upgrader from before it' })).toBe(
      'too-old'
    )
  })
})

describe('localEditFor', () => {
  const manifest = {
    localEdits: [
      {
        path: 'apps/web/src/db/client.ts',
        kind: 'fix',
        reason: 'Retries a dropped pool socket once',
      },
      {
        path: 'apps/web/src/api/middleware/**',
        kind: 'change',
        reason: 'Region header for the proxy',
      },
    ],
  }

  it('finds the recorded reason for a path, by exact path or glob, and nothing else', () => {
    expect(localEditFor(manifest, 'apps/web/src/db/client.ts')).toEqual({
      kind: 'fix',
      reason: 'Retries a dropped pool socket once',
    })
    expect(localEditFor(manifest, 'apps/web/src/api/middleware/cors.ts')?.kind).toBe('change')
    expect(localEditFor(manifest, 'apps/web/src/api/index.ts')).toBeNull()
    expect(localEditFor({}, 'x')).toBeNull()
  })
})

describe('dropAppliedRemovals', () => {
  const header = 'diff a/CLAUDE.md b/CLAUDE.md\t(rejected hunks)'
  const removal = [
    '@@ -94,3 +94,2 @@ pnpm lint',
    ' pnpm web <script>',
    '-pnpm kit:boundaries  # kit repo only',
    ' ```',
  ].join('\n')
  const change = ['@@ -10,2 +10,2 @@', ' keep', '-old line', '+new line'].join('\n')

  it('drops a removal of text the copy does not have, and the whole reject with it', () => {
    const rej = `${header}\n${removal}\n`
    expect(dropAppliedRemovals(rej, 'pnpm web <script>\n```\n')).toEqual({ text: null, dropped: 1 })
  })

  it('keeps a removal whose text is still in the file', () => {
    const rej = `${header}\n${removal}\n`
    const file = 'pnpm web <script>\npnpm kit:boundaries  # kit repo only\n'
    expect(dropAppliedRemovals(rej, file)).toEqual({ text: rej, dropped: 0 })
  })

  it('keeps any hunk that adds lines, and rewrites the reject without the dropped one', () => {
    const rej = `${header}\n${removal}\n${change}\n`
    const left = dropAppliedRemovals(rej, 'keep\nold line\n')
    expect(left.dropped).toBe(1)
    expect(left.text).toBe(`${header}\n${change}\n`)
  })

  it('never treats a removal of blank lines alone as applied', () => {
    const rej = `${header}\n@@ -1,2 +1,1 @@\n context\n-\n`
    expect(dropAppliedRemovals(rej, 'context\n').text).toBe(rej)
  })
})
