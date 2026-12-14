/**
 * `.rocketflare.json` is what lets a copy of the kit absorb later kit releases: it records where
 * the copy came from, and it classifies every file the kit ships. `scripts/upgrade.mjs` uses that
 * classification to decide, per file, whether a kit change may be applied — and the one outcome
 * that breaks somebody's app is recreating a surface they deleted.
 *
 * So the manifest has to stay true as the kit grows. That every tracked file is classified is a
 * kit-only claim (`tests/kit-only/kit-manifest.test.ts`): a copy's own new files never appear in a
 * kit diff.
 *
 * Everything here is true of ANY manifest, the kit's and an app's alike, read from this checkout.
 * The claims that hold only of the KIT (its disk state, its version pin, the tooling it ships) are
 * in `tests/kit-only/kit-manifest.test.ts` (`docs/CONCEPTS.md` §13).
 *
 * Kit-only: moved whole from kit-tools' package test
 * (`packages/kit-tools/tests/config/checkout-manifest.test.ts`), which runs over the fixture app:
 * every claim reads this checkout, and the one temporary-tree case proves this file's own
 * `undeclaredPlugins` helper. The rename deletes it, so kit.yml's `renamed` job puts it back as
 * one of the copy's config tests (`tests/config/kit-tools/`) and its gate runs it there: the
 * copy's side of each claim ("not in this copy") is proved nowhere else.
 *
 * The `config` project: no database, no filesystem beyond `git ls-files` and a fixture directory.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { RESERVED_PLUGIN_IDS } from '@rocketflare/kit-testkit/fixtures/plugins'
import { describe, expect, it } from 'vitest'
import { planTests } from '../../../../../packages/kit-tools/src/gate/internal/test-plan.mjs'
import { recipeProblems } from '../../../../../packages/kit-tools/src/plugins/internal/examples-lib.mjs'
import { readManifest } from '../../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import { isKitRepository } from '../../../../../packages/kit-tools/src/repository/kit-repository.mjs'
import { listPackages } from '../../../../../packages/kit-tools/src/repository/source-roots.mjs'
import { KIT } from '../../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import type { Manifest } from '../../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import {
  classifyPath,
  commandNamesKitOnly,
  KIT_ONLY_PROJECT,
  kitOnlyGlobs,
  matchesAny,
} from '../../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'

/** The checkout's committed manifest; its shape is the lib's contract. */
const committed = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../../../../.rocketflare.json'), 'utf8')
) as Manifest

/**
 * What the tooling actually sees: the committed manifest with the git-ignored
 * `.rocketflare.local.json` sidecar folded in. In the kit that is where a plugin installed
 * with `--local` is recorded, so a developer with one installed must not fail this suite — and its
 * files must still be classified, which the kit-only coverage check (`tests/kit-only`) proves.
 */
const manifest = (readManifest().manifest ?? committed) as Manifest
const { isKit } = readManifest()

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
// Tracked AND untracked-but-not-ignored — the same file set `packages/kit-tools/bin/rename.mjs` walks. A new file
// that nobody has classified yet should fail this suite before it is committed, not after.
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  // `git ls-files` reads the INDEX, so a file deleted on disk and not yet staged is still listed.
  // `pnpm plugin remove --apply` deletes a plugin's files and the gate runs BEFORE any `git add`,
  // so without this filter the scan dies with ENOENT on a file the tool correctly removed.
  .filter(f => existsSync(path.join(REPO_ROOT, f)))

/**
 * The installed plugins no plugin surface declares: each directory of `apps/web/src/plugins/`
 * (`plugins/api/**` is the host's plugin API, not a plugin — the same reserved set that stops
 * anybody taking `api` as an id) and each workspace package `packages/plugin-<id>/`.
 */
function undeclaredPlugins(root: string, m: Manifest): string[] {
  const dir = path.join(root, 'apps/web/src/plugins')
  const inApp = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .filter(e => !RESERVED_PLUGIN_IDS.has(e.name))
        .map(e => e.name)
    : []
  const asPackages = listPackages(root, { kinds: ['plugin'] }).map(p => p.id)
  const declared = new Set(m.surfaces.filter(s => s.kind === 'plugin').map(s => s.id))
  return [...inApp, ...asPackages].filter(id => !declared.has(id)).sort()
}

describe('.rocketflare.json', () => {
  it('names the KIT, in the kit and in every copy', () => {
    // The rename leaves this file alone by design, so the provenance is the same string everywhere
    // — which is what `kit:upgrade` descends from.
    expect(committed.kit.name).toBe(KIT.slug)
    // The kit names its GitHub repository. A copy fetches releases from whatever `kit.repo` names:
    // the kit's URL as born, or an organisation's own mirror of it.
    if (isKitRepository(committed))
      expect(committed.kit.repo).toMatch(/^https:\/\/github\.com\/.+\.git$/)
    else expect(committed.kit.repo).toMatch(/\S/)
    // …and the two readers agree about which checkout this is, whichever it is.
    expect(isKit).toBe(isKitRepository(committed))
    expect(isKitRepository(REPO_ROOT)).toBe(isKit)
  })
})

describe('surfaces', () => {
  // Whether each anchor, path and registry is still on disk is a KIT-only claim
  // (`tests/kit-only/`): a copy DELETES surfaces on purpose and the entries stay behind —
  // `absentSurfaces` and the `existsSync` anchor rule exist for exactly that state. Uniqueness and
  // shape are about the manifest and hold everywhere.
  it('ids are unique and kinds are known', () => {
    const ids = manifest.surfaces.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of manifest.surfaces)
      expect(['example', 'optional-feature', 'plugin']).toContain(s.kind)
  })

  it('every removal recipe is well formed (`pnpm examples`)', () => {
    for (const s of manifest.surfaces) expect(recipeProblems(s), s.id).toEqual([])
  })

  it('every plugin surface says where it came from', () => {
    // `source.repo` is never null. An installed plugin whose origin is unknown cannot be
    // upgraded, cannot be checked against its `requires.kit` range, and cannot be re-fetched — so
    // it would be a directory nobody can maintain, recorded as though somebody could.
    for (const s of manifest.surfaces.filter(x => x.kind === 'plugin')) {
      expect(s.source?.repo, `${s.id} source.repo`).toBeTruthy()
      // In the app's plugin tree, or a plugin built as a workspace package (`packages/plugin-<id>/`).
      expect(s.anchor, `${s.id} anchor`).toMatch(
        /^(?:apps\/web\/src\/plugins\/[^/]+\/|packages\/plugin-[^/]+\/)/
      )
    }
  })

  it('every installed plugin directory is a declared surface', () => {
    // The manifest is what `kit:upgrade` reads to leave a plugin's bytes alone. A plugin on disk
    // that no surface claims would be treated as core and rewritten by the next kit release.
    expect(
      undeclaredPlugins(REPO_ROOT, manifest),
      'run `pnpm plugin add` rather than copying a plugin in by hand'
    ).toEqual([])
  })

  it('counts a plugin built as a workspace package (packages/plugin-*) as installed', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'kit-manifest-'))
    try {
      for (const dir of [
        'apps/web/src/plugins/api',
        'apps/web/src/plugins/notes',
        'packages/plugin-orders/src',
      ]) {
        mkdirSync(path.join(root, dir), { recursive: true })
      }
      const declared = (...ids: string[]) =>
        ({ surfaces: ids.map(id => ({ id, kind: 'plugin' })) }) as unknown as Manifest
      expect(undeclaredPlugins(root, declared('notes'))).toEqual(['orders'])
      expect(undeclaredPlugins(root, declared('notes', 'orders'))).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the files the rename never translates', () => {
  it('never translate a file the rename itself refuses to touch', async () => {
    // Such a file is untranslated in an adopted tree. Porting it TRANSLATED would apply a patch
    // whose context cannot match — a silent, guaranteed conflict.
    const { EXCLUDED_PATHS, EXCLUDED_PREFIXES } = await import(
      '../../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
    )
    const excluded = [
      // Only entries that still exist: the list keeps a couple of paths from older layouts so an
      // older copy is renamed correctly, and a file the kit no longer ships never appears in a diff.
      ...EXCLUDED_PATHS.filter(p => tracked.includes(p)),
      ...EXCLUDED_PREFIXES.map(prefix => tracked.find(f => f.startsWith(prefix))).filter(Boolean),
    ] as string[]
    expect(excluded.length).toBeGreaterThan(5)
    for (const p of excluded) {
      const c = classifyPath(p, { manifest, existsLocally: true, change: 'modified' })
      expect(c.translate, `${p} must not be translated`).toBe(false)
    }
  })
})

/**
 * The kit's own tests (`kitOnly`, `docs/CONCEPTS.md` §13) are in the kit and in NOTHING made from
 * it. One assertion that means something in both places: in the kit they exist and the gate runs
 * them; in a copy there is not one file and not one script left that names them. A copy that
 * carries one — an upgrade that slipped it in, a hand copy — fails here, in its own gate, before
 * a kit-only assertion (the root version IS the kit's, say) can fail it for the wrong reason.
 */
describe('kit-only tests', () => {
  // The kit's lists (`packages/kit-tools/kit.json`), as every tool reads them.
  const globs = kitOnlyGlobs(manifest)
  const present = tracked.filter(f => matchesAny(f, globs))
  const webPackage = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'apps/web/package.json'), 'utf8')
  ) as { scripts?: Record<string, string> }
  // A script names it as a vitest project or as a `pnpm test` suite (`test.mjs kit-only`).
  const flag = new RegExp(`(--project[ =]|test\\.mjs )${KIT_ONLY_PROJECT}(?![\\w-])`)
  const scripted = Object.values(webPackage.scripts ?? {}).some(command => flag.test(command))
  // The gate runs it when the plan does: `pnpm test` adds the project while the directory exists.
  // Plugin CI (`plugin-ci.yml`) `git rm`s the directory from a kit checkout to gate a plugin as a
  // copy would, so in the kit the plan follows the directory, not the manifest.
  const kitOnlyDir = existsSync(path.join(REPO_ROOT, 'apps/web/tests/kit-only'))
  const plan = planTests({}, { kitOnly: kitOnlyDir })
  const planned = !('error' in plan) && plan.steps.some(s => s.command.includes(KIT_ONLY_PROJECT))

  it(isKit ? 'exist in the kit' : 'are not in this copy', () => {
    expect(present.length > 0, present.join(', ') || 'no kit-only file').toBe(isKit)
  })

  it(isKit ? 'are run by the kit’s gate' : 'are not wired into this copy’s gate', () => {
    expect(planned, `${KIT_ONLY_PROJECT} in the pnpm test plan`).toBe(isKit && kitOnlyDir)
    expect(scripted, `a script naming ${KIT_ONLY_PROJECT} in apps/web/package.json`).toBe(isKit)
  })

  // The maintainer scripts are kit-only too, and so is what calls them: a root package.json script
  // (`kit:release`) and the Claude Code hooks (the porting-note and release-site nudges).
  const rootPackage = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>
  }
  const settingsFile = path.join(REPO_ROOT, '.claude/settings.json')
  const hookCommands: string[] = existsSync(settingsFile)
    ? Object.values(
        (
          JSON.parse(readFileSync(settingsFile, 'utf8')) as {
            hooks?: Record<string, { hooks?: { command?: string }[] }[]>
          }
        ).hooks ?? {}
      ).flatMap(groups => groups.flatMap(g => (g.hooks ?? []).map(h => h.command ?? '')))
    : []
  const callers = [
    ...Object.values(rootPackage.scripts ?? {}),
    ...Object.values(webPackage.scripts ?? {}),
    ...hookCommands,
  ].filter(command => commandNamesKitOnly(command, globs))

  it(
    isKit ? 'are called by the kit’s scripts and hooks' : 'are called by nothing in this copy',
    () => {
      expect(callers.length > 0, callers.join(', ') || 'no script or hook names one').toBe(isKit)
    }
  )
})
