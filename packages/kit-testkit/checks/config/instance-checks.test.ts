/**
 * The instance trap, closed by a scan: on a subject whose rules may carry a condition, a name-only
 * CASL check ("may this role update `AgentRun`?") is a GATE at most; the decision about one record
 * is an instance check or the rules as SQL. Every name-only check on such a pair in the app's
 * `src/` and the kit packages is a listed gate, with the check behind it. The scanner is
 * kit-tools' (`checks/instance-checks`, with the kit's `KIT_GATES`).
 *
 * A kit check (the always tier): harm, it fails in every app. A new name-only check fails until it
 * is shown to be a gate: write the instance check instead, or list it in
 * `apps/web/src/kit-checks.ts` under `instanceCheckGates` (`'<file>: <action> <Subject>'` → the
 * check behind it). An app's entry that matches nothing fails; a kit gate whose scaffold file the
 * app rewrote is a warning in an app.
 */
import path from 'node:path'
import { CONDITIONAL_ACTIONS } from '@rocketflare/kit-core/permissions/roles'
import {
  gatesByPath,
  instanceCheckFiles,
  KIT_GATES,
  nameOnlyChecks,
} from '@rocketflare/kit-tools/checks/instance-checks'
import { describe, expect, it } from 'vitest'
import {
  exemptionHint,
  kitCheckInput,
  kitChoice,
  unusedEntries,
} from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

const REPO = path.resolve(WEB_ROOT, '../..')
const CONDITIONAL = CONDITIONAL_ACTIONS as Readonly<Record<string, readonly string[]>>

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(instanceCheckFiles(REPO).length, process.env)

describe('a name-only check on a conditional pair is a gate', () => {
  it(
    'lists every one, each with the instance or SQL check behind it',
    async () => {
      const own = await kitCheckInput('instanceCheckGates')
      const found = nameOnlyChecks(REPO, CONDITIONAL)
      const kit = gatesByPath(KIT_GATES, REPO)
      const app = gatesByPath(own, REPO)
      const unlisted = found.filter(f => !kit.has(f) && !app.has(f))
      expect(
        unlisted,
        'A name-only check on a conditional pair decides nothing about one record: write the ' +
          'instance check (can(action, instanceOf(type, row))) or rulesToSql instead. If it is a ' +
          `gate in front of one: ${exemptionHint('instanceCheckGates', unlisted[0] ?? '<file>: <action> <Subject>')}`
      ).toEqual([])
      // An app's entry names a gate that is there: its file exists and the check is in it.
      expect(
        unusedEntries(
          own,
          [...app].filter(([key]) => found.includes(key)).map(([, entry]) => entry)
        ),
        'kit-checks.ts instanceCheckGates: no such name-only check now — drop them'
      ).toEqual([])
      expect(
        kitChoice(
          'instance-checks',
          [...kit]
            .filter(([key]) => !found.includes(key))
            .map(([key]) => `${key}: a kit gate with no name-only check behind it now`)
        )
      ).toEqual([])
    },
    SCAN
  )
})
