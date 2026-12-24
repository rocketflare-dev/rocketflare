/**
 * Membership administration: list, role change, removal — with the ownership invariants
 * the matrix leaves to routes: assigning or taking away `owner` is owner-only, the last owner can
 * never be demoted or removed, `support` rows are managed only from /admin, and `idp` rows
 * (`source = 'idp'`: IdP-managed tenancy, or a unit's `provisionFor(…).setMembership`) are managed
 * only by whoever wrote them — 409 `idp_managed`
 * on both role change and removal.
 *
 * Each entry point a route calls asserts its own CASL action from the caller's `ability` first —
 * `read TenantMember` (every member) for the list, `manage TenantMember` (admin+) for a role change
 * or removal — then the raw target id's shape (`requireUuid`), so the 403 comes before the 404 and
 * a rewritten `routes/members.ts` cannot drop the check.
 *
 * External users (people holding an `external` role) are memberships too: a caller without
 * `read ExternalMember` neither lists nor finds one (`./external-members.ts`), and no role
 * change makes one. Changing an external user TO a staff role is allowed: an admin's own decision.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { Member, MemberListQuery, TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import { isExternalRoleIn } from '@rocketflare/kit-contracts/registry/roles'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import { asDatabaseOwner, type KitDatabase } from '../db/client'
import { ConflictError, ForbiddenError, NotFoundError } from '../http/errors'
import { isOwnerLevel, rolesOf } from '../http/middleware/internal/permissions'
import { asCount, pageWindow } from '../http/pagination'
import type { AuthContext } from '../http/types'
import { userSessions } from '../identity/tables/user-sessions'
import { users } from '../identity/tables/users'
import { type Actor, actorOfAuth } from '../permissions/internal/actor'
import { assertCan, requireUuid } from '../permissions/internal/assert-can'
import { rosterFieldsOf } from '../permissions/internal/subjects'
import { roleContractsOf, roleProperties } from '../permissions/roles'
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
import { staffMembers, visibleMembers } from './external-members'
import { groupsForMembers } from './internal/groups'
import { tenantUsers } from './internal/tables/tenant-users'
import { assertMayOwnAnother } from './internal/tenant-creation'
import { revokeInvitationsIssuedBy, rolesNotIssuableBy } from './invitations'
import { tenantUserSettings } from './tables/tenant-user-settings'

/** Who reads the member list, in which tenant. `tenantId` is the auth context's, never the request's. */
export interface MemberListScope {
  db: KitDatabase
  tenantId: string
  /** Only its `ability`: asserted for `read TenantMember`, and the fields it reads project each row. */
  auth: Pick<AuthContext, 'ability' | 'actor'>
}

/**
 * One page of the tenant's members, oldest first, `support` rows included (`GET /api/members`).
 * External users are among them, and in the total, only for a reader holding `read ExternalMember`
 * who did not ask for `kind: 'staff'`.
 * Each row carries only the fields the reader's role reads (`rosterFieldsOf`: the matrix's field
 * rule on `TenantMember`; every field by default) — a withheld field is absent, and the groups are
 * not even queried when they are withheld.
 */
export async function listMembers(
  scope: MemberListScope,
  query: MemberListQuery
): Promise<{ items: Member[]; total: number }> {
  const { db, tenantId, auth } = scope
  assertCan(auth.ability, 'read', 'TenantMember')
  const { limit, offset } = pageWindow(query)
  const where = and(
    eq(tenantUsers.tenantId, tenantId),
    query.kind === 'staff' ? staffMembers(rolesOf(auth)) : visibleMembers(auth)
  )
  const [rows, [count]] = await Promise.all([
    db
      .select({
        userId: tenantUsers.userId,
        email: users.email,
        name: users.name,
        avatarUrl: users.avatarUrl,
        role: tenantUsers.role,
        source: tenantUsers.source,
        joinedAt: tenantUsers.joinedAt,
        lastLoginAt: users.lastLoginAt,
        invitedByUserId: tenantUsers.invitedByUserId,
      })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(where)
      .orderBy(asc(tenantUsers.joinedAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(tenantUsers).where(where),
  ])
  const readable = rosterFieldsOf(auth.ability)
  // Group badges for the WHOLE page in one query — never the member list once per group, which
  // is N+1 in the number of groups.
  const groups = readable.includes('groups')
    ? await groupsForMembers(
        db,
        tenantId,
        rows.map(r => r.userId)
      )
    : new Map()
  const items = rows.map(row => {
    const full: Required<Member> = { ...row, groups: groups.get(row.userId) ?? [] }
    return Object.fromEntries(readable.map(field => [field, full[field]])) as Member
  })
  return { items, total: asCount(count?.count) }
}

export async function countOwners(db: KitDatabase, tenantId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql`count(*)` })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.role, 'owner')))
  return asCount(row?.count)
}

/** The membership `actor` acts on: 404 for nobody's, and for an external user they may not know of. */
async function getMembership(
  db: KitDatabase,
  tenantId: string,
  userId: string,
  actor: Pick<AuthContext, 'ability'>
) {
  const row = await db.query.tenantUsers.findFirst({
    where: and(
      eq(tenantUsers.tenantId, tenantId),
      eq(tenantUsers.userId, userId),
      visibleMembers(actor)
    ),
  })
  if (!row) throw new NotFoundError('Member not found')
  return row
}

/**
 * An `idp` membership follows whoever wrote it (the OIDC issuer's claims and events, or a unit's
 * `provisionFor(…).setMembership`); the app may not change it. The words name no identity provider,
 * because any unit may write one.
 */
function assertNotIdpManaged(target: { source: string }) {
  if (target.source === 'idp') {
    throw new ConflictError(
      'This membership is managed outside this app. Change it where it is managed.',
      ERROR_CODES.idpManaged
    )
  }
}

/**
 * Change a member's role (`PATCH /api/members/:userId`): `manage TenantMember`, then the raw id's
 * shape, then the target in THIS tenant (404), then the invariants above.
 */
export async function changeMemberRole(
  db: KitDatabase,
  input: {
    tenantId: string
    /** The raw path id; a non-UUID is 404 `Not found: userId`, after the permission. */
    targetUserId: string | undefined
    role: TenantRole
    actor: AuthContext
    realtime?: Realtime
    /**
     * `MAX_OWNED_TENANTS_PER_USER`: a promotion to owner is refused (403 `tenant_limit_reached`)
     * for a target who already owns that many. Omitted, no ceiling.
     */
    maxOwnedTenants?: number
  }
) {
  assertCan(input.actor.ability, 'manage', 'TenantMember')
  const targetUserId = requireUuid(input.targetUserId, 'userId')
  // The route's schema refuses it too (`invite: false`); only registration makes an external user.
  if (isExternalRoleIn(roleContractsOf(rolesOf(input.actor)), input.role)) {
    throw new ForbiddenError('Nobody can be given this role here', 'external_role_locked')
  }
  const target = await getMembership(db, input.tenantId, targetUserId, input.actor)
  if (roleProperties(rolesOf(input.actor), target.role).platform) {
    throw new ForbiddenError(
      'Support access is managed from the admin console',
      'support_role_locked'
    )
  }
  assertNotIdpManaged(target)
  const touchesOwner = target.role === 'owner' || input.role === 'owner'
  if (touchesOwner && !isOwnerLevel(input.actor)) {
    throw new ForbiddenError('Only an owner can assign or remove the owner role')
  }
  if (target.role === 'owner' && input.role !== 'owner') {
    if ((await countOwners(db, input.tenantId)) <= 1) {
      throw new ConflictError('An organisation must keep at least one owner', 'last_owner')
    }
  }
  if (target.role === input.role) return target
  const { updated, revokedInvitations } = await db.transaction(async tx => {
    if (input.role === 'owner' && input.maxOwnedTenants !== undefined) {
      await assertMayOwnAnother(tx, targetUserId, input.maxOwnedTenants)
    }
    const [updated] = await tx
      .update(tenantUsers)
      .set({ role: input.role })
      .where(and(eq(tenantUsers.tenantId, input.tenantId), eq(tenantUsers.userId, targetUserId)))
      .returning()
    // The target's pending invitations last only as far as the new role could issue them.
    const revokedInvitations = await revokeInvitationsIssuedBy(tx, {
      tenantId: input.tenantId,
      userId: targetUserId,
      roles: rolesNotIssuableBy(rolesOf(input.actor), input.role),
    })
    return { updated, revokedInvitations }
  })
  await recordActivityAs(
    db,
    {
      tenantId: input.tenantId,
      userId: input.actor.user.id,
      type: 'member.role_changed',
      subjectType: 'TenantMember',
      subjectId: targetUserId,
      metadata: { from: target.role, to: input.role },
    },
    input.actor.actor
  )
  nudge(input.realtime, realtimeEvent('member.changed', input.tenantId, { id: targetUserId }))
  if (revokedInvitations.length > 0) {
    nudge(input.realtime, realtimeEvent('invitation.changed', input.tenantId))
  }
  return updated ?? target
}

/** What `endSupportMemberships` is handed. */
export interface EndSupportMembershipsInput {
  userId: string
  actorUserId: string
  actor: Actor | null | undefined
  /**
   * Every unit (`unitsOf(c)`): pass it, or no unit's `onMembershipEnded` runs for these rows.
   * @deprecated No replacement: omitting `units` is deprecated, and a later minor makes it
   * required. Pass `unitsOf(c)`; the deprecation is of the optional form, not of the field.
   */
  units?: readonly CoreUnit[]
  /** A provider's sync ended them: the hooks name no `actorUserId`. */
  bySync?: boolean
}

/** The `support` rows of one person, in every organisation. */
const supportRowsOf = (userId: string) =>
  and(eq(tenantUsers.userId, userId), eq(tenantUsers.role, 'support'))

/**
 * The units' `beforeMembershipEnded` for each `support` row of `userId` that
 * {@link endSupportMemberships} is about to delete. Call it BEFORE the transaction that ends them
 * (the hook makes network calls; `endSupportMemberships` runs in the caller's transaction and
 * cannot). `after` absent: no hook runs.
 */
export async function runBeforeSupportEnded(
  db: KitDatabase,
  input: {
    userId: string
    actorUserId: string
    actor?: Actor
    units: readonly CoreUnit[]
    after: AfterCommitContext | undefined
    bySync?: boolean
    /** Only this organisation's support row (leaving support); absent, every one. */
    tenantId?: string
  }
): Promise<void> {
  if (!input.after) return
  const rows = await db
    .select({ tenantId: tenantUsers.tenantId })
    .from(tenantUsers)
    .where(
      and(
        supportRowsOf(input.userId),
        input.tenantId ? eq(tenantUsers.tenantId, input.tenantId) : undefined
      )
    )
  for (const { tenantId } of rows) {
    await runBeforeMembershipEndedHooks(
      db,
      {
        userId: input.userId,
        tenantId,
        reason: 'member_removed',
        ...(!input.bySync && { actorUserId: input.actorUserId }),
      },
      { after: input.after, units: input.units, actor: input.actor }
    )
  }
}

/**
 * The global-admin role is gone, so every `support` row it minted goes with it, in the caller's
 * transaction: membership, the sessions pinned there, the units' `onMembershipEnded` and the
 * activity line the tenant sees. Keys minted under the row stop with it, because
 * `validateApiKey` joins the membership.
 */
export async function endSupportMemberships(
  tx: KitDatabase,
  input: EndSupportMembershipsInput
): Promise<string[]> {
  const ended = await tx
    .delete(tenantUsers)
    .where(supportRowsOf(input.userId))
    .returning({ tenantId: tenantUsers.tenantId })
  if (ended.length === 0) return []
  const tenantIds = ended.map(row => row.tenantId)
  await tx
    .update(userSessions)
    .set({ selectedTenantId: null })
    .where(
      and(eq(userSessions.userId, input.userId), inArray(userSessions.selectedTenantId, tenantIds))
    )
  for (const tenantId of tenantIds) {
    await runMembershipEndedHooks(tx, input.units ?? [], {
      userId: input.userId,
      tenantId,
      reason: 'member_removed',
      ...(!input.bySync && { actorUserId: input.actorUserId }),
    })
    await revokeInvitationsIssuedBy(tx, { tenantId, userId: input.userId })
    await recordActivityAs(
      tx,
      {
        tenantId,
        userId: input.actorUserId,
        type: 'support.left',
        subjectType: 'TenantMember',
        subjectId: input.userId,
      },
      input.actor
    )
  }
  return tenantIds
}

/**
 * Remove a member, or leave (`DELETE /api/members/:userId`): `manage TenantMember`, then the raw
 * id's shape, then the target in THIS tenant (404), then the invariants above. Once the removal
 * has committed, each unit's `afterMembershipEnded` (when `after` is given).
 */
export async function removeMember(
  db: KitDatabase,
  input: {
    tenantId: string
    /** The raw path id; a non-UUID is 404 `Not found: userId`, after the permission. */
    targetUserId: string | undefined
    actor: AuthContext
    /** Every unit (`unitsOf(c)`): their `onMembershipEnded` runs in the removal's transaction. */
    units: readonly CoreUnit[]
    /**
     * The request's platform, config and logger: handed to each unit's `afterMembershipEnded` once
     * the removal has committed. Omitted, none runs.
     */
    after?: AfterCommitContext
    realtime?: Realtime
  }
) {
  assertCan(input.actor.ability, 'manage', 'TenantMember')
  const targetUserId = requireUuid(input.targetUserId, 'userId')
  const target = await getMembership(db, input.tenantId, targetUserId, input.actor)
  if (roleProperties(rolesOf(input.actor), target.role).platform) {
    throw new ForbiddenError(
      'Support access is managed from the admin console',
      'support_role_locked'
    )
  }
  assertNotIdpManaged(target)
  if (target.role === 'owner') {
    if (!isOwnerLevel(input.actor)) throw new ForbiddenError('Only an owner can remove an owner')
    if ((await countOwners(db, input.tenantId)) <= 1) {
      throw new ConflictError('An organisation must keep at least one owner', 'last_owner')
    }
  }
  const ended: MembershipEnded = {
    userId: targetUserId,
    tenantId: input.tenantId,
    reason: 'member_removed',
    actorUserId: input.actor.user.id,
  }
  // Before the transaction, while the person's own rows still exist: the units' `beforeMembershipEnded`
  // (a revocation at an outside service, network I/O). The transaction below then deletes them.
  await runBeforeMembershipEndedHooks(db, ended, {
    after: input.after,
    units: input.units,
    actor: actorOfAuth(input.actor),
  })
  const revokedInvitations = await db.transaction(async tx => {
    await tx
      .delete(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, input.tenantId), eq(tenantUsers.userId, targetUserId)))
    // The organisation's record that they are out: sign-in does not let them back in by itself.
    await recordDeparture(tx, {
      tenantId: input.tenantId,
      userId: targetUserId,
      how: input.actor.user.id === targetUserId ? 'left' : 'removed',
    })
    await tx
      .delete(tenantUserSettings)
      .where(
        and(
          eq(tenantUserSettings.tenantId, input.tenantId),
          eq(tenantUserSettings.userId, targetUserId)
        )
      )
    // Sessions pinned to this tenant fall back to another membership on the next request.
    // The app role may not touch sessions at all.
    await asDatabaseOwner(tx, owner =>
      owner
        .update(userSessions)
        .set({ selectedTenantId: null })
        .where(
          and(
            eq(userSessions.userId, targetUserId),
            eq(userSessions.selectedTenantId, input.tenantId)
          )
        )
    )
    // What the units end with the membership (the kit's MCP: their AI-client connections here),
    // in the same transaction.
    await runMembershipEndedHooks(tx, input.units, ended)
    return revokeInvitationsIssuedBy(tx, {
      tenantId: input.tenantId,
      userId: targetUserId,
    })
  })
  closeUserSockets(input.realtime, input.tenantId, targetUserId)
  await recordActivityAs(
    db,
    {
      tenantId: input.tenantId,
      userId: input.actor.user.id,
      type: 'member.removed',
      subjectType: 'TenantMember',
      subjectId: targetUserId,
      metadata: { role: target.role, self: input.actor.user.id === targetUserId },
    },
    input.actor.actor
  )
  nudge(input.realtime, realtimeEvent('member.changed', input.tenantId, { id: targetUserId }))
  if (revokedInvitations.length > 0) {
    nudge(input.realtime, realtimeEvent('invitation.changed', input.tenantId))
  }
  await runAfterMembershipEndedHooks(db, input.units, [ended], input.after)
}
