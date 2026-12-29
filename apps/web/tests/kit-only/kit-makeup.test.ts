/**
 * The kit's exact makeup: what core ships before an app adds anything. True of the kit and of
 * nothing made from it, because an app's first core job type changes it, so these
 * live in `kit-only` (`docs/CONCEPTS.md` §13). The properties a copy keeps (a plugin may only
 * widen a set, a registered type parses) stay in the shipped `config` tests.
 */
import type { CoreJobType } from '@rocketflare/shared/jobs'
import { describe, expectTypeOf, it } from 'vitest'

describe("the kit's core", () => {
  it('ships exactly these job types', () => {
    expectTypeOf<CoreJobType>().toEqualTypeOf<
      | 'email.send'
      | 'document.index'
      | 'document.convert'
      | 'document.reembed'
      | 'chat.compact'
      | 'tenant.purge'
      | 'event.deliver'
      | 'knowledge.extract'
      | 'document.contextualize'
      | 'knowledge.backfill'
      | 'integrations.inbox'
      | 'integrations.outbound'
      | 'integrations.list-tools'
    >()
  })
})
