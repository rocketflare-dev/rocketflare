/**
 * Global-admin operations — the ONLY cross-tenant service module, reached solely
 * through `globalAdminMiddleware`. Access-request decisions, tenant list/detail/suspend, support
 * enter/leave (a REAL `support` membership row, not a hidden bypass), users, global-admin flag
 * (the last one cannot be demoted), block (which deletes every session).
 */

import type {
  AdminTenantDetail,
  AdminTenantListItem,
  AdminTenantListQuery,
  AdminUserDetail,
  AdminUserListItem,
  AdminUserListQuery,
} from '@rocketflare/kit-contracts/admin'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  AccessRequest,
  AccessRequestListQuery,
  DecideAccessRequest,
} from '@rocketflare/kit-contracts/identity/access-requests'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import { isIdpManaged } from '../../config'
import type { KitDatabase } from '../../db/client'
import { containsPattern } from '../../db/internal/like'
import { queueEmail } from '../../email/internal/outbox'
import { accessRequestDecidedEmail } from '../../email/outbound'
import { ConflictError, ForbiddenError, isUniqueViolation, NotFoundError } from '../../http/errors'
import { asCount, pageWindow } from '../../http/pagination'
import { emailDomainAllowed, nameFromEmail } from '../../identity/admission'
import { markLetIn } from '../../identity/external-only'
import {
  deleteUserSessions,
  updateSelectedTenant,
  userTenantIds,
} from '../../identity/sessions/internal/sessions'
import type { ValidatedJobs } from '../../jobs/internal/producer'
import { notify } from '../../notifications/notifications'
import type { Logger } from '../../observability/logger'
import { bumpPublicSiteSwitches } from '../../org/internal/public-site-switch'
import {
  createTenantForUser,
  runTenantStatusChangedHooks,
} from '../../org/internal/tenant-creation'
import { forgetTenantStatus } from '../../org/internal/tenant-status'
import { revokeEveryInvitationIssuedBy } from '../../org/invitations'
import { endSupportMemberships, runBeforeSupportEnded } from '../../org/members'
import type { Actor } from '../../permissions/internal/actor'
import { kitRoles, type RoleMatrix, roleProperties } from '../../permissions/roles'
import type { Platform } from '../../platform/types'
import {
  closeTenantSockets,
  closeUserSockets,
  nudge,
  type Realtime,
  realtimeEvent,
} from '../../realtime/internal/realtime'
import {
  accessRequests,
  oauthProviders,
  tenants,
  tenantUsers,
  type User,
  userSessions,
  users,
} from '../../schema'
import {
  runAfterMembershipEndedHooks,
  runMembershipEndedHooks,
  runTenantSuspendedHooks,
} from '../../units/unit-hooks'
import type { AfterCommitContext, CoreUnit } from '../../units/units'

type AdminLogger = Pick<Logger, 'info' | 'warn' | 'error'>

// ---- Access requests ------------------------------------------------------------------------

function toAccessRequest(
  row: typeof accessRequests.$inferSelect,
  requestedTenantName: string | null
): AccessRequest {
  return {
    id: row.id,
    email: row.email,
    userId: row.userId,
    requestedTenantId: row.requestedTenantId,
    requestedTenantName,
    message: row.message,
    status: row.status,
    decidedByUserId: row.decidedByUserId,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
  }
}

export async function listAccessRequests(db: KitDatabase, query: AccessRequestListQuery) {
  const { limit, offset } = pageWindow(query)
  const where = and(
    query.status ? eq(accessRequests.status, query.status) : undefined,
    query.q ? ilike(accessRequests.email, containsPattern(query.q)) : undefined
  )
  const [rows, [count]] = await Promise.all([
    db
      .select({ request: accessRequests, tenantName: tenants.name })
      .from(accessRequests)
      .leftJoin(tenants, eq(tenants.id, accessRequests.requestedTenantId))
      .where(where)
      .orderBy(sql`(${accessRequests.status} = 'pending') DESC`, asc(accessRequests.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(accessRequests).where(where),
  ])
  return {
    items: rows.map(r => toAccessRequest(r.request, r.tenantName)),
    total: asCount(count?.count),
  }
}

export async function decideAccessRequest(
  db: KitDatabase,
  cfg: CoreConfig,
  logger: AdminLogger,
  jobs: ValidatedJobs | null,
  input: {
    id: string
    decision: DecideAccessRequest
    admin: User
    /** Who decides (`auth.actor`): what the `member.joined` row is written as. */
    actor: Actor | null | undefined
    /** Every unit (`kit.units`): a new organisation's `onTenantCreated` hooks. */
    units: readonly CoreUnit[]
    contracts: KitContracts
    /** Where the requester's notification goes, beyond its row; omitted, nowhere. */
    realtime?: Realtime
  }
): Promise<AccessRequest> {
  const request = await db.query.accessRequests.findFirst({
    where: eq(accessRequests.id, input.id),
  })
  if (!request) throw new NotFoundError('Access request not found')
  if (request.status !== 'pending') {
    throw new ConflictError('This request has already been decided', 'access_request_decided')
  }

  let tenantName: string | undefined
  let tenantId: string | undefined
  let userId = request.userId

  if (input.decision.decision === 'approve') {
    // A request lodged before the fence, from an address outside it, cannot be approved in.
    if (!emailDomainAllowed(cfg, request.email)) {
      throw new ForbiddenError(
        'This email address is not in a domain this app accepts',
        ERROR_CODES.emailDomainNotAllowed
      )
    }
    // A request lodged from the login page may predate any user row.
    if (!userId) {
      const existing = await db.query.users.findFirst({
        where: sql`lower(${users.email}) = ${request.email.toLowerCase()}`,
      })
      if (existing) userId = existing.id
      else {
        const [created] = await db
          .insert(users)
          .values({ email: request.email.toLowerCase(), name: nameFromEmail(request.email) })
          .returning()
        if (!created) throw new Error('decideAccessRequest: user insert returned no row')
        userId = created.id
      }
    }
    const approve = input.decision.approve
    if (approve.mode === 'join') {
      const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, approve.tenantId) })
      if (!tenant) throw new NotFoundError('Organisation not found')
      await db
        .insert(tenantUsers)
        .values({
          tenantId: tenant.id,
          userId,
          role: approve.role,
          invitedByUserId: input.admin.id,
        })
        .onConflictDoNothing()
      await markLetIn(db, userId)
      tenantId = tenant.id
      tenantName = tenant.name
    } else {
      const tenant = await createTenantForUser(db, {
        actor: input.actor,
        name: approve.name,
        slug: approve.slug,
        userId,
        role: 'owner',
        config: cfg,
        units: input.units,
        contracts: input.contracts,
      })
      tenantId = tenant.id
      tenantName = tenant.name
    }
  }

  const [decided] = await db
    .update(accessRequests)
    .set({
      status: input.decision.decision === 'approve' ? 'approved' : 'rejected',
      userId,
      decidedByUserId: input.admin.id,
      decidedAt: new Date(),
    })
    .where(eq(accessRequests.id, request.id))
    .returning()
  if (!decided) throw new NotFoundError('Access request not found')

  if (tenantId && userId) {
    await recordActivityAs(
      db,
      {
        tenantId,
        userId: input.admin.id,
        type: 'member.joined',
        subjectType: 'TenantMember',
        subjectId: userId,
        metadata: { via: 'access_request', accessRequestId: request.id },
      },
      input.actor
    )
    await notify(
      db,
      {
        tenantId,
        userId,
        type: 'access_request_decided',
        title: 'Your access request was approved',
        body: `You now have access to ${tenantName}.`,
        data: { accessRequestId: request.id },
      },
      input.realtime
    )
  }
  // The decision email is queued through the outbox: the row is already decided, delivery can lag
  // and retry. A rejection names no organisation, so its row has none.
  const message = accessRequestDecidedEmail(cfg, request.email, {
    approved: input.decision.decision === 'approve',
    tenantName,
    reason: input.decision.decision === 'reject' ? input.decision.reason : undefined,
  })
  await queueEmail(db, jobs, {
    ...message,
    reason: 'access_request_decided',
    tenantId: tenantId ?? null,
  })
  logger.info({ accessRequestId: request.id, to: request.email }, 'access request decided')
  return toAccessRequest(decided, tenantName ?? null)
}

// ---- Tenants --------------------------------------------------------------------------------

/**
 * How many people use the organisation: its memberships whose role `countsAsMember` in the app's
 * matrix (a visiting platform role does not). A stored role the matrix no longer holds still
 * counts, as it always did: only the roles the matrix marks as not members are left out.
 */
function memberCountSql(roles: RoleMatrix<string>) {
  const outside = Object.keys(roles.roles).filter(r => !roleProperties(roles, r).countsAsMember)
  const excluded = outside.length
    ? sql` AND tu.role NOT IN (${sql.join(
        outside.map(r => sql`${r}`),
        sql`, `
      )})`
    : sql``
  return sql<number>`(
  SELECT count(*)::int FROM tenant_users tu
  WHERE tu.tenant_id = ${tenants.id}${excluded}
)`
}

function toAdminTenant(row: typeof tenants.$inferSelect, memberCount: number): AdminTenantListItem {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    memberCount,
    seedDataCreated: row.seedDataCreated,
    lastAccessedAt: row.lastAccessedAt,
    createdAt: row.createdAt,
    externalOrgId: row.externalOrgId,
  }
}

/** `roles`: the app's matrix (whose roles count as members); the kit's when not given. */
export async function listAdminTenants(
  db: KitDatabase,
  query: AdminTenantListQuery,
  roles: RoleMatrix<string> = kitRoles
) {
  const { limit, offset } = pageWindow(query)
  const where = and(
    query.status ? eq(tenants.status, query.status) : undefined,
    query.q
      ? or(
          ilike(tenants.name, containsPattern(query.q)),
          ilike(tenants.slug, containsPattern(query.q))
        )
      : undefined
  )
  const [rows, [count]] = await Promise.all([
    db
      .select({ tenant: tenants, memberCount: memberCountSql(roles) })
      .from(tenants)
      .where(where)
      .orderBy(asc(tenants.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(tenants).where(where),
  ])
  return {
    items: rows.map(r => toAdminTenant(r.tenant, Number(r.memberCount))),
    total: asCount(count?.count),
  }
}

export async function getAdminTenant(
  db: KitDatabase,
  cfg: CoreConfig,
  tenantId: string,
  adminUserId: string,
  roles: RoleMatrix<string> = kitRoles
): Promise<AdminTenantDetail> {
  const [row] = await db
    .select({ tenant: tenants, memberCount: memberCountSql(roles) })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)
  if (!row) throw new NotFoundError('Organisation not found')
  const members = await db
    .select({
      userId: tenantUsers.userId,
      email: users.email,
      name: users.name,
      role: tenantUsers.role,
      isGlobalAdmin: users.isGlobalAdmin,
      blockedAt: users.blockedAt,
      joinedAt: tenantUsers.joinedAt,
    })
    .from(tenantUsers)
    .innerJoin(users, eq(users.id, tenantUsers.userId))
    .where(eq(tenantUsers.tenantId, tenantId))
    .orderBy(asc(tenantUsers.joinedAt))
  return {
    ...toAdminTenant(row.tenant, Number(row.memberCount)),
    members,
    supportAccess: members.some(m => m.userId === adminUserId && m.role === 'support'),
    idpManaged: isIdpManaged(cfg),
  }
}

/**
 * Link a tenant to the OIDC issuer's org, or unlink it (null). Linking is how a tenant made in the
 * app before IdP-managed tenancy (or by hand) becomes the one that org's sign-ins reconcile into;
 * left unlinked, the first sign-in with that org creates a second tenant. The next sign-in adopts
 * its `manual` admin and member rows; unlinking leaves the `idp` rows for the next sign-in to
 * remove. 409 `external_org_taken` when another tenant holds the org.
 */
export async function setTenantExternalOrg(
  db: KitDatabase,
  tenantId: string,
  externalOrgId: string | null,
  admin: User,
  /** Who links (`auth.actor`): what the activity row is written as. */
  actor: Actor | null | undefined
) {
  const holder = externalOrgId
    ? await db.query.tenants.findFirst({ where: eq(tenants.externalOrgId, externalOrgId) })
    : undefined
  if (holder && holder.id !== tenantId) throw externalOrgTaken(holder)
  const before = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  if (!before) throw new NotFoundError('Organisation not found')
  if (before.externalOrgId === externalOrgId) return before
  let row: typeof tenants.$inferSelect | undefined
  try {
    ;[row] = await db
      .update(tenants)
      .set({ externalOrgId })
      .where(eq(tenants.id, tenantId))
      .returning()
  } catch (err) {
    if (!isUniqueViolation(err) || !externalOrgId) throw err
    const taken = await db.query.tenants.findFirst({
      where: eq(tenants.externalOrgId, externalOrgId),
    })
    throw externalOrgTaken(taken)
  }
  if (!row) throw new NotFoundError('Organisation not found')
  await recordActivityAs(
    db,
    {
      tenantId,
      userId: admin.id,
      type: externalOrgId ? 'tenant.idp_linked' : 'tenant.idp_unlinked',
      subjectType: 'Tenant',
      subjectId: tenantId,
      metadata: { from: before.externalOrgId, to: externalOrgId },
    },
    actor
  )
  return row
}

function externalOrgTaken(holder: { name: string; slug: string } | undefined) {
  return new ConflictError(
    holder
      ? `${holder.name} (@${holder.slug}) is already linked to that org; unlink it first`
      : 'Another organisation is already linked to that org',
    ERROR_CODES.externalOrgTaken
  )
}

export interface SetTenantSuspendedInput {
  tenantId: string
  suspended: boolean
  admin: User
  /** Who suspends (`auth.actor`): what the activity row is written as. */
  actor: Actor | null | undefined
  env: RegisteredBindings
  /** The request's platform, handed to each unit's `onTenantSuspended`. */
  platform: Platform
  /**
   * The deployment's config, handed with the platform and the logger to each unit's
   * `onTenantStatusChanged` (`AfterCommitContext`). Omitted, those hooks are handed none.
   */
  config?: CoreConfig
  /** Every unit (`kit.units`), whose suspension and status hooks run, in list order. */
  units: readonly CoreUnit[]
  logger: AdminLogger
  realtime?: Realtime
}

/**
 * Suspend or reactivate an organisation. Suspending closes the tenant's sockets and then runs
 * every unit's `onTenantSuspended` — part of the suspend, so a throw fails it (the status stays
 * written): the kit's agents end the runs that are not executing, so a suspended organisation runs
 * no agents. Either way every unit's `onTenantStatusChanged` runs last, best-effort.
 */
export async function setTenantSuspended(db: KitDatabase, input: SetTenantSuspendedInput) {
  const { tenantId, suspended } = input
  const [row] = await db
    .update(tenants)
    .set({ status: suspended ? 'suspended' : 'active' })
    .where(eq(tenants.id, tenantId))
    .returning()
  forgetTenantStatus(db, tenantId)
  if (!row) throw new NotFoundError('Organisation not found')
  // Before the hooks, which may throw: the status is written, so its cached public pages must go.
  try {
    await bumpPublicSiteSwitches(input.platform.publicSiteSwitches, input.units)
  } catch (err) {
    input.logger.warn({ err, tenantId }, 'tenant status: public-site cache invalidation failed')
  }
  if (suspended) {
    closeTenantSockets(input.realtime, tenantId)
    await runTenantSuspendedHooks(db, tenantId, input.units, {
      platform: input.platform,
      realtime: input.realtime,
      logger: input.logger,
    })
  }
  await recordActivityAs(
    db,
    {
      tenantId,
      userId: input.admin.id,
      type: suspended ? 'tenant.suspended' : 'tenant.reactivated',
      subjectType: 'Tenant',
      subjectId: tenantId,
    },
    input.actor
  )
  const after = input.config && {
    platform: input.platform,
    config: input.config,
    logger: input.logger,
  }
  await runTenantStatusChangedHooks(
    db,
    tenantId,
    row.status,
    input.units,
    input.env,
    input.logger,
    after
  )
  return row
}

/** Mint (or keep) a `support` membership and point the admin's session at the tenant. */
export async function enterSupport(
  db: KitDatabase,
  tenantId: string,
  admin: User,
  sessionId: string,
  /** The admin as an actor (`auth.actor`): what the `support.entered` row is written as. */
  actor: Actor | null | undefined
) {
  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  if (!tenant) throw new NotFoundError('Organisation not found')
  const existing = await db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, admin.id)),
  })
  if (!existing) {
    await db.insert(tenantUsers).values({ tenantId, userId: admin.id, role: 'support' })
    await markLetIn(db, admin.id)
    await recordActivityAs(
      db,
      {
        tenantId,
        userId: admin.id,
        type: 'support.entered',
        subjectType: 'TenantMember',
        subjectId: admin.id,
      },
      actor
    )
  }
  await updateSelectedTenant(db, sessionId, tenantId)
  return tenant
}

/**
 * Remove the `support` row (a real membership is left alone) and unpin the session, in one
 * transaction with the activity line and the units' `onMembershipEnded`.
 */
export async function leaveSupport(
  db: KitDatabase,
  input: {
    tenantId: string
    admin: User
    sessionId: string
    /** The admin as an actor (`auth.actor`): what the `support.left` row is written as. */
    actor: Actor | null | undefined
    /** Every unit (`kit.units`): their `onMembershipEnded` runs in the leave's transaction. */
    units: readonly CoreUnit[]
    /**
     * The request's platform, config and logger: each unit's `beforeMembershipEnded` runs before
     * the transaction when given. Omitted, none runs.
     */
    after?: AfterCommitContext
    realtime?: Realtime
  }
) {
  const { tenantId, admin } = input
  // Before the transaction (network calls), and only when there is a support row to end.
  await runBeforeSupportEnded(db, {
    userId: admin.id,
    actorUserId: admin.id,
    actor: input.actor ?? undefined,
    units: input.units,
    after: input.after,
    tenantId,
  })
  const removed = await db.transaction(async tx => {
    const rows = await tx
      .delete(tenantUsers)
      .where(
        and(
          eq(tenantUsers.tenantId, tenantId),
          eq(tenantUsers.userId, admin.id),
          eq(tenantUsers.role, 'support')
        )
      )
      .returning({ userId: tenantUsers.userId })
    if (rows.length > 0) {
      await runMembershipEndedHooks(tx, input.units, {
        userId: admin.id,
        tenantId,
        reason: 'member_removed',
        actorUserId: admin.id,
      })
      await recordActivityAs(
        tx,
        {
          tenantId,
          userId: admin.id,
          type: 'support.left',
          subjectType: 'TenantMember',
          subjectId: admin.id,
        },
        input.actor
      )
    }
    await tx
      .update(userSessions)
      .set({ selectedTenantId: null })
      .where(and(eq(userSessions.id, input.sessionId), eq(userSessions.selectedTenantId, tenantId)))
    return rows.length > 0
  })
  if (removed) closeUserSockets(input.realtime, tenantId, admin.id)
  return { removed }
}

// ---- Users ----------------------------------------------------------------------------------

const tenantCountSql = sql<number>`(SELECT count(*)::int FROM tenant_users tu WHERE tu.user_id = ${users.id})`

function toAdminUser(row: User, tenantCount: number): AdminUserListItem {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    isGlobalAdmin: row.isGlobalAdmin,
    emailVerifiedAt: row.emailVerifiedAt,
    lastLoginAt: row.lastLoginAt,
    blockedAt: row.blockedAt,
    blockedSource: row.blockedAt ? (row.blockedSource ?? 'manual') : null,
    tenantCount,
    createdAt: row.createdAt,
  }
}

export async function listAdminUsers(db: KitDatabase, query: AdminUserListQuery) {
  const { limit, offset } = pageWindow(query)
  const filters = [
    query.q
      ? or(
          ilike(users.email, containsPattern(query.q)),
          ilike(users.name, containsPattern(query.q))
        )
      : undefined,
    query.filter === 'global_admin' ? eq(users.isGlobalAdmin, true) : undefined,
    query.filter === 'blocked' ? isNotNull(users.blockedAt) : undefined,
    query.filter === 'no_tenant' ? sql`${tenantCountSql} = 0` : undefined,
    query.tenantId
      ? inArray(
          users.id,
          db
            .select({ id: tenantUsers.userId })
            .from(tenantUsers)
            .where(eq(tenantUsers.tenantId, query.tenantId))
        )
      : undefined,
  ]
  const where = and(...filters)
  const [rows, [count]] = await Promise.all([
    db
      .select({ user: users, tenantCount: tenantCountSql })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(users).where(where),
  ])
  return {
    items: rows.map(r => toAdminUser(r.user, Number(r.tenantCount))),
    total: asCount(count?.count),
  }
}

export async function getAdminUser(db: KitDatabase, userId: string): Promise<AdminUserDetail> {
  const [row] = await db
    .select({ user: users, tenantCount: tenantCountSql })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  if (!row) throw new NotFoundError('User not found')
  const [memberships, providers] = await Promise.all([
    db
      .select({
        tenantId: tenantUsers.tenantId,
        name: tenants.name,
        slug: tenants.slug,
        role: tenantUsers.role,
        joinedAt: tenantUsers.joinedAt,
      })
      .from(tenantUsers)
      .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
      .where(eq(tenantUsers.userId, userId))
      .orderBy(asc(tenantUsers.joinedAt)),
    db
      .select({ provider: oauthProviders.provider, createdAt: oauthProviders.createdAt })
      .from(oauthProviders)
      .where(eq(oauthProviders.userId, userId)),
  ])
  return { ...toAdminUser(row.user, Number(row.tenantCount)), memberships, providers }
}

export async function setGlobalAdmin(
  db: KitDatabase,
  input: {
    userId: string
    isGlobalAdmin: boolean
    actor: User
    /** The acting admin as an actor (`auth.actor`): what an ended support row is written as. */
    actingAs: Actor | null | undefined
    /** Every unit (`kit.units`): an ended support row runs their `onMembershipEnded`. */
    units: readonly CoreUnit[]
    /** Each unit's `beforeMembershipEnded` runs for an ended support row when given. */
    after?: AfterCommitContext
    realtime?: Realtime
  }
) {
  const target = await db.query.users.findFirst({ where: eq(users.id, input.userId) })
  if (!target) throw new NotFoundError('User not found')
  if (!input.isGlobalAdmin && target.isGlobalAdmin) {
    const [row] = await db
      .select({ count: sql`count(*)` })
      .from(users)
      .where(eq(users.isGlobalAdmin, true))
    if (asCount(row?.count) <= 1) {
      throw new ConflictError('At least one global admin must remain', 'last_global_admin')
    }
  }
  if (target.isGlobalAdmin === input.isGlobalAdmin) return target
  // Before the transaction: the units' revocations at outside services (network calls).
  if (!input.isGlobalAdmin) {
    await runBeforeSupportEnded(db, {
      userId: input.userId,
      actorUserId: input.actor.id,
      actor: input.actingAs ?? undefined,
      units: input.units,
      after: input.after,
    })
  }
  // A grant made here is `manual`, so a sign-in without the issuer's global-admin claim never
  // clears it.
  const { updated, endedTenantIds } = await db.transaction(async tx => {
    const [row] = await tx
      .update(users)
      .set({
        isGlobalAdmin: input.isGlobalAdmin,
        globalAdminSource: input.isGlobalAdmin ? 'manual' : null,
        // Taken away as much as given: whoever loses the role was one of the platform's people.
        externalOnly: false,
      })
      .where(eq(users.id, input.userId))
      .returning()
    const ended = input.isGlobalAdmin
      ? []
      : await endSupportMemberships(tx, {
          userId: input.userId,
          actorUserId: input.actor.id,
          actor: input.actingAs,
          units: input.units,
        })
    return { updated: row, endedTenantIds: ended }
  })
  closeUserSockets(input.realtime, endedTenantIds, input.userId)
  return updated ?? target
}

/**
 * Blocking deletes every session — the account is out immediately, not at the next expiry. A block
 * set here is `manual`, so an identity provider's reactivation (`provisionFor().setMembership`)
 * never lifts it; it also turns an IdP's block into a manual one. Unblocking clears either.
 * Blocking also revokes every pending invitation the person issued, in the same transaction;
 * unblocking restores none.
 */
export async function setUserBlocked(
  db: KitDatabase,
  input: {
    userId: string
    blocked: boolean
    /** Every unit (`kit.units`): a block runs their `onMembershipEnded` in its transaction. */
    units: readonly CoreUnit[]
    /** Handed to each unit's `afterMembershipEnded` once a block has committed; absent, none runs. */
    after?: AfterCommitContext
    realtime?: Realtime
  }
) {
  const { updated, revoked } = await db.transaction(async tx => {
    const [row] = await tx
      .update(users)
      .set(
        input.blocked
          ? { blockedAt: new Date(), blockedSource: 'manual' }
          : { blockedAt: null, blockedSource: null }
      )
      .where(eq(users.id, input.userId))
      .returning()
    if (!row) throw new NotFoundError('User not found')
    // A blocked person issues nothing: their pending invitations end with the block.
    const revoked = input.blocked ? await revokeEveryInvitationIssuedBy(tx, input.userId) : []
    // ...and so does whatever the units end with a membership (the kit's MCP: every AI-client
    // connection of theirs, in every organisation). Unblocking restores none.
    if (input.blocked) {
      await runMembershipEndedHooks(tx, input.units, {
        userId: input.userId,
        reason: 'blocked',
      })
    }
    return { updated: row, revoked }
  })
  for (const tenantId of new Set(revoked.map(r => r.tenantId))) {
    nudge(input.realtime, realtimeEvent('invitation.changed', tenantId))
  }
  if (input.blocked) {
    await deleteUserSessions(db, input.userId)
    closeUserSockets(input.realtime, await userTenantIds(db, input.userId), input.userId)
    const ending = { userId: input.userId, reason: 'blocked' as const }
    await runAfterMembershipEndedHooks(db, input.units, [ending], input.after)
  }
  return updated
}
