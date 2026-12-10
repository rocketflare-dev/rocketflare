/**
 * Every job payload this app composes carries ids, never content (#389): a queue message is held
 * by the platform outside the database's region. The walk is kit-tools' (`jobPayloadFindings`,
 * `@rocketflare/kit-tools/dev/job-payloads`), the same `pnpm plugin check` runs over a plugin's
 * jobs. Content goes in a row and the job carries its id (the email outbox is the model:
 * `packages/kit-core/src/jobs/README.md`). An exception is a line in the allowlist with its reason;
 * the kit's only shrinks. An installed plugin's finding is printed, not failed, in this release, as
 * `plugin check` warns about it: a plugin published before the rule must not stop the app's gate.
 */

import {
  jobPayloadFindings,
  KIT_JOB_PAYLOAD_ALLOWLIST,
  staleAllowlistEntries,
} from '@rocketflare/kit-tools/dev/job-payloads'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import { serverUnits } from '@/units/server'

/** The app's own exceptions, `<type>.<field>` → why it is not content. */
const APP_ALLOWLIST: Readonly<Record<string, string>> = {}

const allowlist = { ...KIT_JOB_PAYLOAD_ALLOWLIST, ...APP_ALLOWLIST }

/** Installed plugins: warned about here, failed by `plugin check` from a later minor. */
const plugins = new Set(serverUnits.filter(u => u.kind === 'plugin').map(u => u.id))

describe('job payloads carry ids only', () => {
  it('no job payload has a field that could hold content', () => {
    const line = (f: { type: string; field: string; unit: string; reason: string }) =>
      `${f.type}.${f.field || '(payload)'} (${f.unit}): ${f.reason}`
    const all = jobPayloadFindings(kit.contracts.units, allowlist)
    for (const f of all.filter(f => plugins.has(f.unit))) console.warn(`job payload: ${line(f)}`)
    const findings = all.filter(f => !plugins.has(f.unit)).map(line)
    expect(findings, 'move the content to a row and carry its id').toEqual([])
  })

  it('every allowlist entry still excuses a finding', () => {
    expect(staleAllowlistEntries(kit.contracts.units, allowlist)).toEqual([])
  })
})
