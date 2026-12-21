/**
 * What `.rocketflare.json` claims about the KIT itself — a kit-only suite (`docs/CONCEPTS.md` §13):
 * `packages/kit-tools/bin/rename.mjs` deletes this directory when a copy is born, because every claim here is
 * false in a copy on purpose. A copy deletes surfaces (that IS the design — `absentSurfaces`, the
 * `existsSync` anchor rule), and its root `package.json` version is its own release, not the kit
 * release it came from. What is true of ANY manifest is in kit-tools' `checkout-manifest.test.ts`,
 * which travels.
 *
 * The `kit-only` project: no database; it reads only the kit's own tracked files.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import rawManifest from '../../../../.rocketflare.json'
import root from '../../../../package.json'
import kitLists from '../../../../packages/kit-tools/kit.json'
import {
  EXAMPLES_DIR,
  exampleRootOf,
} from '../../../../packages/kit-tools/src/plugins/examples-copy.mjs'
import { isCopied } from '../../../../packages/kit-tools/src/plugins/internal/examples-lib.mjs'
import {
  KIT_LIST_KEYS,
  KIT_LISTS_FILE,
} from '../../../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import { readManifest } from '../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import { isKitRepository } from '../../../../packages/kit-tools/src/repository/kit-repository.mjs'
import type { Manifest } from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts'
import {
  absentSurfaces,
  classifyPath,
  KIT_ONLY_PATHS,
  kitOnlyGlobs,
  matchesAny,
  stripKitOnlyHooks,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'

// A JSON import widens every literal to `string`; the manifest's shape is the lib's contract.
const committed = rawManifest as unknown as Manifest
// The kit's lists (`packages/kit-tools/kit.json`): `kitOnly`, `core`, the kit's surfaces…
const lists = kitLists as unknown as Manifest
// The committed manifest with the git-ignored sidecar folded in (D31) — what the tooling sees.
const manifest = (readManifest().manifest ?? committed) as Manifest

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(f => existsSync(path.join(REPO_ROOT, f)))

describe('.rocketflare.json in the kit', () => {
  it('is the kit, not an app (the `app` block is what a copy gets)', () => {
    expect(isKitRepository(committed)).toBe(true)
    expect(readManifest().isKit).toBe(true)
  })

  it('carries the two prose keys that stop it being deleted as cruft', () => {
    expect(committed.$purpose).toMatch(/kit:upgrade/)
    expect(committed.$doNotDelete).toMatch(/kit:upgrade/)
  })

  it('pins a version that matches the root package.json', () => {
    // In an app the root version is the APP's release, while `kit.version` records the kit release
    // it last absorbed — different numbers on purpose, which is why this file is kit-only.
    expect(committed.kit.version).toBe(root.version)
  })
})

describe('the kit’s lists', () => {
  it(`are in ${KIT_LISTS_FILE}, and .rocketflare.json holds only the app's keys`, () => {
    for (const key of KIT_LIST_KEYS) {
      if (key !== 'surfaces') expect(committed, key).not.toHaveProperty(key)
      expect(committed, `$${key}`).not.toHaveProperty(`$${key}`)
      expect(lists, key).toHaveProperty(key)
    }
  })

  it('keep the installed plugins in .rocketflare.json and the kit’s own surfaces in kit.json', () => {
    // A plugin's record is the app's (the reference plugin a fresh copy carries included): `plugin
    // remove` deletes it there. An example or a feature is the kit's.
    expect(committed.surfaces.every(s => s.kind === 'plugin')).toBe(true)
    expect(lists.surfaces.some(s => s.kind === 'plugin')).toBe(false)
    expect(lists.surfaces.length).toBeGreaterThan(0)
  })
})

/**
 * An example `pnpm examples add` copies from `packages/kit-examples` (`copyFrom`) is not in the
 * kit's own app: its anchor and paths name where the copy lands, so they are checked against the
 * package's files as the copy places them.
 */
const copied = manifest.surfaces.filter(isCopied)
const inTheKit = manifest.surfaces.filter(s => !isCopied(s))
/** Where each of the package's files lands in an app, per example id. */
const landings = (id: string) =>
  tracked
    .filter(f => f.startsWith(`${EXAMPLES_DIR}/`))
    .map(f => exampleRootOf(f.slice(EXAMPLES_DIR.length + 1)))
    .filter(r => r?.id === id)
    .map(r => r?.destination as string)

describe('surfaces in the kit', () => {
  it('every anchor is a tracked FILE, and unique', () => {
    const anchors = new Set<string>()
    for (const s of inTheKit) {
      expect(tracked, `${s.id} anchor`).toContain(s.anchor)
      // Presence is `existsSync` on the anchor, so a directory would always read as present.
      expect(statSync(path.join(REPO_ROOT, s.anchor)).isFile(), `${s.id} anchor is a file`).toBe(
        true
      )
      expect(anchors.has(s.anchor), `${s.id} anchor is unique`).toBe(false)
      anchors.add(s.anchor)
    }
  })

  it('every example added from the package lands its anchor and every path it declares', () => {
    for (const s of copied) {
      const lands = landings(s.id)
      expect(lands, `${s.id} anchor`).toContain(s.anchor)
      for (const glob of s.paths)
        expect(
          lands.some(f => matchesAny(f, [glob])),
          `${s.id}: ${glob}`
        ).toBe(true)
    }
  })

  it('every declared path matches at least one tracked file', () => {
    for (const s of inTheKit) {
      for (const glob of s.paths) {
        expect(
          tracked.some(f => matchesAny(f, [glob])),
          `${s.id}: ${glob}`
        ).toBe(true)
      }
    }
  })

  it('every registry it names still exists', () => {
    for (const s of manifest.surfaces) {
      for (const ref of s.registries) {
        expect(tracked, `${s.id}: ${ref}`).toContain(ref.split('#')[0])
      }
    }
  })

  it('reports nothing absent in the kit itself but the examples it has not added', () => {
    expect(absentSurfaces(manifest, tracked)).toEqual(copied.map(s => s.id))
  })
})

describe('the kit-only list in the kit', () => {
  it('names files that exist, so a rename cannot silently empty it', () => {
    for (const glob of manifest.kitOnly ?? []) {
      expect(
        tracked.some(f => matchesAny(f, [glob])),
        glob
      ).toBe(true)
    }
  })

  it('keeps every porting note out of a copy: released, pending and the README', () => {
    // `kit:upgrade` reads the notes from the release it fetched, never from the app, so the rename
    // deletes them and an upgrade never ports one.
    for (const note of [
      'docs/upgrades/1.12.0.md',
      'docs/upgrades/README.md',
      'docs/upgrades/unreleased.md',
      'docs/upgrades/unreleased/x-y.md',
    ]) {
      expect(matchesAny(note, kitOnlyGlobs(lists)), note).toBe(true)
      expect(
        classifyPath(note, { manifest, change: 'added' }).class,
        `${note} is never ported`
      ).toBe('skipped-kit-only')
    }
  })

  it('declares the kit-only floor, so a copy made today inherits the whole list', () => {
    // `kit.json` is a kit-tools package file, so a copy's list is the one written here.
    for (const glob of KIT_ONLY_PATHS) expect(lists.kitOnly ?? []).toContain(glob)
    expect(new Set(kitOnlyGlobs(lists))).toEqual(new Set(lists.kitOnly))
  })
})

describe('the tooling the kit ships', () => {
  it('includes the release tooling and the 0.x hand-over refuser it promises', () => {
    for (const f of [
      'scripts/upgrade.mjs',
      'scripts/lib/replant.mjs',
      'packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs',
      'packages/kit-tools/src/upgrade/internal/upgrade-lib.d.mts',
      'packages/kit-tools/bin/release-check.mjs',
      'scripts/release.mjs',
      'docs/upgrades/README.md',
      'docs/upgrades/unreleased.md',
      'CHANGELOG.md',
    ]) {
      expect(existsSync(path.join(REPO_ROOT, f)), f).toBe(true)
    }
  })

  it('sends a copy nothing from scripts/: the refuser and its library are kit-only too', () => {
    // `scripts/` is the kit repository's own: the maintainer commands, and the refuser a 0.x
    // copy's upgrader reaches in the kit's history (in the fetched release, never in a copy). A
    // copy's `kit:upgrade` is kit-tools' own command.
    const globs = kitOnlyGlobs(lists)
    const shipped = tracked.filter(f => f.startsWith('scripts/') && !matchesAny(f, globs))
    expect(shipped.sort()).toEqual([])
    expect(root.scripts['kit:upgrade']).toBe('node packages/kit-tools/bin/upgrade.mjs')
  })

  it("strips exactly the maintainer hooks the kit's own settings name", () => {
    const own = readFileSync(path.join(REPO_ROOT, '.claude/settings.json'), 'utf8')
    const { text } = stripKitOnlyHooks(own, kitOnlyGlobs(lists))
    const commands = JSON.stringify(JSON.parse(text))
    expect(commands).not.toMatch(/nudge/)
    expect(commands).toContain('update-check.mjs')
  })
})

describe('the threat model (a surface the copy owns)', () => {
  // A copy rewrites its own threat model for its own product, so a later kit release may show
  // its diff but never patch it in, and never recreates one the copy deleted.
  it('is skipped once the copy deletes it', () => {
    const absent = absentSurfaces(
      manifest,
      tracked.filter(f => f !== 'docs/THREAT-MODEL.md')
    )
    expect(absent.filter(id => !copied.some(s => s.id === id))).toEqual(['threat-model'])
    const c = classifyPath('docs/THREAT-MODEL.md', { manifest, absent, change: 'modified' })
    expect(c.class).toBe('skipped-surface-absent')
  })
})

/**
 * The kit classifies every file it ships, so `kit:upgrade` knows what each one is in a copy. Add a
 * directory the manifest has never heard of and this fails until somebody says what it is. Kit-only:
 * a copy's own new files (`infra/`, `docs/guides/`) never appear in a kit diff, so an app owes the
 * manifest nothing for them.
 *
 * A copy runs this suite until the rename deletes it, and `/rf-start` commits the design
 * `/rf-design` writes before the rename: the app's own paths (its guidance, `guidance.app`, and its
 * design) are never the kit's to classify.
 */
const APP_OWN_GLOBS = [
  // `guidance.app`'s folders; its `CLAUDE.md` stubs are files the kit ships, classified above.
  ...(lists.guidance?.app ?? []).filter(g => g.endsWith('/**')),
  'docs/design/**',
]

describe('coverage', () => {
  it('classifies every tracked file', () => {
    const all = [
      // A plugin's seeded host files are the developer's, recorded beside its paths.
      ...manifest.surfaces.flatMap(s => [...s.paths, ...(s.hostFiles ?? [])]),
      ...kitOnlyGlobs(manifest),
      ...manifest.core,
      ...APP_OWN_GLOBS,
    ]
    const unclassified = tracked.filter(f => !matchesAny(f, all))
    expect(
      unclassified,
      'add these to a surface, kitOnly or core in packages/kit-tools/kit.json'
    ).toEqual([])
  })

  it("accepts the design /rf-start commits before the rename, and only the app's own folders", () => {
    expect(matchesAny('docs/design/01-destination.md', APP_OWN_GLOBS)).toBe(true)
    expect(matchesAny('docs/design/html/index.html', APP_OWN_GLOBS)).toBe(true)
    expect(matchesAny('docs/app/notes.md', APP_OWN_GLOBS)).toBe(true)
    expect(matchesAny('docs/guides/setup.md', APP_OWN_GLOBS)).toBe(false)
    expect(matchesAny('apps/web/src/api/CLAUDE.md', APP_OWN_GLOBS)).toBe(false)
  })

  it('places every file of a kit package in core, and none of a plugin package', () => {
    // A kit package is the kit's code moved out of `apps/web/src` (`packages/kit-tools/src/repository/source-roots.mjs`),
    // so a move keeps it ported. A plugin package is a surface's, recorded when it is installed.
    for (const f of [
      'packages/kit-core/src/db/client.ts',
      'packages/kit-ui/src/styles.css',
      'packages/kit-core/tsconfig.json',
    ]) {
      expect(matchesAny(f, manifest.core), f).toBe(true)
      expect(
        matchesAny(
          f,
          manifest.core.filter(g => g !== 'packages/kit-*/**')
        ),
        f
      ).toBe(false)
    }
    expect(matchesAny('packages/plugin-orders/src/index.ts', manifest.core)).toBe(false)
  })
})
