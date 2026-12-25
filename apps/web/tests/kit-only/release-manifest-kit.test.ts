/**
 * The kit's own release manifest, `packages/kit-tools/release.json`, against this checkout: it is
 * what `pnpm kit:manifest` would write now, `kit:verify` finds the tree clean against it, and the
 * rename touches no file it covers, so a copy's first `kit:verify` is green (`kit.yml`'s renamed
 * job runs that end to end). Kit-only: it pins the kit's exact makeup and its maintainer tooling.
 */
import { describe, expect, it } from 'vitest'
import { readKitLists } from '../../../../packages/kit-tools/src/repository/internal/kit-lists.mjs'
import {
  isExcluded,
  SEALED_PACKAGE_PATH,
} from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  kitOnlyGlobs,
  matchesAny,
} from '../../../../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import {
  listSealedFiles,
  RELEASE_MANIFEST,
  scaffoldFiles,
} from '../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { renderReport, verifyTree } from '../../../../packages/kit-tools/src/upgrade/verify-lib.mjs'
import { releaseManifestState } from '../../../../scripts/kit-manifest.mjs'
import { ADDED_PLUGINS } from './added-plugins'

const REPO_ROOT = new URL('../../../..', import.meta.url).pathname

describe('the release manifest of this checkout', () => {
  it('is what pnpm kit:manifest writes now', () => {
    expect(releaseManifestState(REPO_ROOT).fresh, `run pnpm kit:manifest`).toBe(true)
  })

  it('kit:verify finds the fifteen sealed packages (fourteen kit packages and the example plugin) clean against it', () => {
    const report = verifyTree(REPO_ROOT)
    expect(report.mode).toBe('kit')
    expect(report.status, renderReport(report)).toBe('clean')
    // Plus each plugin package kit.yml's plugins job installs, checked against its own release.
    expect(report.checked?.packages).toBe(15 + ADDED_PLUGINS.size)
  })
})

describe('the rename and the sealed packages', () => {
  const { packages } = listSealedFiles(REPO_ROOT)
  const sealed = Object.entries(packages).flatMap(([id, files]) =>
    files.map(f => `packages/${id}/${f}`)
  )

  it('excludes every sealed file, so a renamed copy holds the release’s bytes', () => {
    expect(sealed.length).toBeGreaterThan(1000)
    expect(sealed.filter(f => !isExcluded(f))).toEqual([])
    expect(isExcluded(RELEASE_MANIFEST)).toBe(true)
  })

  it('deletes none of them, so a new app’s first kit:verify has no difference', () => {
    const deletes = kitOnlyGlobs(readKitLists(REPO_ROOT))
    expect(matchesAny('CONTRIBUTING.md', deletes)).toBe(true)
    expect(sealed.filter(f => matchesAny(f, deletes))).toEqual([])
  })

  it('still renames the app’s own packages, and the scaffold is everything else', () => {
    for (const f of ['packages/shared/package.json', 'apps/web/package.json']) {
      expect(SEALED_PACKAGE_PATH.test(f), f).toBe(false)
    }
    const scaffold = scaffoldFiles(REPO_ROOT)
    expect(scaffold.some(f => SEALED_PACKAGE_PATH.test(f))).toBe(false)
    expect(scaffold).toContain('apps/web/src/app.ts')
  })
})
