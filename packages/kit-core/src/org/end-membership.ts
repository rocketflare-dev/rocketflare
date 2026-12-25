/**
 * Ending one membership, once whoever asked may: the step under `removeMember` (the People page) and
 * the SDK's `identityFor(c, id).endMembership` (an external user, from the plugin that offers their
 * role). In one transaction: the row, the departure that keeps them from walking back in, their
 * settings here, what the units end with it, the invitations they sent and the links sent to them.
 *
 * Staff keep their session, which falls back to another organisation. A person who is NOT staff
 * (an external role, or one the app no longer declares) has nowhere to fall back to: the sessions
 * selected to this organisation are deleted, and the keys they once made here are revoked. Sessions on
 * its public site hosts are deleted for both.
 */
import { KIT_MEMBER_LEFT_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import { isExternalRoleIn } from '@rocketflare/kit-contracts/registry/roles'
import { and, eq, isNull } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import { asDatabaseOwner, type KitDatabase } from '../db/client'
import { announceMember } from '../events/member-events'
import { ConflictError } from '../http/errors'
import { isStaffRole, markLetIn } from '../identity/external-only'
import { deleteUserSessionsInTenant } from '../identity/sessions/internal/sessions'
import { deleteSiteSessionsOf } from '../identity/sessions/internal/site-sessions'
import { endSiteLinksOf } from '../identity/sign-in/site-links'
import { apiKeys } from '../identity/tables/api-keys'
import { userSessions } from '../identity/tables/user-sessions'
import { roleMatrixIfAny } from '../permissions/internal/abilities'
import type { Actor } from '../permissions/internal/actor'
import { roleContractsOf } from '../permissions/roles'
import {
  closeUserSockets,
  nudge,
  type Realtime,
  realtimeEvent,
} from '../realtime/internal/realtime'
import {
  runAfterMembershipEndedHooks,
  runBeforeMembershipEndedHooks,
  runMembershipEndedHooks,
} from '../units/unit-hooks'
import type { AfterCommitContext, CoreUnit, MembershipEnded } from '../units/units'
import { recordDeparture } from './departures'
import { type MembershipRole, tenantUsers } from './internal/tables/tenant-users'
import { revokeInvitationsIssuedBy } from './invitations'
import { tenantUserSettings } from './tables/tenant-user-settings'

export interface EndMembershipInput {
  tenantId: string
  userId: string
  /** The role the caller's own check was made on; a row that holds another by then stays (409). */
  role: string
  /** Null: no person did, but a job of the unit that offers their role. */
  actorUserId: string | null
  /** Who the activity row is written as (`auth.actor`). */
  actor: Actor | null | undefined
  /** Who the units' `beforeMembershipEnded` acts as. */
  runsAs: Actor | undefined
  units: readonly CoreUnit[]
  /** Absent: no unit's before or after hook runs, and no event is emitted. */
  after?: AfterCommitContext
  realtime?: Realtime
}

export async function endMembership(db: KitDatabase, input: EndMembershipInput): Promise<void> {
  const { tenantId, userId, units, after, realtime } = input
  const matrix = roleMatrixIfAny(units)
  const outsider = !isStaffRole(units, input.role)
  const how = input.actorUserId === userId ? 'left' : 'removed'
  const ended: MembershipEnded = {
    userId,
    tenantId,
    reason: 'member_removed',
    ...(input.actorUserId && { actorUserId: input.actorUserId }),
  }
  // Before the transaction, while the person's own rows still exist: the units' `beforeMembershipEnded`
  // (a revocation at an outside service, network I/O). The transaction below then deletes them.
  await runBeforeMembershipEndedHooks(db, ended, { after, units, actor: input.runsAs })
  const revokedInvitations = await db.transaction(async tx => {
    // Whoever wrote their membership, they were staff. Before it is locked, which is the order a
    // visitor's link takes the two in; as the owner, who sees them once it is gone too.
    if (!outsider) await asDatabaseOwner(tx, owner => markLetIn(owner, userId))
    // The role the caller was allowed to end, and no other: it was read before the units' own work,
    // which takes as long as an outside service does.
    const [deleted] = await tx
      .delete(tenantUsers)
      .where(
        and(
          eq(tenantUsers.tenantId, tenantId),
          eq(tenantUsers.userId, userId),
          eq(tenantUsers.role, input.role as MembershipRole)
        )
      )
      .returning({ userId: tenantUsers.userId })
    if (!deleted) {
      throw new ConflictError(
        'This membership has just changed. Reload and try again.',
        'membership_changed'
      )
    }
    // The organisation's record that they are out: sign-in does not let them back in by itself.
    await recordDeparture(tx, { tenantId, userId, how })
    await tx
      .delete(tenantUserSettings)
      .where(and(eq(tenantUserSettings.tenantId, tenantId), eq(tenantUserSettings.userId, userId)))
    // Whoever they are: a person made staff may still hold the session they had as a visitor.
    await deleteSiteSessionsOf(tx, { tenantId, userId })
    // The app role may not touch sessions at all.
    await asDatabaseOwner(tx, async owner => {
      if (outsider) return deleteUserSessionsInTenant(owner, userId, tenantId)
      // Sessions pinned to this tenant fall back to another membership on the next request.
      return owner
        .update(userSessions)
        .set({ selectedTenantId: null })
        .where(and(eq(userSessions.userId, userId), eq(userSessions.selectedTenantId, tenantId)))
    })
    if (outsider) {
      await tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(apiKeys.tenantId, tenantId),
            eq(apiKeys.createdByUserId, userId),
            isNull(apiKeys.revokedAt)
          )
        )
    }
    // What the units end with the membership (the kit's MCP: their AI-client connections here),
    // in the same transaction.
    await runMembershipEndedHooks(tx, units, ended)
    await endSiteLinksOf(tx, { tenantId, userId })
    return revokeInvitationsIssuedBy(tx, { tenantId, userId })
  })
  closeUserSockets(realtime, tenantId, userId)
  await recordActivityAs(
    db,
    {
      tenantId,
      userId: input.actorUserId,
      type: 'member.removed',
      subjectType: 'TenantMember',
      subjectId: userId,
      metadata: { role: input.role, self: how === 'left' },
    },
    input.actor
  )
  nudge(realtime, realtimeEvent('member.changed', tenantId, { id: userId }))
  if (revokedInvitations.length > 0) {
    nudge(realtime, realtimeEvent('invitation.changed', tenantId))
  }
  await runAfterMembershipEndedHooks(db, units, [ended], after)
  if (matrix && after && isExternalRoleIn(roleContractsOf(matrix), input.role)) {
    await announceMember(
      db,
      { jobs: after.platform.jobs, units, logger: after.logger },
      {
        name: KIT_MEMBER_LEFT_EVENT,
        tenantId,
        payload: { userId, role: input.role, external: true, how },
      }
    )
  }
}
