/**
 * kit-core as a unit of the app's `kit.units` (`api/units.ts`): the tenant role matrix the app
 * chose (`kit.roles`), the core job handlers, the nightly core retention and the `avatars` and
 * `uploads` upload targets. The other kit packages carry theirs in their own units
 * (`services/ai/kit-unit.ts`, `services/agents/kit-unit.ts`, `services/mcp/kit-unit.ts`), so
 * kit-core's dispatch names none of them.
 *
 * Adding a core job type: a variant in `CORE_JOB_VARIANTS` (`packages/shared/src/jobs.ts`), a
 * handler in `queues/handlers/`, and its entry here (or in the unit of the package that owns it).
 * The mapped type checks each entry against its variant; the config test
 * (`tests/config/units-dispatch.test.ts`) checks every variant has exactly one handler.
 */
import type { CoreJobType } from '@rocketflare/shared/kit/jobs'
import { checkMatrix, type RoleMatrix } from '../permissions/roles'
import { handleActivityRecord } from './queues/handlers/activity-record'
import { handleEmailSend } from './queues/handlers/email-send'
import { handleEventDeliver } from './queues/handlers/event-deliver'
import { handleTenantPurge } from './queues/handlers/tenant-purge'
import type { JobHandler } from './queues/jobs'
import { pruneAiSpans, pruneEvents, pruneExpired, prunePendingUploadsTask } from './scheduled'
import { fileTarget } from './services/uploads/targets'
import { type CoreUnit, KIT_UNIT_IDS } from './units'

/** The core job types kit-core handles itself. */
export type KitCoreJobType = Extract<
  CoreJobType,
  'email.send' | 'activity.record' | 'tenant.purge' | 'event.deliver'
>

const jobHandlers: { [T in KitCoreJobType]: JobHandler<T> } = {
  'email.send': handleEmailSend,
  'activity.record': handleActivityRecord,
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
    scheduledTasks: {
      '0 4 * * *': [pruneExpired, pruneAiSpans, pruneEvents, prunePendingUploadsTask],
    },
    uploadTargetHandlers: [fileTarget('avatars'), fileTarget('uploads')],
  }) as const satisfies CoreUnit
