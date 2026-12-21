/**
 * `example-hr`'s ONE public door. Another domain imports this file and nothing else under
 * `apps/web/src/example-hr/`, and only if it lists `example-hr` in its `dependsOn`
 * (docs/CONCEPTS.md §20). The boundary check fails any other import.
 *
 * What may be exported here: types, constants, zod contracts, and functions that take the CALLER's
 * injected context — so the caller's tenant and CASL rules apply, and HR's own rules (who may read
 * leave) are enforced here, by the domain that owns them, rather than re-implemented by every
 * reader. Every function is `definePublic(EXAMPLE_HR_ID, …)`, which refuses while HR is turned off
 * for the caller's organisation; the boundary check fails one that is not. A pure helper that
 * needs no tenant belongs in the shared contracts instead. Nothing exported holds module state or
 * opens a database handle of its own.
 *
 * Events are the preferred coupling for "something happened" (`example-hr.leave.approved`); this
 * file is for synchronous reads and commands.
 */

import { EXAMPLE_HR_ID, EXAMPLE_LEAVE_SUBJECT } from '@rocketflare/kit-examples/example-hr/shared'
import type { AbilityCheck } from '@rocketflare/kit-sdk/auth'
import { definePublic } from '@rocketflare/kit-sdk/auth'
import { ForbiddenError } from '@rocketflare/kit-sdk/errors'
import type { Database } from '@rocketflare/kit-sdk/types'
import { today, usersOnLeave } from './server/leave'

export type {
  LeaveApprovedPayload,
  LeaveRequest,
} from '@rocketflare/kit-examples/example-hr/shared'

/** What a caller hands over: its own handle, tenant and ability — a route's or a tool's context. */
export interface HrCaller {
  db: Database
  tenantId: string
  can: AbilityCheck
}

/**
 * Which of `userIds` are on approved leave on `on` (default today). Anyone who may READ leave
 * requests may ask; a caller without that grant gets a 403, not an empty answer. HR's own grants
 * decide it — `ctx.can` answers HR's subject on the person's role in HR, whichever unit is calling
 * — and nothing else of the caller's is asked: a sales user need not be able to open HR. With HR
 * turned off for the organisation it refuses (404 `domain_unavailable`), because off means HR's
 * code does not run.
 */
export const whoIsOnLeave = definePublic(
  EXAMPLE_HR_ID,
  async (ctx: HrCaller, userIds: readonly string[], on: string = today()): Promise<string[]> => {
    if (!ctx.can('read', EXAMPLE_LEAVE_SUBJECT)) {
      throw new ForbiddenError('You may not read leave requests', 'example_hr_forbidden')
    }
    return usersOnLeave(ctx.db, ctx.tenantId, userIds, on)
  }
)
