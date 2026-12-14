/**
 * Every job payload this app composes carries ids, never content (#389): a queue message is held
 * by the platform outside the database's region. The walk is kit-tools' (`jobPayloadFindings`,
 * `@rocketflare/kit-tools/dev/job-payloads`), the same `pnpm plugin check` runs over a plugin's
 * jobs. Content goes in a row and the job carries its id (the email outbox is the model:
 * `packages/kit-core/src/jobs/README.md`). An installed plugin's finding is printed, not failed, in
 * this release, as `plugin check` warns about it: a plugin published before the rule must not stop
 * the app's gate.
 *
 * A kit check (the always tier): harm, it fails in every app. An exception is an entry with its
 * reason: the kit's (`KIT_JOB_PAYLOAD_ALLOWLIST`, which only shrinks) or the app's own, in
 * `apps/web/src/kit-checks.ts` under `jobPayloadAllowlist` (`<type>.<field>` → why it is not
 * content). An entry that excuses nothing fails.
 */

import {
  jobPayloadFindings,
  KIT_JOB_PAYLOAD_ALLOWLIST,
  staleAllowlistEntries,
} from '@rocketflare/kit-tools/dev/job-payloads'
import { describe, expect, it } from 'vitest'
import { exemptionHint, kitCheckInput, kitChoice } from '../../src/fixtures/kit-checks'
import { loadTestApp } from '../../src/fixtures/test-app'

describe('job payloads carry ids only', () => {
  it('no job payload has a field that could hold content', async () => {
    const { kit } = await loadTestApp()
    const allowlist = {
      ...KIT_JOB_PAYLOAD_ALLOWLIST,
      ...(await kitCheckInput('jobPayloadAllowlist')),
    }
    // Installed plugins: warned about here, failed by `plugin check` from a later minor.
    const plugins = new Set(kit.units.filter(u => u.kind === 'plugin').map(u => u.id))
    const line = (f: { type: string; field: string; unit: string; reason: string }) =>
      `${f.type}.${f.field || '(payload)'} (${f.unit}): ${f.reason}`
    const all = jobPayloadFindings(kit.contracts.units, allowlist)
    for (const f of all.filter(f => plugins.has(f.unit)))
      process.stderr.write(`⚠ [kit-check] job-payloads: ${line(f)}\n`)
    const findings = all.filter(f => !plugins.has(f.unit))
    const first = findings[0]
    expect(
      findings.map(line),
      'move the content to a row and carry its id. ' +
        exemptionHint(
          'jobPayloadAllowlist',
          first ? `${first.type}.${first.field || '(payload)'}` : '<type>.<field>'
        )
    ).toEqual([])
  })

  it('every allowlist entry still excuses a finding', async () => {
    const { kit } = await loadTestApp()
    const own = await kitCheckInput('jobPayloadAllowlist')
    const stale = staleAllowlistEntries(kit.contracts.units, {
      ...KIT_JOB_PAYLOAD_ALLOWLIST,
      ...own,
    })
    expect(
      stale.filter(entry => entry in own),
      'kit-checks.ts jobPayloadAllowlist: these entries excuse nothing now — drop them'
    ).toEqual([])
    // A kit entry whose unit the app does not compose excuses nothing there: a warning in an app.
    expect(
      kitChoice(
        'job-payloads',
        stale
          .filter(entry => !(entry in own))
          .map(entry => `${entry}: a kit entry that excuses nothing`)
      )
    ).toEqual([])
  })
})
