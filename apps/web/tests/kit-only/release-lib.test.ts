/**
 * `scripts/release.mjs`'s two testable seams: which repository a release is being cut in, and how
 * one `defaultPlugins` entry is resolved (D31, decision 5).
 *
 * The second is the one that had a bug with teeth. `git ls-remote` proves a ref exists but cannot
 * read a file out of it, so the plugin's declaration came only from an INSTALLED surface — and the
 * kit does not install its own default plugins. Every `pnpm kit:release` was therefore refused with
 * "cannot read" it, which made `--skip-plugin-check` mandatory rather than the loud escape hatch it
 * was written as. Reading the manifest out of the mirror is the fix, and the mirror is injected
 * here so every branch runs with no network at all. What it reads is the top-level `kit` range.
 *
 * The `config` project: no database.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { kitRangeAdmits } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { afterAll, describe, expect, it } from 'vitest'
import {
  pluginReleaseTag,
  releaseCandidates,
} from '../../../../packages/kit-tools/src/repository/git-lib.mjs'
import {
  MANIFEST_FILE,
  readManifest,
} from '../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import type {
  DefaultPluginEntry,
  Manifest,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts'
import {
  behaviourFiles,
  changelogSection,
  defaultPluginEntries,
  defaultPluginProblems,
  prependChangelogSection,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import type { MirrorReader } from '../../../../scripts/release.d.mts'
import {
  auditCadenceGlobs,
  auditCadencePaths,
  auditCadenceWarning,
  releaseContext,
  resolveDefaultPlugin,
} from '../../../../scripts/release.mjs'

const PLUGIN_MANIFEST = 'rocketflare-plugin.json'
/** A plugin package's manifest, what `resolveDefaultPlugin` reads first. */
const PACKAGE_MANIFEST = 'plugin.json'
const REPO = 'https://example.test/rocketflare-plugin-orders.git'

const entry = (over: Partial<DefaultPluginEntry> = {}): DefaultPluginEntry => ({
  id: 'orders',
  repo: REPO,
  ref: '1.0.2',
  subdir: '',
  ...over,
})

/**
 * A mirror with a fixed set of refs and a fixed set of files at them (a `<ref>:<file>` key is
 * that file at that ref only). Tags resolve in either form through git-lib's own ordering.
 */
const fakeMirror = (
  files: Record<string, string>,
  { refs = ['1.0.2'] }: { refs?: string[] } = {}
): MirrorReader => ({
  resolves: (ref: string) => refs.includes(ref),
  releaseRef: ((id: string | null, ref: string | null | undefined) =>
    id && ref && refs.includes(pluginReleaseTag(id, ref))
      ? pluginReleaseTag(id, ref)
      : ref) as MirrorReader['releaseRef'],
  latestTagFor: (id: string | null) => releaseCandidates(refs, id)[0] ?? null,
  tryShow: (ref: string, file: string) => {
    const out = files[`${ref}:${file}`] ?? files[file]
    return out === undefined ? { ok: false, out: '' } : { ok: true, out }
  },
})

const declaring = (kit: string, version = '1.0.2', at = PACKAGE_MANIFEST) =>
  fakeMirror({ [at]: JSON.stringify({ id: 'orders', version, kit }) })

/** A plugin built for a kit before 1.0: a `minKit` floor, in `rocketflare-plugin.json`. */
const floorDeclaring = (minKit: string, version = '1.0.2') =>
  fakeMirror({ [PLUGIN_MANIFEST]: JSON.stringify({ id: 'orders', version, minKit }) })

/** A manifest recording `orders` as installed at an OLDER version than the pin. */
const withInstalled = (kit: string | null, version = '0.9.0') =>
  ({
    surfaces: [
      { id: 'orders', kind: 'plugin', source: { repo: REPO, version }, kit, requires: {} },
    ],
  }) as unknown as Manifest

const never = () => {
  throw new Error('the network must not be touched')
}

describe('resolveDefaultPlugin', () => {
  it('reads the kit range out of the mirror for a plugin that is NOT installed', () => {
    // Nothing is installed here, and the answer is still the plugin's own.
    const resolved = resolveDefaultPlugin(entry(), {
      manifest: null,
      openMirror: () => declaring('>=1.0.0 <2'),
      lsRemote: never,
    })
    expect(resolved).toEqual({ ok: true, kit: '>=1.0.0 <2', minKit: null, version: '1.0.2' })
  })

  it('carries a pre-1.0 minKit floor out, so the caller names the field to change', () => {
    const resolved = resolveDefaultPlugin(entry(), {
      manifest: null,
      openMirror: () => floorDeclaring('0.8.0'),
      lsRemote: never,
    })
    expect(resolved).toEqual({ ok: true, kit: null, minKit: '0.8.0', version: '1.0.2' })
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'orders', repo: REPO, ref: '1.0.2' }],
    } as unknown as Manifest)
    expect(
      defaultPluginProblems(entries, '1.0.0', () => resolved, { admits: kitRangeAdmits })[0]
    ).toMatch(/declares minKit '0\.8\.0'.*"kit" range/)
  })

  it('so `kit:release` passes its own gate without --skip-plugin-check', () => {
    // End to end over the pure half: entries → resolver → problems.
    const entries = defaultPluginEntries({
      defaultPlugins: [{ id: 'orders', repo: REPO, ref: '1.0.2' }],
    } as unknown as Manifest)
    const resolve = (e: DefaultPluginEntry) =>
      resolveDefaultPlugin(e, { openMirror: () => declaring('>=1.0.0 <2'), lsRemote: never })
    expect(defaultPluginProblems(entries, '1.0.0', resolve, { admits: kitRangeAdmits })).toEqual([])
    // …and still refuses a version outside the plugin's range, which is the point of checking.
    expect(defaultPluginProblems(entries, '2.0.0', resolve, { admits: kitRangeAdmits })[0]).toMatch(
      /does not admit this release, 2\.0\.0/
    )
  })

  it('reads the manifest from inside a subdirectory when the entry names one', () => {
    const resolved = resolveDefaultPlugin(entry({ subdir: 'packages/orders/' }), {
      openMirror: () => declaring('>=1.0.0', '2.0.0', `packages/orders/${PACKAGE_MANIFEST}`),
      lsRemote: never,
    })
    expect(resolved).toMatchObject({ ok: true, version: '2.0.0' })
  })

  it('falls back to the newest tag when the entry pins no ref', () => {
    const resolved = resolveDefaultPlugin(entry({ ref: null }), {
      openMirror: () => declaring('>=1.0.0'),
      lsRemote: never,
    })
    expect(resolved).toMatchObject({ ok: true, kit: '>=1.0.0' })
  })

  it('resolves per-plugin tags (#181) beside lockstep ones, either way it is pinned', () => {
    const at = (ref: string, version: string, kit: string) => ({
      [`${ref}:${PACKAGE_MANIFEST}`]: JSON.stringify({ id: 'orders', version, kit }),
    })
    const mirror = fakeMirror(
      { ...at('1.0.2', '1.0.2', '>=1.0.0'), ...at('orders-v1.1.0', '1.1.0', '>=1.1.0') },
      { refs: ['1.0.2', 'orders-v1.1.0', 'other-v9.0.0'] }
    )
    const resolve = (over: Partial<DefaultPluginEntry>) =>
      resolveDefaultPlugin(entry(over), { openMirror: () => mirror, lsRemote: never })
    // No pin: the newest release of EITHER form, and never another plugin's tag.
    expect(resolve({ ref: null })).toMatchObject({ ok: true, version: '1.1.0', kit: '>=1.1.0' })
    // The per-plugin tag pinned as itself, or as its bare version.
    expect(resolve({ ref: 'orders-v1.1.0' })).toMatchObject({ version: '1.1.0' })
    expect(resolve({ ref: '1.1.0' })).toMatchObject({ version: '1.1.0' })
    // The last lockstep tag stays valid.
    expect(resolve({ ref: '1.0.2' })).toMatchObject({ ok: true, version: '1.0.2' })
  })

  it('refuses a pin the repository does not have, naming the ref', () => {
    const resolved = resolveDefaultPlugin(entry({ ref: '9.9.9' }), {
      openMirror: () => fakeMirror({}, { refs: ['1.0.2'] }),
      lsRemote: never,
    })
    expect(resolved.ok).toBe(false)
    expect(resolved.reason).toMatch(/no '9\.9\.9' in that repository/)
  })

  it('falls back to the installed surface when the ref carries no manifest', () => {
    // An older plugin release may predate the file; that is a missing answer, not a broken plugin.
    const resolved = resolveDefaultPlugin(entry(), {
      manifest: withInstalled('>=1.0.0'),
      openMirror: () => fakeMirror({}),
      lsRemote: never,
    })
    expect(resolved).toEqual({ ok: true, kit: '>=1.0.0', minKit: null, version: '0.9.0' })
  })

  it('refuses a manifest that is not JSON — that IS a broken plugin', () => {
    const resolved = resolveDefaultPlugin(entry(), {
      openMirror: () => fakeMirror({ [PACKAGE_MANIFEST]: '{ not json' }),
      lsRemote: never,
    })
    expect(resolved.ok).toBe(false)
    expect(resolved.reason).toMatch(/is not valid JSON/)
  })

  it('degrades to ls-remote plus the installed surface when the mirror cannot be opened', () => {
    // Offline, or a repository this machine cannot reach: prove the ref, report what is recorded.
    const unreachable = () => {
      throw Object.assign(new Error('cannot clone'), { exitCode: 3 })
    }
    expect(
      resolveDefaultPlugin(entry(), {
        manifest: withInstalled('>=1.0.0'),
        openMirror: unreachable,
        lsRemote: () => true,
      })
    ).toEqual({ ok: true, kit: '>=1.0.0', minKit: null, version: '0.9.0' })
    // With nothing installed either, the floor is honestly unknown — and the CALLER reports that.
    expect(
      resolveDefaultPlugin(entry(), {
        manifest: null,
        openMirror: unreachable,
        lsRemote: () => true,
      })
    ).toEqual({ ok: true, kit: null, minKit: null, version: null })
    expect(
      resolveDefaultPlugin(entry(), { openMirror: unreachable, lsRemote: () => false }).ok
    ).toBe(false)
  })
})

describe('releaseContext', () => {
  it('agrees with the manifest about which repository this is', () => {
    // A kit-only suite (`tests/kit-only/`, never in a copy), so the answer here is always 'kit';
    // an APP is refused below, over a fixture.
    const { isKit } = readManifest()
    expect(isKit).toBe(true)
    expect(releaseContext().kind).toBe('kit')
  })

  it('is "unknown" where there is neither manifest', () => {
    expect(releaseContext('/').kind).toBe('unknown')
  })
})

/**
 * The three repository SHAPES a release can be cut in (D31). The first two must behave exactly as
 * they did before `--plugin` existed, which is what most of these assertions are for; the third is
 * the plugin monorepo `rocketflare-plugins`, whose manifests live in subdirectories and which has
 * none at its root.
 */
describe('releaseContext across repository shapes', () => {
  const scratch: string[] = []
  afterAll(() => {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  })

  const repo = (files: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), 'rf-release-'))
    scratch.push(root)
    for (const [rel, body] of Object.entries(files)) {
      const file = join(root, rel)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body)
    }
    return root
  }

  const pkg = (version = '1.0.0') => `{\n  "name": "x",\n  "version": "${version}"\n}\n`
  const pluginManifest = (id: string, version = '1.0.0') =>
    `{\n  "id": "${id}",\n  "version": "${version}",\n  "requires": {\n    "kit": ">=0.6.1 <1.0.0",\n    "pluginApi": "1"\n  }\n}\n`

  it('the KIT stamps the root package.json and the kit.version, unchanged', () => {
    const root = repo({
      'package.json': pkg(),
      [MANIFEST_FILE]: `{\n  "kit": {\n    "version": "0.6.1"\n  },\n  "app": null,\n  "surfaces": []\n}\n`,
    })
    const ctx = releaseContext(root)
    expect(ctx.kind).toBe('kit')
    expect(ctx.notesDir).toBe('docs/upgrades')
    expect(ctx.changelog).toBe('CHANGELOG.md')
    expect(ctx.versionFiles?.map(v => v.file)).toEqual(['package.json', MANIFEST_FILE])
    expect(ctx.versionFiles?.map(v => v.label)).toEqual(['version', 'kit.version'])
  })

  it('the KIT also stamps each package its release manifest lists, and the vendored plugin’s version', () => {
    const root = repo({
      'package.json': pkg('0.6.1'),
      [MANIFEST_FILE]: `{\n  "kit": {\n    "version": "0.6.1"\n  },\n  "app": null,\n  "surfaces": [\n    {\n      "id": "demo",\n      "source": {\n        "repo": "x",\n        "version": "0.6.1"\n      }\n    }\n  ]\n}\n`,
      'packages/kit-tools/release.json': JSON.stringify({
        format: 1,
        hash: 'sha256',
        packages: {
          'kit-core': { files: { 'package.json': 'a'.repeat(64) } },
          'plugin-demo': { files: { 'package.json': 'b'.repeat(64) } },
        },
      }),
      'packages/kit-core/package.json': pkg('0.6.1'),
      'packages/plugin-demo/package.json': pkg('0.6.1'),
      'packages/plugin-demo/plugin.json': pluginManifest('demo', '0.6.1'),
      // Not the kit's: an app's own package is never stamped.
      'packages/plugin-other/package.json': pkg('3.0.0'),
    })
    const ctx = releaseContext(root)
    expect(ctx.versionFiles?.map(v => `${v.file} ${v.label}`)).toEqual([
      'package.json version',
      `${MANIFEST_FILE} kit.version`,
      'packages/kit-core/package.json version',
      'packages/plugin-demo/package.json version',
      'packages/plugin-demo/plugin.json version',
      `${MANIFEST_FILE} surfaces.demo.source.version`,
    ])
    let text = readFileSync(join(root, MANIFEST_FILE), 'utf8')
    for (const v of ctx.versionFiles ?? []) {
      if (v.file === MANIFEST_FILE) text = text.replace(v.pattern, '$1"0.7.0"')
    }
    expect(JSON.parse(text)).toMatchObject({
      kit: { version: '0.7.0' },
      surfaces: [{ id: 'demo', source: { version: '0.7.0' } }],
    })
  })

  it('an APP is refused, whatever else is in it', () => {
    const root = repo({
      'package.json': pkg(),
      [MANIFEST_FILE]: `{\n  "kit": {},\n  "app": { "slug": "acme" },\n  "surfaces": []\n}\n`,
    })
    expect(releaseContext(root).kind).toBe('app')
  })

  it('a SINGLE-plugin repository stamps its manifest then its package.json, unchanged', () => {
    const root = repo({
      'package.json': pkg(),
      [PLUGIN_MANIFEST]: pluginManifest('orders'),
    })
    const ctx = releaseContext(root)
    expect(ctx).toMatchObject({ kind: 'plugin', id: 'orders', notesDir: 'docs/upgrades' })
    expect(ctx.changelog).toBe('CHANGELOG.md')
    expect(ctx.versionFiles?.map(v => v.file)).toEqual([PLUGIN_MANIFEST, 'package.json'])
  })

  describe('a plugin MONOREPO', () => {
    const monorepo = () =>
      repo({
        'package.json': pkg('1.0.2'),
        'CHANGELOG.md': '# Changelog\n\n## Before this repository existed\n',
        [`plugins/analytics/${PLUGIN_MANIFEST}`]: pluginManifest('analytics', '1.0.2'),
        [`plugins/billing/${PLUGIN_MANIFEST}`]: pluginManifest('billing', '1.0.2'),
        // A plugin mirrors the host tree, so its own subdirectories must never be descended into.
        'plugins/analytics/apps/web/src/plugins/analytics/index.ts': 'export {}\n',
        'node_modules/rubbish/rocketflare-plugin.json': '{ "id": "nope" }\n',
      })

    it('is "unknown" at the root — which is the bug --plugin exists to fix', () => {
      expect(releaseContext(monorepo()).kind).toBe('unknown')
    })

    it('resolves against the named subdirectory, with repo-root-relative paths', () => {
      const root = monorepo()
      const ctx = releaseContext(join(root, 'plugins/analytics'), { repoRoot: root })
      expect(ctx).toMatchObject({ kind: 'plugin', id: 'analytics' })
      expect(ctx.notesDir).toBe('plugins/analytics/docs/upgrades')
      // The CHANGELOG is the REPOSITORY's — one index for one lockstep version.
      expect(ctx.changelog).toBe('CHANGELOG.md')
    })

    it('stamps EVERY plugin manifest plus the root package.json (lockstep)', () => {
      // Not cosmetic: `pnpm plugin check` compares an installed surface's recorded version against
      // the anchor manifest, so a manifest left behind makes every install of that plugin report a
      // mismatch. Releasing `analytics` therefore stamps `billing` too.
      const root = monorepo()
      const ctx = releaseContext(join(root, 'plugins/analytics'), { repoRoot: root })
      expect(ctx.versionFiles?.map(v => v.file)).toEqual([
        `plugins/analytics/${PLUGIN_MANIFEST}`,
        `plugins/billing/${PLUGIN_MANIFEST}`,
        'package.json',
      ])
    })

    it('stamps a plugin PACKAGE: its plugin.json and the package.json beside it', () => {
      const root = repo({
        'package.json': pkg(),
        'CHANGELOG.md': '# Changelog\n',
        [`plugins/analytics/${PACKAGE_MANIFEST}`]: pluginManifest('analytics', '1.0.2'),
        'plugins/analytics/package.json': pkg(),
        [`plugins/billing/${PACKAGE_MANIFEST}`]: pluginManifest('billing', '1.0.2'),
        'plugins/billing/package.json': pkg(),
      })
      const ctx = releaseContext(join(root, 'plugins/analytics'), { repoRoot: root })
      expect(ctx).toMatchObject({ kind: 'plugin', id: 'analytics' })
      expect(ctx.versionFiles?.map(v => v.file)).toEqual([
        `plugins/analytics/${PACKAGE_MANIFEST}`,
        'plugins/analytics/package.json',
        `plugins/billing/${PACKAGE_MANIFEST}`,
        'plugins/billing/package.json',
        'package.json',
      ])
    })

    it('leaves requires.pluginApi alone — a different question from which release shipped it', () => {
      const root = monorepo()
      const ctx = releaseContext(join(root, 'plugins/billing'), { repoRoot: root })
      const { pattern } = ctx.versionFiles?.find(v => v.file.includes('billing')) ?? {}
      const stamped = pluginManifest('billing', '1.0.2').replace(pattern as RegExp, '$1"2.0.0"')
      expect(stamped).toContain('"version": "2.0.0"')
      expect(stamped).toContain('"pluginApi": "1"')
    })
  })
})

describe('the changelog section a release prepends', () => {
  it('renders one entry exactly as it always has', () => {
    expect(
      changelogSection('0.7.0', '2026-09-18', [{ summary: 'A thing.', note: 'd/0.7.0.md' }])
    ).toBe('## 0.7.0 — 2026-09-18\n\nA thing.\n[Porting note](d/0.7.0.md).\n\n')
  })

  it('names each plugin once a release covers more than one', () => {
    const section = changelogSection('2.0.0', '2026-09-18', [
      { id: 'analytics', summary: 'A.', note: 'plugins/analytics/docs/upgrades/2.0.0.md' },
      { id: 'billing', summary: 'B.', note: 'plugins/billing/docs/upgrades/2.0.0.md' },
    ])
    expect(section).toContain('**analytics** — A.')
    expect(section).toContain('**billing** — B.')
  })

  it('goes above the newest section, or at the end when there are none', () => {
    expect(prependChangelogSection('# C\n\n## 0.6.0 — x\n', '## 0.7.0 — y\n\n')).toBe(
      '# C\n\n## 0.7.0 — y\n\n## 0.6.0 — x\n'
    )
    expect(prependChangelogSection('# C\n', '## 0.7.0\n')).toBe('# C\n\n## 0.7.0\n')
  })
})

describe('behaviourFiles scoped to a subdirectory', () => {
  const changed = [
    'plugins/analytics/apps/web/src/plugins/analytics/index.ts',
    'plugins/analytics/docs/upgrades/unreleased.md',
    'plugins/billing/packages/shared/src/plugins/billing/index.ts',
    'apps/web/src/api/index.ts',
    'README.md',
  ]

  it('is unchanged with no scope — the kit and a single-plugin repository', () => {
    expect(behaviourFiles(changed)).toEqual(['apps/web/src/api/index.ts'])
  })

  it("finds a plugin monorepo's source, which the bare predicate cannot see", () => {
    // Without this the gate passes silently on every change, which looks exactly like success.
    expect(behaviourFiles(changed, { within: 'plugins/analytics' })).toEqual([
      'plugins/analytics/apps/web/src/plugins/analytics/index.ts',
    ])
    expect(behaviourFiles(changed, { within: 'plugins/billing/' })).toEqual([
      'plugins/billing/packages/shared/src/plugins/billing/index.ts',
    ])
    // Markdown is still exempt, and the answer is still repo-root-relative.
    expect(behaviourFiles(changed, { within: 'plugins/analytics' })).not.toContain(
      'plugins/analytics/docs/upgrades/unreleased.md'
    )
  })
})

describe('the security audit cadence warning', () => {
  it('picks out auth, tenancy, the identity and plugin seams and AI tool binding', () => {
    // Kit files by package and subpath: the list follows the packages when they move.
    const sensitive = [
      kitFile('kit-core/identity/sessions/internal/sessions'),
      kitFile('kit-core/identity/providers/oidc'),
      'apps/web/src/api/routes/auth/magic-link.ts',
      kitFile('kit-core/http/middleware/auth'),
      kitFile('kit-core/permissions/internal/abilities'),
      kitFile('kit-core/db/internal/tenant-scope'),
      kitFile('kit-core/db/internal/rls'),
      kitFile('kit-sdk/identity'),
      kitFile('kit-sdk/plugin-types'),
      kitFile('kit-ai/knowledge/tools/search-knowledge'),
      kitFile('kit-ai/tool-loop/agent-loop'),
    ]
    const ordinary = [
      'apps/web/src/ui/pages/chat/ChatPage.tsx',
      'apps/web/src/api/routes/files.ts',
      'apps/web/src/plugins/example-feature/server.ts',
      kitFile('kit-sdk/email'),
      'docs/CONCEPTS.md',
      'apps/web/tests/api/auth.test.ts',
    ]
    expect(auditCadencePaths([...ordinary, ...sensitive])).toEqual(sensitive)
    expect(auditCadencePaths([])).toEqual([])
    expect(auditCadencePaths(null)).toEqual([])
  })

  it('every glob still matches a file in the kit, so a move cannot silently empty it', () => {
    const tracked = execFileSync('git', ['ls-files'], {
      cwd: join(__dirname, '../../../..'),
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
    for (const glob of auditCadenceGlobs()) {
      expect(auditCadencePaths(tracked, [glob]).length, glob).toBeGreaterThan(0)
    }
  })

  it('warns with the diff-scoped command, and says nothing when nothing matched', () => {
    expect(auditCadenceWarning([], '1.0.0')).toEqual([])
    const lines = auditCadenceWarning(['apps/web/src/api/auth/sessions.ts'], '1.0.0').join('\n')
    expect(lines).toMatch(/^⚠ WARNING: 1 change/)
    expect(lines).toContain('/rf-security standard 1.0.0..HEAD')
    expect(lines).toContain('not a gate')
    const many = Array.from({ length: 10 }, (_, i) => `apps/web/src/api/auth/f${i}.ts`)
    expect(auditCadenceWarning(many, '1.0.0').join('\n')).toContain('… and 2 more')
  })
})
