/**
 * Every job payload this app composes carries ids, never content (#389): a queue message is held
 * by the platform outside the database's region. The walk is kit-tools' (`jobPayloadFindings`,
 * `@rocketflare/kit-tools/dev/job-payloads`), the same `pnpm plugin check` runs over a plugin's
 * jobs. Content goes in a row and the job carries its id (the email outbox is the model:
 * `packages/kit-core/src/jobs/README.md`). An exception is a line in the allowlist with its reason;
 * the kit's only shrinks.
 */

import {
  jobPayloadFindings,
  KIT_JOB_PAYLOAD_ALLOWLIST,
  staleAllowlistEntries,
} from '@rocketflare/kit-tools/dev/job-payloads'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

/** The app's own exceptions, `<type>.<field>` → why it is not content. */
const APP_ALLOWLIST: Readonly<Record<string, string>> = {}

const allowlist = { ...KIT_JOB_PAYLOAD_ALLOWLIST, ...APP_ALLOWLIST }

describe('job payloads carry ids only', () => {
  it('no job payload has a field that could hold content', () => {
    const findings = jobPayloadFindings(kit.contracts.units, allowlist).map(
      f => `${f.type}.${f.field || '(payload)'} (${f.unit}): ${f.reason}`
    )
    expect(findings, 'move the content to a row and carry its id').toEqual([])
  })

  it('every allowlist entry still excuses a finding', () => {
    expect(staleAllowlistEntries(kit.contracts.units, allowlist)).toEqual([])
  })
})
