/**
 * IdP-managed tenancy (`OIDC_MANAGED_TENANCY=true`, docs/CONCEPTS.md §2): the OIDC issuer says
 * which of its orgs the person may use THIS app in, with what role, and the app mirrors that as
 * tenants and memberships. Two ways in, one set of rules:
 *
 * - **On every sign-in** the OIDC callback runs `reconcileIdpClaims`, before `completeLogin` — it
 *   cannot live in `admitUser`, because a user who already has a provider link never reaches it.
 * - **Between sign-ins** `applyIdentityEvent` applies the issuer's signed identity events
 *   (`identity/idp/identity-events-router.ts`), each doing the part of a reconcile that event
 *   describes.
 *
 * What a reconcile does, idempotently:
 * - **Tenants.** Each org in the orgs claim (`OIDC_ORGS_CLAIM`) is the tenant whose
 *   `external_org_id` is the org id. On first sight an unlinked tenant whose slug is the claim's
 *   slug is linked to the org (a tenant made in the app by hand, or before managed tenancy);
 *   otherwise one is created (named from the claim, slug from the claim's slug or name made
 *   unique). It is renamed when the claim's name changes. A tenant created here
 *   has NO owner: `owner` is an app-local decision this module never writes, so the last-owner
 *   guard only ever sees owners a person made.
 * - **Memberships.** `tenant_users` with `source = 'idp'` and the role from `OIDC_ROLE_MAP`; an org
 *   whose role is not in the map is skipped. An existing `manual` admin/member row is adopted
 *   (becomes `idp`); an `owner` or `support` row is left exactly as it is. `idp` rows are read-only
 *   in the app (409 `idp_managed`).
 * - **Removal.** An `idp` row whose tenant is not among the claims' orgs is deleted, with the
 *   member's per-tenant settings, and every session pinned to that tenant is unpinned. `manual`
 *   rows are never touched.
 * - **Global admin.** `OIDC_GLOBAL_ADMIN_CLAIM` true sets `is_global_admin` with
 *   `global_admin_source = 'idp'`; the claim going clears it, but only when the issuer granted it.
 * - **Access requests.** A person the claims give a tenant has any pending access request closed —
 *   the "waiting for an administrator" state is never right for them.
 *
 * Ordering: a sign-in stamps `idp_synced_at` on the tenants and memberships it reconciles, and an
 * event stamps its `occurredAt`. An event older than the stamp on what it would change is stale
 * (the issuer has said something newer since) and is skipped, so events apply in any order, and a
 * retried event, whose `occurredAt` equals the stamp it left, changes nothing.
 */

import {
  type IdentityEvent,
  type IdentityPersonRef,
  type IdpAppRole,
  type IdpOrgClaim,
  idpOrgsClaimSchema,
} from '@rocketflare/kit-contracts/identity/internal/idp'
import type { MembershipRole, MembershipSource } from '@rocketflare/kit-contracts/org/tenants'
import { and, eq, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../../activity/activity'
import { type CoreConfig, isIdpManaged } from '../../../config'
import { isUniqueViolation, type KitDatabase } from '../../../db/client'
import { ConflictError } from '../../../http/errors'
import type { Logger } from '../../../observability/logger'
import { recordDeparture } from '../../../org/departures'
import { createTenantForUser, uniqueSlug } from '../../../org/internal/tenant-creation'
import { forgetTenantStatus } from '../../../org/internal/tenant-status'
import { revokeInvitationsIssuedBy } from '../../../org/invitations'
import { endSupportMemberships, runBeforeSupportEnded } from '../../../org/members'
import { roleMatrixIfAny } from '../../../permissions/internal/abilities'
import { externalRoles, staffRoles } from '../../../permissions/roles'
import type { HostSlice } from '../../../platform/host'
import { closeUserSockets, type Realtime } from '../../../realtime/internal/realtime'
import {
  accessRequests,
  oauthProviders,
  type Tenant,
  tenants,
  tenantUserSettings,
  tenantUsers,
  type User,
  userSessions,
  users,
} from '../../../schema'
import {
  runAfterMembershipEndedHooks,
  runBeforeMembershipEndedHooks,
  runMembershipEndedHooks,
} from '../../../units/unit-hooks'
import type { AfterCommitContext, CoreUnit } from '../../../units/units'
import { findUserByEmail } from '../../admission'
import { isStaffRole, markLetIn } from '../../external-only'
import { findProviderLink } from '../../providers/oauth-providers'
import {
  deleteUserSessions,
  deleteUserSessionsInTenant,
  userTenantIds,
} from '../../sessions/internal/sessions'
import { deleteSiteSessionsOf } from '../../sessions/internal/site-sessions'
import { endSiteLinksOf } from '../../sign-in/site-links'

export type IdpLogger = Pick<Logger, 'info' | 'warn'>

export type IdpTenancyConfig = Pick<
  CoreConfig,
  | 'OIDC_ISSUER'
  | 'OIDC_ORGS_CLAIM'
  | 'OIDC_ROLE_MAP'
  | 'OIDC_ADMIT_CLAIM'
  | 'OIDC_GLOBAL_ADMIN_CLAIM'
>

/** What a verified id_token says about the person's tenancy. */
export interface IdpClaims {
  /** The orgs whose role maps to an app role, each with that app role. */
  orgs: Array<IdpOrgClaim & { appRole: IdpAppRole }>
  /** `OIDC_ADMIT_CLAIM` is true. */
  admit: boolean
  /** `OIDC_GLOBAL_ADMIN_CLAIM` is true. */
  globalAdmin: boolean
  /**
   * When the issuer said all this: the token's `iat`, never later than now. A row an identity event
   * stamped after it keeps the event's word.
   */
  issuedAt: Date
}

/**
 * The tenancy claims of a VERIFIED id_token payload, or null — logged — when the orgs claim is
 * missing or malformed. Null means "ignore the claims": the sign-in proceeds as plain OIDC and
 * nothing is reconciled, so a broken token can never strip someone's memberships.
 */
export function readIdpClaims(
  cfg: IdpTenancyConfig,
  payload: Record<string, unknown> | undefined,
  logger: IdpLogger
): IdpClaims | null {
  const parsed = idpOrgsClaimSchema.safeParse(payload?.[cfg.OIDC_ORGS_CLAIM])
  if (!parsed.success) {
    logger.warn(
      {
        claim: cfg.OIDC_ORGS_CLAIM,
        present: payload ? cfg.OIDC_ORGS_CLAIM in payload : false,
        issues: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`),
      },
      'IdP-managed tenancy: the orgs claim is missing or malformed — ignored'
    )
    return null
  }
  const orgs: IdpClaims['orgs'] = []
  for (const org of parsed.data) {
    const appRole = cfg.OIDC_ROLE_MAP[org.role]
    if (appRole) orgs.push({ ...org, appRole })
    else logger.warn({ orgId: org.id, role: org.role }, 'IdP-managed tenancy: unmapped role')
  }
  const flag = (name: string | undefined) => Boolean(name && payload?.[name] === true)
  const iat = typeof payload?.iat === 'number' ? payload.iat * 1000 : Number.NaN
  return {
    orgs,
    admit: flag(cfg.OIDC_ADMIT_CLAIM),
    globalAdmin: flag(cfg.OIDC_GLOBAL_ADMIN_CLAIM),
    issuedAt: new Date(Number.isFinite(iat) ? Math.min(iat, Date.now()) : Date.now()),
  }
}

/**
 * Whether the person holds a right the issuer granted: an `idp` membership, or global admin with
 * `global_admin_source = 'idp'`.
 */
export async function holdsIdpRights(
  db: KitDatabase,
  user: Pick<User, 'id' | 'isGlobalAdmin' | 'globalAdminSource'>
): Promise<boolean> {
  if (user.isGlobalAdmin && user.globalAdminSource === 'idp') return true
  const row = await db.query.tenantUsers.findFirst({
    columns: { tenantId: true },
    where: and(eq(tenantUsers.userId, user.id), eq(tenantUsers.source, 'idp')),
  })
  return row !== undefined
}

/**
 * Under IdP-managed tenancy, a person holding issuer-granted rights (`holdsIdpRights`) signs in
 * through OIDC only, where every sign-in reconciles those rights from fresh claims. A magic link,
 * Google, Microsoft or dev login would seat them on the rights as last reconciled, so each asks
 * this first and refuses with `oidc_only`. `undefined` (no such person yet) is never refused.
 */
export async function refusesNonOidcSignIn(
  db: KitDatabase,
  cfg: CoreConfig,
  user: Pick<User, 'id' | 'isGlobalAdmin' | 'globalAdminSource'> | undefined
): Promise<boolean> {
  return user !== undefined && isIdpManaged(cfg) && (await holdsIdpRights(db, user))
}

/** The claims admit this person: an org, the admit claim, or the global-admin claim. */
export function idpClaimsAdmit(claims: IdpClaims): boolean {
  return claims.orgs.length > 0 || claims.admit || claims.globalAdmin
}

export interface IdpReconcileResult {
  user: User
  /** The tenants the claims grant, in claim order (each now has a membership or an owner row). */
  tenantIds: string[]
  /** Tenants whose `idp` membership this reconcile removed. */
  removedTenantIds: string[]
}

/** Reconcile tenants, memberships and the global-admin flag from verified claims. */
export async function reconcileIdpClaims(
  db: KitDatabase,
  user: User,
  claims: IdpClaims,
  logger: IdpLogger,
  /** The app's units and contracts (`kit`): a new tenant's hooks, a removal's membership hooks. */
  host: HostSlice<'features'>,
  /** The deployment's config: a tenant created here hands its hooks its own features. */
  cfg: CoreConfig,
  realtime?: Realtime,
  /** Handed to each unit's `afterMembershipEnded` once a removal has committed; absent, none runs. */
  after?: AfterCommitContext
): Promise<IdpReconcileResult> {
  const at = claims.issuedAt
  const tenantIds: string[] = []
  const seen = new Set<string>()
  for (const org of claims.orgs) {
    if (seen.has(org.id)) continue
    seen.add(org.id)
    const tenant = await ensureOrgTenant(db, user, org, cfg, host, logger, at)
    await upsertIdpMembership(db, {
      tenantId: tenant.id,
      userId: user.id,
      role: org.appRole,
      syncedAt: at,
      units: host.units,
      logger,
    })
    tenantIds.push(tenant.id)
  }

  const removedTenantIds = await removeIdpMemberships(
    db,
    { userId: user.id, exceptTenantIds: tenantIds },
    host.units,
    after,
    realtime
  )
  const updated = await reconcileGlobalAdmin(
    db,
    user,
    { globalAdmin: claims.globalAdmin, units: host.units, after },
    logger,
    realtime
  )
  if (tenantIds.length > 0) await closePendingAccessRequests(db, user.email)
  return { user: updated, tenantIds, removedTenantIds }
}

/** How many times a first sign-in tries to create an org's tenant before it gives up. */
const TENANT_CREATE_ATTEMPTS = 5

/**
 * The tenant mirroring `org`: found by `external_org_id` and renamed to the claim; else the
 * unlinked tenant whose slug is the claim's, linked to the org; else created.
 */
async function ensureOrgTenant(
  db: KitDatabase,
  user: User,
  org: IdpClaims['orgs'][number],
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  logger: IdpLogger,
  at: Date
): Promise<Tenant> {
  for (let attempt = 1; ; attempt++) {
    const existing = await findOrgTenant(db, org.id)
    if (existing) {
      // An `org.renamed` event newer than the token keeps its name.
      const [synced] = await db
        .update(tenants)
        .set(
          existing.name === org.name
            ? { idpSyncedAt: at }
            : { name: org.name, idpSyncedAt: at, updatedAt: new Date() }
        )
        .where(
          and(
            eq(tenants.id, existing.id),
            or(isNull(tenants.idpSyncedAt), lte(tenants.idpSyncedAt, at))
          )
        )
        .returning()
      forgetTenantStatus(db, existing.id)
      return synced ?? existing
    }
    if (org.slug && (await linkTenantBySlug(db, org.id, org.slug, logger))) continue
    try {
      return await createOrgTenant(db, user, org, cfg, host, logger, at)
    } catch (err) {
      // Another first sign-in to the same org made it (found on the next pass), or another org
      // took the same free slug (the next pass picks again).
      const clash =
        isUniqueViolation(err) || (err instanceof ConflictError && err.code === 'slug_taken')
      if (!clash || attempt >= TENANT_CREATE_ATTEMPTS) throw err
    }
  }
}

/** A new tenant for an issuer org; the founding row is the person's `idp` membership. */
async function createOrgTenant(
  db: KitDatabase,
  user: User,
  org: IdpClaims['orgs'][number],
  cfg: CoreConfig,
  host: HostSlice<'features'>,
  logger: IdpLogger,
  now: Date
): Promise<Tenant> {
  // Never `owner` (see the header).
  const created = await createTenantForUser(db, {
    actor: null,
    name: org.name,
    slug: await uniqueSlug(db, org.slug ?? org.name),
    userId: user.id,
    role: org.appRole,
    source: 'idp',
    externalOrgId: org.id,
    config: cfg,
    idpSyncedAt: now,
    units: host.units,
    contracts: host.contracts,
  })
  logger.info(
    { tenantId: created.id, externalOrgId: org.id },
    'IdP-managed tenancy: created the tenant for an issuer org'
  )
  return created
}

/**
 * Link the unlinked tenant whose slug is the org's to the org (decided: the issuer's slug is
 * trusted to name the tenant made for it in the app, by hand or before managed tenancy). A tenant
 * already linked to another org is never taken. Returns whether one was linked; a concurrent
 * sign-in that linked or created the org's tenant first is found by the caller's next pass.
 */
async function linkTenantBySlug(
  db: KitDatabase,
  externalOrgId: string,
  slug: string,
  logger: IdpLogger
): Promise<boolean> {
  try {
    const [linked] = await db
      .update(tenants)
      .set({ externalOrgId, updatedAt: new Date() })
      .where(and(eq(tenants.slug, slug), isNull(tenants.externalOrgId)))
      .returning({ id: tenants.id })
    if (!linked) return false
    logger.info(
      { tenantId: linked.id, externalOrgId, slug },
      'IdP-managed tenancy: linked the existing tenant with the org slug'
    )
    return true
  } catch (err) {
    if (isUniqueViolation(err)) return true
    throw err
  }
}

async function findOrgTenant(db: KitDatabase, externalOrgId: string): Promise<Tenant | undefined> {
  return db.query.tenants.findFirst({ where: eq(tenants.externalOrgId, externalOrgId) })
}

/**
 * Whether a membership is an external user's, or may have been: no identity provider makes staff
 * of one, though an admin may by hand. A role the app no longer declares counts, unless the row is
 * the provider's own (`idp`): no provider can grant an external role, so that person was staff, and
 * its next word is what moves them to a role that exists.
 */
function heldOutsideStaff(
  units: readonly CoreUnit[],
  row: { role: string; source: MembershipSource }
): boolean {
  const matrix = roleMatrixIfAny(units)
  if (!matrix || staffRoles(matrix).includes(row.role)) return false
  return row.source !== 'idp' || externalRoles(matrix).includes(row.role)
}

/**
 * Insert or update the `idp` row; an `owner` or `support` row is the app's and stays as is, and so
 * does the row of a person who is not staff ({@link heldOutsideStaff}). Each write applies only to
 * the row as read and never over a stamp newer than `syncedAt` (default: now), so an owner promotion
 * or an identity event in between wins; a row removed in between is inserted again, since the caller
 * grants it.
 *
 * Tenant-explicit and trusting: the CALLER has proved the issuer's right to name this tenant (the
 * OIDC reconcile from verified claims, a plugin from its own connection —
 * `@rocketflare/kit-sdk/identity`).
 */
export async function upsertIdpMembership(
  db: KitDatabase,
  input: {
    tenantId: string
    userId: string
    role: IdpAppRole
    syncedAt?: Date
    /** The app's units: whose role matrix says which roles are staff's. */
    units: readonly CoreUnit[]
    logger: IdpLogger
  }
): Promise<void> {
  const { tenantId, userId, role } = input
  const at = input.syncedAt ?? new Date()
  const row = and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId))
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await db.query.tenantUsers.findFirst({ where: row })
    if (!current) {
      const [inserted] = await db
        .insert(tenantUsers)
        .values({ tenantId, userId, role, source: 'idp', idpSyncedAt: at })
        .onConflictDoNothing()
        .returning({ userId: tenantUsers.userId })
      if (!inserted) continue
      await markLetIn(db, userId)
      await recordActivityAs(
        db,
        {
          tenantId,
          userId,
          type: 'member.joined',
          subjectType: 'TenantMember',
          subjectId: userId,
          metadata: { via: 'idp', role },
        },
        null
      )
      return
    }
    if (current.role === 'owner' || current.role === 'support') return
    if (heldOutsideStaff(input.units, current)) {
      input.logger.warn(
        { tenantId, userId, role: current.role, granted: role },
        'IdP membership not written: the person holds a role that is not staff here'
      )
      return
    }
    const [updated] = await db
      .update(tenantUsers)
      .set({ role, source: 'idp', idpSyncedAt: at })
      .where(
        and(
          row,
          eq(tenantUsers.role, current.role),
          eq(tenantUsers.source, current.source),
          or(isNull(tenantUsers.idpSyncedAt), lte(tenantUsers.idpSyncedAt, at))
        )
      )
      .returning({ userId: tenantUsers.userId })
    if (updated) {
      await markLetIn(db, userId)
      if (current.role !== role) {
        await recordActivityAs(
          db,
          {
            tenantId,
            userId,
            type: 'member.role_changed',
            subjectType: 'TenantMember',
            subjectId: userId,
            metadata: { from: current.role, to: role, via: 'idp' },
          },
          null
        )
      }
      return
    }
    // Not updated: changed since the read (it stays) or removed since (insert it on the next pass).
    if (await db.query.tenantUsers.findFirst({ where: row })) return
  }
}

/** The row has not heard from the issuer since `at` (or `at` is absent: a sign-in decides). */
function staleBefore(at: Date | undefined) {
  return at ? or(isNull(tenantUsers.idpSyncedAt), lt(tenantUsers.idpSyncedAt, at)) : undefined
}

/**
 * Remove one person's `idp` membership of one tenant (never a `manual`, `owner` or `support`
 * row), with their per-tenant settings, and unpin their sessions selected to it. `syncedAt` spares
 * a row stamped after it (an event's `occurredAt`); absent, the row goes whatever its stamp.
 * Returns whether a row was removed. Same trust contract as `upsertIdpMembership`.
 */
export async function removeIdpMembership(
  db: KitDatabase,
  input: {
    tenantId: string
    userId: string
    syncedAt?: Date
    /** Every unit (`kit.units`): their `onMembershipEnded` runs in the removal's transaction. */
    units: readonly CoreUnit[]
    /** Handed to each unit's `afterMembershipEnded` once the removal has committed; absent, none runs. */
    after?: AfterCommitContext
  },
  realtime?: Realtime
): Promise<boolean> {
  const removed = await removeIdpMemberships(
    db,
    { tenantId: input.tenantId, userId: input.userId, before: input.syncedAt },
    input.units,
    input.after,
    realtime
  )
  return removed.length > 0
}

/** What `deprovisionIdpMember` did. */
export interface IdpDeprovisionResult {
  /** An `idp` membership was removed by this call. */
  removed: boolean
  /** Sessions pinned to the tenant that were deleted. */
  sessionsEnded: number
  /**
   * The membership the IdP does not speak for and that was therefore left as is — a `manual`
   * row, or an `owner` / `support` one — else null (no row, or the `idp` row just removed).
   */
  retained: { role: MembershipRole; source: MembershipSource } | null
}

/**
 * A leaver, for ONE tenant (SCIM `active: false`, a directory sync): remove their `idp`
 * membership there AND end their sessions pinned to it. Nothing global — no `blocked_at`, no
 * other tenant's sessions or memberships — because a tenant's IdP speaks for that tenant only.
 * Their API keys in the tenant stop working with the membership (`validateApiKey` joins it).
 * (`TENANCY_MODE=single` adds a block on top — `blockDeprovisioned`, decided by the caller,
 * `provisionFor().deprovision`.)
 *
 * A membership the IdP does not own (`manual`, `owner`, `support`) is left with its sessions,
 * and reported in `retained`. Idempotent: a repeat finds nothing to remove and nothing pinned.
 * Sessions go FIRST — removing the row unpins them, after which they could not be told apart.
 * Same trust contract as `upsertIdpMembership`.
 */
export async function deprovisionIdpMember(
  db: KitDatabase,
  input: {
    tenantId: string
    userId: string
    units: readonly CoreUnit[]
    /** Handed to each unit's `afterMembershipEnded` once a removal has committed. */
    after?: AfterCommitContext
  },
  realtime?: Realtime
): Promise<IdpDeprovisionResult> {
  const { tenantId, userId, units, after } = input
  const row = await db.query.tenantUsers.findFirst({
    columns: { role: true, source: true },
    where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)),
  })
  if (row && (row.source !== 'idp' || row.role === 'owner' || row.role === 'support')) {
    return { removed: false, sessionsEnded: 0, retained: row }
  }
  const sessionsEnded = await deleteUserSessionsInTenant(db, userId, tenantId)
  const removed = row ? await removeIdpMembership(db, { tenantId, userId, units, after }) : false
  if (removed || sessionsEnded > 0) closeUserSockets(realtime, tenantId, userId)
  return { removed, sessionsEnded, retained: null }
}

/**
 * `TENANCY_MODE=single`: the one tenant IS the deployment, so a leaver the IdP deprovisions there
 * is BLOCKED, with `blocked_source = source` (`plugin:<id>`), and every session of theirs ends —
 * otherwise any other sign-in method would let them straight back in. A person already blocked
 * keeps the block they have (an admin's `manual` one stays manual). Answers the sessions ended.
 * The caller decides whether the IdP speaks for the person (`provisionFor().deprovision`).
 */
export async function blockDeprovisioned(
  db: KitDatabase,
  input: {
    userId: string
    source: `plugin:${string}`
    /** Every unit (`kit.units`): a block runs their `onMembershipEnded` in its transaction. */
    units: readonly CoreUnit[]
    /** Handed to each unit's `afterMembershipEnded` once the block has committed. */
    after?: AfterCommitContext
  },
  realtime?: Realtime
): Promise<number> {
  await db.transaction(async tx => {
    await tx
      .update(users)
      .set({ blockedAt: new Date(), blockedSource: input.source, updatedAt: new Date() })
      .where(and(eq(users.id, input.userId), isNull(users.blockedAt)))
    // What the units end with a block (the kit's MCP: every AI-client connection), everywhere.
    await runMembershipEndedHooks(tx, input.units, {
      userId: input.userId,
      reason: 'blocked',
    })
  })
  const ended = await deleteUserSessions(db, input.userId)
  closeUserSockets(realtime, await userTenantIds(db, input.userId), input.userId)
  const ending = { userId: input.userId, reason: 'blocked' as const }
  await runAfterMembershipEndedHooks(db, input.units, [ending], input.after)
  return ended
}

/**
 * The IdP reactivated the person (`provisionFor().setMembership`): lift a block THIS source set,
 * and nothing else — a `manual` block, or another plugin's, stays. `true` when one was lifted.
 */
export async function liftIdpBlock(
  db: KitDatabase,
  input: { userId: string; source: `plugin:${string}` }
): Promise<boolean> {
  const lifted = await db
    .update(users)
    .set({ blockedAt: null, blockedSource: null, updatedAt: new Date() })
    .where(and(eq(users.id, input.userId), eq(users.blockedSource, input.source)))
    .returning({ id: users.id })
  return lifted.length > 0
}

/**
 * Delete `idp` rows matching the filter, with the member's per-tenant settings, and unpin the
 * sessions pinned to those tenants. `before` (an event's `occurredAt`) spares rows a later sign-in
 * or event has stamped. Returns the tenant of each row removed. Once committed, each unit's
 * `afterMembershipEnded` runs once with every row removed: one act, however many memberships.
 */
async function removeIdpMemberships(
  db: KitDatabase,
  filter: { userId?: string; tenantId?: string; exceptTenantIds?: string[]; before?: Date },
  units: readonly CoreUnit[],
  after: AfterCommitContext | undefined,
  realtime?: Realtime
): Promise<string[]> {
  const stale = await db
    .select({
      tenantId: tenantUsers.tenantId,
      userId: tenantUsers.userId,
      role: tenantUsers.role,
    })
    .from(tenantUsers)
    .where(
      and(
        eq(tenantUsers.source, 'idp'),
        filter.userId ? eq(tenantUsers.userId, filter.userId) : undefined,
        filter.tenantId ? eq(tenantUsers.tenantId, filter.tenantId) : undefined,
        filter.exceptTenantIds?.length
          ? notInArray(tenantUsers.tenantId, filter.exceptTenantIds)
          : undefined,
        staleBefore(filter.before)
      )
    )
  if (stale.length === 0) return []
  // Before the transaction (network calls): each candidate's `beforeMembershipEnded`. A row a later
  // sign-in stamps is then spared by the check below, and keeps a connection that was revoked.
  for (const { tenantId, userId } of stale) {
    await runBeforeMembershipEndedHooks(
      db,
      { userId, tenantId, reason: 'member_removed' },
      { after, units }
    )
  }
  const removed: { tenantId: string; userId: string }[] = []
  await db.transaction(async tx => {
    for (const { tenantId, userId, role } of stale) {
      // Before the membership is locked, which is the order a visitor's link takes the two in.
      if (isStaffRole(units, role)) await markLetIn(tx, userId)
      const row = and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId))
      // The staleness check again: a sign-in or event that stamped the row since the read wins.
      const [gone] = await tx
        .delete(tenantUsers)
        .where(and(row, eq(tenantUsers.source, 'idp'), staleBefore(filter.before)))
        .returning({ userId: tenantUsers.userId })
      if (!gone) continue
      removed.push({ tenantId, userId })
      await recordDeparture(tx, { tenantId, userId, how: 'idp_removed' })
      await tx
        .delete(tenantUserSettings)
        .where(
          and(eq(tenantUserSettings.tenantId, tenantId), eq(tenantUserSettings.userId, userId))
        )
      await deleteSiteSessionsOf(tx, { tenantId, userId })
      // A session pinned to a tenant the person just lost falls back to another membership.
      await tx
        .update(userSessions)
        .set({ selectedTenantId: null })
        .where(and(eq(userSessions.userId, userId), eq(userSessions.selectedTenantId, tenantId)))
      await revokeInvitationsIssuedBy(tx, { tenantId, userId })
      await endSiteLinksOf(tx, { tenantId, userId })
      await runMembershipEndedHooks(tx, units, {
        userId,
        tenantId,
        reason: 'member_removed',
      })
    }
  })
  for (const { tenantId, userId } of removed) {
    closeUserSockets(realtime, tenantId, userId)
    await recordActivityAs(
      db,
      {
        tenantId,
        userId,
        type: 'member.removed',
        subjectType: 'TenantMember',
        subjectId: userId,
        metadata: { via: 'idp' },
      },
      null
    )
  }
  const endings = removed.map(({ tenantId, userId }) => ({
    userId,
    tenantId,
    reason: 'member_removed' as const,
  }))
  await runAfterMembershipEndedHooks(db, units, endings, after)
  return removed.map(r => r.tenantId)
}

/** Grant from the claim; revoke only what the claim granted. */
async function reconcileGlobalAdmin(
  db: KitDatabase,
  user: User,
  wanted: { globalAdmin: boolean; units: readonly CoreUnit[]; after?: AfterCommitContext },
  logger: IdpLogger,
  realtime?: Realtime
): Promise<User> {
  const { globalAdmin } = wanted
  let patch: Partial<Pick<User, 'isGlobalAdmin' | 'globalAdminSource' | 'externalOnly'>> | null =
    null
  if (globalAdmin && !user.isGlobalAdmin) {
    patch = { isGlobalAdmin: true, globalAdminSource: 'idp', externalOnly: false }
    logger.warn({ userId: user.id }, 'IdP-managed tenancy: the global-admin claim → GLOBAL ADMIN')
  } else if (!globalAdmin && user.isGlobalAdmin && user.globalAdminSource === 'idp') {
    logger.warn(
      { userId: user.id },
      'IdP-managed tenancy: the global-admin claim is gone → not global admin'
    )
    return (await clearIdpGlobalAdmin(db, user.id, wanted.units, wanted.after, realtime)) ?? user
  }
  if (!patch) return user
  const [updated] = await db.update(users).set(patch).where(eq(users.id, user.id)).returning()
  return updated ?? { ...user, ...patch }
}

/**
 * End the global-admin role the issuer granted (a `manual` grant is never this function's), and
 * the support memberships it minted. Returns the updated user, or undefined when there was
 * nothing issuer-granted to end.
 */
async function clearIdpGlobalAdmin(
  db: KitDatabase,
  userId: string,
  units: readonly CoreUnit[],
  after: AfterCommitContext | undefined,
  realtime?: Realtime
): Promise<User | undefined> {
  const [issued] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(eq(users.id, userId), eq(users.isGlobalAdmin, true), eq(users.globalAdminSource, 'idp'))
    )
  // Before the transaction (network calls): the units' `beforeMembershipEnded` for each support row.
  if (issued) {
    await runBeforeSupportEnded(db, { userId, actorUserId: userId, units, after, bySync: true })
  }
  const { updated, endedTenantIds } = await db.transaction(async tx => {
    const [row] = await tx
      .update(users)
      .set({ isGlobalAdmin: false, globalAdminSource: null, externalOnly: false })
      .where(
        and(eq(users.id, userId), eq(users.isGlobalAdmin, true), eq(users.globalAdminSource, 'idp'))
      )
      .returning()
    const ended = row
      ? await endSupportMemberships(tx, {
          userId,
          actorUserId: userId,
          actor: null,
          units,
          bySync: true,
        })
      : []
    return { updated: row, endedTenantIds: ended }
  })
  closeUserSockets(realtime, endedTenantIds, userId)
  return updated
}

/** A person the claims seat in a tenant is not waiting for anyone. */
async function closePendingAccessRequests(db: KitDatabase, email: string): Promise<void> {
  await db
    .update(accessRequests)
    .set({ status: 'approved', decidedAt: new Date() })
    .where(
      and(
        sql`lower(${accessRequests.email}) = ${email.toLowerCase()}`,
        eq(accessRequests.status, 'pending')
      )
    )
}

// ---- Identity events ----------------------------------------------------------------------

/** How far the issuer's clock and this database's may disagree when ending sessions. */
const CLOCK_SKEW_MS = 60_000

/** What applying one event did, for the log line. */
export type IdentityEventOutcome = 'applied' | 'stale' | 'unknown_person' | 'unknown_org'

/**
 * The user an event's person ref names: the OIDC provider link by `sub` (stored as
 * `<issuer>|<sub>`, `identity/providers/oidc.ts`), else the email. An event carrying a `sub` that
 * no link matches can still reach an account by email, but only one this issuer has never signed in
 * under a subject: an account linked to another subject is someone else. An event with no `sub`
 * has only the email to go on, which is how an issuer names a person before their first sign-in.
 */
async function findPerson(
  db: KitDatabase,
  cfg: IdpTenancyConfig,
  person: IdentityPersonRef
): Promise<User | undefined> {
  if (person.sub && cfg.OIDC_ISSUER) {
    const link = await findProviderLink(db, 'oidc', `${cfg.OIDC_ISSUER}|${person.sub}`)
    if (link) return db.query.users.findFirst({ where: eq(users.id, link.userId) })
  }
  const byEmail = await findUserByEmail(db, person.email)
  if (!byEmail || !person.sub || !cfg.OIDC_ISSUER) return byEmail
  const other = await db.query.oauthProviders.findFirst({
    columns: { id: true },
    where: and(
      eq(oauthProviders.userId, byEmail.id),
      eq(oauthProviders.provider, 'oidc'),
      sql`starts_with(${oauthProviders.providerUserId}, ${`${cfg.OIDC_ISSUER}|`})`
    ),
  })
  return other ? undefined : byEmail
}

/**
 * Apply one verified identity event. Each does what the next sign-in's reconcile would, for the
 * part of the person's tenancy it describes; nothing it does outlasts a sign-in that says
 * otherwise. Records the event nowhere: `idp_synced_at` makes a repeat a no-op.
 */
export async function applyIdentityEvent(
  db: KitDatabase,
  cfg: IdpTenancyConfig,
  /**
   * Every unit (`kit.units`): a removal's `onMembershipEnded`; then, once it has committed, its
   * `afterMembershipEnded`, handed `after` (absent: none runs).
   */
  host: { units: readonly CoreUnit[]; after?: AfterCommitContext },
  event: IdentityEvent,
  realtime?: Realtime
): Promise<IdentityEventOutcome> {
  const { units, after } = host
  const at = new Date(event.occurredAt)
  switch (event.type) {
    case 'person.suspended': {
      const user = await findPerson(db, cfg, event.data)
      if (!user) return 'unknown_person'
      // A session started well after the suspension came from a sign-in the issuer allowed again;
      // CLOCK_SKEW_MS covers the issuer's clock and this database's disagreeing.
      const cutoff = new Date(at.getTime() + CLOCK_SKEW_MS)
      const memberOf = await userTenantIds(db, user.id)
      const ended = await db
        .delete(userSessions)
        .where(and(eq(userSessions.userId, user.id), lt(userSessions.createdAt, cutoff)))
        .returning({ id: userSessions.id })
      const removed = await removeIdpMemberships(
        db,
        { userId: user.id, before: at },
        units,
        after,
        realtime
      )
      // Issuer-granted platform access goes with the suspension; a `manual` grant stays.
      const demoted = await clearIdpGlobalAdmin(db, user.id, units, after, realtime)
      if (ended.length > 0) closeUserSockets(realtime, memberOf, user.id)
      return ended.length + removed.length > 0 || demoted ? 'applied' : 'stale'
    }
    case 'membership.removed': {
      const [user, tenant] = await Promise.all([
        findPerson(db, cfg, event.data),
        findOrgTenant(db, event.data.orgId),
      ])
      if (!user) return 'unknown_person'
      if (!tenant) return 'unknown_org'
      const removed = await removeIdpMembership(
        db,
        { userId: user.id, tenantId: tenant.id, syncedAt: at, units, after },
        realtime
      )
      return removed ? 'applied' : 'stale'
    }
    case 'membership.role_changed': {
      const [user, tenant] = await Promise.all([
        findPerson(db, cfg, event.data),
        findOrgTenant(db, event.data.orgId),
      ])
      if (!user) return 'unknown_person'
      if (!tenant) return 'unknown_org'
      const role = cfg.OIDC_ROLE_MAP[event.data.role]
      // A role the map doesn't know is an org the next sign-in would skip.
      if (!role) {
        const removed = await removeIdpMembership(
          db,
          { userId: user.id, tenantId: tenant.id, syncedAt: at, units, after },
          realtime
        )
        return removed ? 'applied' : 'stale'
      }
      // Changes a membership that exists; the sign-in that grants the org creates it.
      const [before] = await db
        .select({ role: tenantUsers.role, source: tenantUsers.source })
        .from(tenantUsers)
        .where(
          and(
            eq(tenantUsers.tenantId, tenant.id),
            eq(tenantUsers.userId, user.id),
            eq(tenantUsers.source, 'idp'),
            staleBefore(at)
          )
        )
      if (!before || heldOutsideStaff(units, before)) return 'stale'
      await db
        .update(tenantUsers)
        .set({ role, idpSyncedAt: at })
        .where(
          and(
            eq(tenantUsers.tenantId, tenant.id),
            eq(tenantUsers.userId, user.id),
            eq(tenantUsers.source, 'idp'),
            staleBefore(at)
          )
        )
      await markLetIn(db, user.id)
      if (before.role !== role) {
        await recordActivityAs(
          db,
          {
            tenantId: tenant.id,
            userId: user.id,
            type: 'member.role_changed',
            subjectType: 'TenantMember',
            subjectId: user.id,
            metadata: { from: before.role, to: role, via: 'idp' },
          },
          null
        )
      }
      return 'applied'
    }
    case 'grant.revoked':
    case 'org.suspended': {
      const tenant = await findOrgTenant(db, event.data.orgId)
      if (!tenant) return 'unknown_org'
      const person = event.type === 'grant.revoked' ? event.data.person : undefined
      const user = person ? await findPerson(db, cfg, person) : undefined
      if (person && !user) return 'unknown_person'
      const removed = await removeIdpMemberships(
        db,
        { tenantId: tenant.id, userId: user?.id, before: at },
        units,
        after,
        realtime
      )
      return removed.length > 0 ? 'applied' : 'stale'
    }
    case 'org.renamed': {
      const tenant = await findOrgTenant(db, event.data.orgId)
      if (!tenant) return 'unknown_org'
      const renamed = await db
        .update(tenants)
        .set({ name: event.data.name, idpSyncedAt: at, updatedAt: new Date() })
        .where(
          and(
            eq(tenants.id, tenant.id),
            or(isNull(tenants.idpSyncedAt), lt(tenants.idpSyncedAt, at))
          )
        )
        .returning({ id: tenants.id })
      forgetTenantStatus(db, tenant.id)
      return renamed.length > 0 ? 'applied' : 'stale'
    }
  }
}
