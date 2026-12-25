/**
 * `kit.member.joined` and `kit.member.left`: an external user joined or left, told to every unit
 * that subscribes, after the commit. Best effort: the membership stands whatever the queue does, and
 * the durable record is the activity row. A unit that must not miss it uses a hook that runs inside
 * the transaction (`onExternalMemberAdmitted`, `onMembershipEnded`).
 */
import type {
  KIT_MEMBER_JOINED_EVENT,
  KIT_MEMBER_LEFT_EVENT,
  MemberJoinedPayload,
  MemberLeftPayload,
} from '@rocketflare/kit-contracts/registry/agents'
import type { KitDatabase } from '../db/client'
import type { Logger } from '../observability/logger'
import type { ValidatedJobs } from '../platform/types'
import type { CoreUnit } from '../units/units'
import { emitKitEvent } from './internal/emit'

type MemberEvent = { tenantId: string } & (
  | { name: typeof KIT_MEMBER_JOINED_EVENT; payload: MemberJoinedPayload }
  | { name: typeof KIT_MEMBER_LEFT_EVENT; payload: MemberLeftPayload }
)

export async function announceMember(
  db: KitDatabase,
  deps: {
    jobs: ValidatedJobs | null | undefined
    units: readonly CoreUnit[]
    logger: Pick<Logger, 'error'>
  },
  event: MemberEvent
): Promise<void> {
  try {
    await emitKitEvent(db, deps.jobs, deps.units, event, () => true)
  } catch (err) {
    deps.logger.error(
      { err, event: event.name, tenantId: event.tenantId },
      'member event: could not announce it'
    )
  }
}
