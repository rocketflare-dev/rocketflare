/**
 * Kit-core's own dispatch contexts (a job's, a cron task's, an inbound email's) hand `env` on as
 * the bindings the app registers (`KitRegistry['bindings']`), the same type every public carrier
 * hands on (the app's `tests/config/bindings-registry.test.ts`). The `expectTypeOf` lines are the
 * proof and run in `pnpm typecheck`; vitest only runs the file.
 */
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { describe, expectTypeOf, it } from 'vitest'
import type { EmailContext } from '../../src/email/internal/inbound'
import type { JobContext } from '../../src/jobs/internal/consumer'
import type { TaskContext } from '../../src/jobs/internal/scheduled'

describe('the dispatch contexts', () => {
  it('hand on the registered bindings', () => {
    expectTypeOf<JobContext['env']>().toEqualTypeOf<RegisteredBindings>()
    expectTypeOf<TaskContext['env']>().toEqualTypeOf<RegisteredBindings>()
    expectTypeOf<EmailContext['env']>().toEqualTypeOf<RegisteredBindings>()
  })
})
