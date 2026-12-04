/**
 * A run's SUBJECT — the record it is about (`{ type, id }`, `runSubjectSchema`), stored on the row
 * as `subject_type` / `subject_id`, listed by, and nudged on each state change of the run.
 *
 * - **A label, not a grant.** Nothing here reads the record or checks the caller may see it; the
 *   run's own visibility rule (`visibility.ts`) decides who sees the run, and the runs list filters
 *   by subject through that same rule.
 * - **The nudge reaches the run's audience only** — its requester (while they may see it) and its
 *   admins, the people `canSeeRun` answers yes for — never the whole tenant: a nudge naming a record
 *   tells its receiver the run exists. It is `entity.changed { entity: type, id }`, so a type named
 *   after the record's query-key root refreshes the record's screens with no socket code.
 * - **No subject, no nudge**: a run started without one behaves exactly as before.
 *
 * The state changes that nudge (each once): enqueue, claim, each exit of an `execute` step (a
 * settle, a park, a retry), the Workflow's `finish` (and its `expire#N`), a cancel (queued or
 * parked, a cancel requested, a forced one), and a settle by the read path or the sweeper.
 */

import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { RunSubject } from '@rocketflare/kit-contracts/registry/agents'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { type RoleMatrix, rolesThatCan } from '@rocketflare/kit-core/permissions/roles'
import {
  nudgeAudience,
  type Realtime,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import { domainGrants, groupMembers, tenantUsers } from '@rocketflare/kit-core/schema'
import { and, eq } from 'drizzle-orm'
import { runAdmins, tenantAdmins } from '../../interrupts/internal/hitl'
import { runAdminRoles } from './visibility'

/** The row's columns a subject is read from. */
export interface SubjectColumns {
  subjectType: string | null
  subjectId: string | null
}

/** The run's subject, or `null` when it has none. */
export function subjectOf(row: SubjectColumns): RunSubject | null {
  return row.subjectType && row.subjectId ? { type: row.subjectType, id: row.subjectId } : null
}

/** What an insert writes for `subject` (both NULL without one). */
export function subjectColumns(subject: RunSubject | null | undefined): SubjectColumns {
  return { subjectType: subject?.type ?? null, subjectId: subject?.id ?? null }
}

/** The parts of a run its audience is read from. */
export interface AudienceRun {
  tenantId: string
  domain: string
  requestedByUserId: string | null
  visibility: string
}

/**
 * Who may see the run, as user ids: its admins (the tenant's owners and admins, and the members
 * of groups holding `admin` of the run's unit) and its requester — while they are a member and,
 * for a `groups` run, while one of their groups holds a grant in the run's unit. The same people
 * `canSeeRun` admits, read from the database because no session is at hand. A role the matrix lets
 * read EVERY run without administering it (an app's added role) hears a tenant-wide run too; a
 * `groups` run would also need their grant, which a role list does not carry, so it is left out.
 */
export async function runAudience(
  db: KitDatabase,
  run: AudienceRun,
  matrix: RoleMatrix<string>
): Promise<string[]> {
  const admins = [...(await runAdmins(db, run, matrix))]
  if (run.visibility !== 'groups' || run.domain === CORE_UNIT_ID) {
    const adminRoles = runAdminRoles(matrix)
    const readers = rolesThatCan(matrix, 'read', 'AgentRun').filter(r => !adminRoles.includes(r))
    for (const id of await tenantAdmins(db, run.tenantId, readers)) {
      if (!admins.includes(id)) admins.push(id)
    }
  }
  const requester = run.requestedByUserId
  if (!requester || admins.includes(requester)) return admins
  const [member] = await db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, run.tenantId), eq(tenantUsers.userId, requester)))
  if (!member) return admins
  if (run.visibility === 'groups' && run.domain !== CORE_UNIT_ID) {
    const [grant] = await db
      .select({ groupId: domainGrants.groupId })
      .from(domainGrants)
      .innerJoin(
        groupMembers,
        and(
          eq(groupMembers.groupId, domainGrants.groupId),
          eq(groupMembers.tenantId, domainGrants.tenantId)
        )
      )
      .where(
        and(
          eq(domainGrants.tenantId, run.tenantId),
          eq(domainGrants.domain, run.domain),
          eq(groupMembers.userId, requester)
        )
      )
      .limit(1)
    if (!grant) return admins
  }
  return [...admins, requester]
}

/**
 * `entity.changed { entity: subject type, id: subject id }` to the run's audience, after the
 * caller's write. A no-op for a run without a subject, or without a hub. Never throws: the audience
 * is read inside the deferred send, whose failure the realtime handle logs or swallows. `matrix` is
 * the app's (`roleMatrixOf(units)` from the caller's unit list), so a role the app added that
 * reads every run hears it as `canSeeRun` admits it.
 */
export function nudgeSubject(
  db: KitDatabase,
  realtime: Realtime | undefined,
  run: AudienceRun & SubjectColumns,
  matrix: RoleMatrix<string>
): void {
  const subject = subjectOf(run)
  if (!subject) return
  nudgeAudience(
    realtime,
    () => runAudience(db, run, matrix),
    realtimeEvent('entity.changed', run.tenantId, { entity: subject.type, id: subject.id })
  )
}
