/**
 * No `process.env` and no Node-only API in code the Worker or the browser runs: the app's `src/`
 * and every workspace package's `src/` but the Node programs'. The scanner and its rules are
 * kit-tools' (`checks/node-apis`, tested in `packages/kit-tools/tests/config/node-apis.test.ts`).
 *
 * A kit check (the always tier): harm, it fails in every app. A file the app knows runs only under
 * Node (a script beside its source) is named in `apps/web/src/kit-checks.ts` under `nodeApiExempt`
 * (its path as listed here, relative to `apps/web`), with the reason; an entry that excuses
 * nothing fails.
 */
import {
  NODE_PACKAGES,
  nodeApiFindings,
  nodeApiScannedFiles,
} from '@rocketflare/kit-tools/checks/node-apis'
import { describe, expect, it } from 'vitest'
import { exemptionHint, kitCheckInput, unusedEntries } from '../../src/fixtures/kit-checks'
import { sourceFiles, unscannedRoots, WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(sourceFiles().length, process.env)

describe('no process.env and no Node-only API in Worker or browser code', () => {
  it(
    'finds none in the app or the kit packages, beyond the files the app exempts',
    async () => {
      const exempt = await kitCheckInput('nodeApiExempt')
      const findings = nodeApiFindings(sourceFiles(), WEB_ROOT)
      const offenders = findings.filter(f => !(f.file in exempt))
      expect(
        offenders.map(f => `${f.file}:${f.line} ${f.message}`),
        'Read config through loadConfig and bindings from the env, never process; a Node ' +
          'built-in or driver fails in the Worker at run time. ' +
          exemptionHint('nodeApiExempt', offenders[0]?.file ?? '<file>')
      ).toEqual([])
      expect(
        unusedEntries(
          exempt,
          findings.map(f => f.file)
        ),
        'kit-checks.ts nodeApiExempt: these files use no Node API now — drop them'
      ).toEqual([])
    },
    SCAN
  )

  it(
    'scans the app and every package that runs in the Worker or the browser',
    () => {
      // A scan that lost a package after a move passes with its code out of sight.
      const scanned = nodeApiScannedFiles(sourceFiles(), WEB_ROOT)
      expect(scanned.length).toBeGreaterThan(0)
      const node = NODE_PACKAGES.map(id => `../../packages/${id}/src/`)
      expect(unscannedRoots([...scanned, ...node])).toEqual([])
    },
    SCAN
  )
})
