/**
 * `kit:verify` over this checkout (`packages/kit-tools/src/upgrade/verify-lib.mjs`): every sealed
 * file of every kit package is checked. A claim about the kit's own tree, split from the package
 * test `packages/kit-tools/tests/config/verify.test.ts`, which proves the check over small trees.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELEASE_MANIFEST } from '../../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { verifyTree } from '../../../../../packages/kit-tools/src/upgrade/verify-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')

describe('over this checkout', () => {
  // No wall-clock bound: the check is one listing and one read of each file, in process (no
  // per-file git call), and its time is the machine's load, not the code's (testing.md, "Time
  // limits scale with the target, never per test"). The report still carries `ms` for the reader.
  it('checks every sealed file of every kit package', () => {
    const report = verifyTree(REPO_ROOT)
    // A floor, so a listing that lost the packages cannot pass by checking nothing: every file of
    // each kit package, as the release lists it plus the files the app added less those it removed.
    const reports = report.packages ?? []
    expect(report.checked?.files).toBe(reports.reduce((n, p) => n + p.files, 0))
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, RELEASE_MANIFEST), 'utf8'))
    const shipped = manifest.packages as Record<string, { files: Record<string, string> }>
    let kitFiles = 0
    for (const [id, p] of Object.entries(shipped)) {
      const own = reports.find(r => r.id === id)
      if (!own || own.state === 'missing') continue
      const count = (kind: string) => own.differences.filter(d => d.kind === kind).length
      const expected = Object.keys(p.files).length + count('added') - count('removed')
      expect(own.files, id).toBe(expected)
      kitFiles += expected
    }
    expect(kitFiles).toBeGreaterThan(1000)
    expect(report.ms).toEqual(expect.any(Number))
  })
})
