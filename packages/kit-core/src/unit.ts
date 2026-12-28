/**
 * kit-core as a unit of the app's `kit.units` (`units/units.ts`): the tenant role matrix the app
 * chose (`kit.roles`), the core job handlers, the nightly core retention and the `avatars` and
 * `uploads` upload targets. The other kit packages carry theirs in their own units
 * (`@rocketflare/kit-ai/unit`, `@rocketflare/kit-agents/unit`, `@rocketflare/kit-mcp/unit`), so
 * kit-core's dispatch names none of them.
 *
 * Adding a core job type: a variant in `CORE_JOB_VARIANTS` (`packages/shared/src/jobs.ts`), a
 * handler in `queues/handlers/`, and its entry here (or in the unit of the package that owns it).
 * The mapped type checks each entry against its variant; the config test
 * (`tests/config/units-dispatch.test.ts`) checks every variant has exactly one handler.
 */
import type { CoreJobType } from '@rocketflare/kit-contracts/registry/jobs'
import { handleEmailSend } from './email/email-send'
import { dropOutboxEmail } from './email/internal/outbox'
import { handleEventDeliver } from './events/event-deliver'
import { fileTarget } from './files/upload-targets'
import type { JobHandler } from './jobs/internal/consumer'
import {
  pruneAiSpans,
  pruneEmailOutboxTask,
  pruneEvents,
  pruneExpired,
  prunePendingUploadsTask,
  resealDepartureKeysTask,
} from './jobs/internal/scheduled'
import { handleTenantPurge } from './org/tenant-purge'
import { checkMatrix, type RoleMatrix } from './permissions/roles'
import { peopleSearchList } from './search/people-search'
import { type CoreUnit, KIT_UNIT_IDS } from './units/units'

/** The core job types kit-core handles itself. */
export type KitCoreJobType = Extract<CoreJobType, 'email.send' | 'tenant.purge' | 'event.deliver'>

const jobHandlers: { [T in KitCoreJobType]: JobHandler<T> } = {
  'email.send': handleEmailSend,
  'tenant.purge': handleTenantPurge,
  'event.deliver': handleEventDeliver,
}

/**
 * kit-core's unit over the app's role matrix. The matrix is checked here, once, when the app's
 * composition is built: a matrix that breaks an invariant throws `RoleMatrixInvariantError` and
 * the isolate never serves a request.
 */
export const createKitCoreUnit = (roles: RoleMatrix<string>) =>
  ({
    id: KIT_UNIT_IDS.core,
    kind: 'kit',
    roles: checkMatrix(roles),
    jobHandlers,
    onJobDropped: dropOutboxEmail,
    scheduledTasks: {
      '0 4 * * *': [
        pruneExpired,
        pruneAiSpans,
        pruneEvents,
        prunePendingUploadsTask,
        pruneEmailOutboxTask,
        resealDepartureKeysTask,
      ],
    },
    uploadTargetHandlers: [fileTarget('avatars'), fileTarget('uploads')],
    searchLists: [peopleSearchList],
  }) as const satisfies CoreUnit
