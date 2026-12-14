/**
 * The driver seam over the app's sources: raw results, error codes and session state read only in
 * driver-agnostic ways (`rows()`, `affected()`, `pgErrorCode()`, a transaction), so a read that
 * holds under postgres.js does not break under Neon. The scanner and its rules are kit-tools'
 * (`checks/driver-results`, tested in `packages/kit-tools/tests/config/driver-results.test.ts`);
 * the driver suites (`../driver/`) are the seam's other half.
 *
 * A kit check (the always tier), harm only where the app runs more than one driver (each toml's
 * `DATABASE_DRIVER` and the suite's, kit-tools' `driverSeam`): there it fails; an app on one driver
 * gets a `⚠ [kit-check] driver-results` line per finding. The kit fails on it.
 */
import path from 'node:path'
import {
  driverSeamFindings,
  driverSeamScannedFiles,
  executeCalls,
} from '@rocketflare/kit-tools/checks/driver-results'
import { driverSeam } from '@rocketflare/kit-tools/gate/test-tiers'
import { describe, expect, it } from 'vitest'
import { sourceFiles, unscannedRoots, WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(sourceFiles().length, process.env)

describe('driver-specific code (the driver seam)', () => {
  it(
    'src/ reads raw results, error codes and session state only in driver-agnostic ways',
    () => {
      const findings = driverSeamFindings(sourceFiles(), WEB_ROOT).map(
        f => `${f.file}:${f.line} ${f.message}`
      )
      const seam = driverSeam(REPO_ROOT)
      if (seam.severity === 'warn') {
        for (const f of findings) process.stderr.write(`⚠ [kit-check] driver-results: ${f}\n`)
        return
      }
      expect(findings, `the app runs ${seam.drivers.join(' and ')}`).toEqual([])
    },
    SCAN
  )

  it(
    'reads every source root, the kit packages with it, and the raw results they take',
    () => {
      // A scan that lost a package after a move would pass with its queries out of sight.
      const scanned = driverSeamScannedFiles(sourceFiles(), WEB_ROOT)
      expect(unscannedRoots([...scanned, '../../packages/kit-tools/src/'])).toEqual([])
      // Raw `execute()` results outside the client: kit-core's own queries take some.
      const sites = scanned.flatMap(rel => executeCalls(rel, WEB_ROOT))
      expect(sites.some(f => f.startsWith('../../packages/kit-'))).toBe(true)
    },
    SCAN
  )
})
