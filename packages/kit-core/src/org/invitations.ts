/**
 * Invitations: create/bulk/resend/revoke inside a tenant, public details by token,
 * and the transactional accept. The URL token is 32 random bytes; only its SHA-256 is stored, so
 * "resend" mints a new token (the old link dies). Accept never demotes an existing higher role.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  Invitation,
  InvitationDetails,
  InvitationStatus,
  MembershipRole,
  TenantRole,
} from '@rocketflare/kit-contracts/org/tenants'
import type { PaginationQuery } from '@rocketflare/kit-contracts/pagination'
import { roleIn, roleRankIn } from '@rocketflare/kit-contracts/registry/roles'
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import { unseenActors } from '../activity/internal/activity-writer'
import { type CoreConfig, orgWordsOf } from '../config'
import { hashToken } from '../crypto/internal/hash'
import { randomToken } from '../crypto/internal/ids'
import { asDatabaseOwner, type KitDatabase } from '../db/client'
import { enqueueOutboxEmail, type OutboxRef, writeOutboxEmail } from '../email/internal/outbox'
import {
  chargeInvitationEmail,
  INVITATION_RESEND_COOLDOWN_SECONDS,
  INVITATION_TTL_MS,
} from '../email/invitation-limits'
import { invitationEmail } from '../email/outbound'
import {
  ApiError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
} from '../http/errors'
import { isOwnerLevel, type RoleView } from '../http/middleware/internal/permissions'
import { asCount, pageWindow } from '../http/pagination'
import { emailDomainAllowed } from '../identity/email-domains'
import { markLetIn } from '../identity/external-only'
import { endSiteLinksIssuedBy } from '../identity/sign-in/site-links'
import { requireJobsQueue, type ValidatedJobs } from '../jobs/internal/producer'
import { notify, notifyMany } from '../notifications/notifications'
import type { Logger } from '../observability/logger'
import type { Actor } from '../permissions/internal/actor'
import {
  organisationAdmins,
  type RoleMatrix,
  roleContractsOf,
  roleHolds,
  roleProperties,
} from '../permissions/roles'
import { nudge, type Realtime, realtimeEvent } from '../realtime/internal/realtime'
import {
  type InvitationRole,
  invitationSendCounters,
  type TeamInvitation,
  teamInvitations,
  tenants,
  tenantUsers,
  type User,
  userSessions,
  users,
} from '../schema'
import { assertMayOwnAnother } from './internal/tenant-creation'

function invitationStatus(
  row: Pick<TeamInvitation, 'acceptedAt' | 'revokedAt' | 'expiresAt'>
): InvitationStatus {
  if (row.acceptedAt) return 'accepted'
  if (row.revokedAt) return 'revoked'
  if (row.expiresAt.getTime() < Date.now()) return 'expired'
  return 'pending'
}

function acceptUrl(cfg: CoreConfig, token: string): string {
  return new URL(`/invite/${token}`, cfg.APP_URL).toString()
}

function toInvitation(
  row: TeamInvitation,
  invitedByName: string | null,
  tenantName?: string
): Invitation {
  return {
    id: row.id,
    tenantId: row.tenantId,
    email: row.email,
    role: row.role,
    status: invitationStatus(row),
    invitedByUserId: row.invitedByUserId,
    invitedByName,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    ...(tenantName !== undefined ? { tenantName } : {}),
  }
}

const pendingWhere = (tenantId: string) =>
  and(
    eq(teamInvitations.tenantId, tenantId),
    isNull(teamInvitations.acceptedAt),
    isNull(teamInvitations.revokedAt),
    sql`${teamInvitations.expiresAt} > now()`
  )

export async function listInvitations(db: KitDatabase, tenantId: string, query: PaginationQuery) {
  const { limit, offset } = pageWindow(query)
  const [rows, [count]] = await Promise.all([
    db
      .select({ invitation: teamInvitations, invitedByName: users.name })
      .from(teamInvitations)
      .leftJoin(users, eq(users.id, teamInvitations.invitedByUserId))
      .where(pendingWhere(tenantId))
      .orderBy(desc(teamInvitations.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql`count(*)` }).from(teamInvitations).where(pendingWhere(tenantId)),
  ])
  const unseen = await unseenActors(
    db,
    rows.map(r => (r.invitedByName ? null : r.invitation.invitedByUserId))
  )
  return {
    items: rows.map(r =>
      toInvitation(
        r.invitation,
        r.invitedByName ?? unseen.get(r.invitation.invitedByUserId)?.name ?? null
      )
    ),
    total: asCount(count?.count),
  }
}

export interface InviteInput {
  tenantId: string
  email: string
  role: TenantRole
  inviter: User
  /** Whose authority the invitation is issued under; only owner-level may issue `owner`. */
  actor: RoleView
  realtime?: Realtime
}

/** `owner` is assigned only by an owner-level actor, the same rule as a role change. */
function assertMayIssueRole(actor: RoleView, role: string): void {
  if (role === 'owner' && !isOwnerLevel(actor)) {
    throw new ForbiddenError('Only an owner can invite an owner')
  }
}

/**
 * Whether a member holding `issuerRole` could issue an invitation for `role` — the rule accept
 * re-checks and a demotion revokes by: the role holds `manage Invitation` in `roles` (owner and
 * admin in the kit's matrix) and is not a platform role (support is a global admin, checked
 * separately), and `owner` needs an owner — the owner backstop, code whatever the matrix says.
 */
function roleMayIssue(
  roles: RoleMatrix<string>,
  issuerRole: string | null | undefined,
  role: InvitationRole
): boolean {
  if (!issuerRole || roleProperties(roles, issuerRole).platform) return false
  if (!isAssignable(roles, role)) return false
  if (!roleHolds(roles, issuerRole, 'manage', 'Invitation')) return false
  return role !== 'owner' || issuerRole === 'owner'
}

/**
 * Whether `role` may be given at all: a role the app declares with `invite` (the kit's owner,
 * admin and member; an added role unless it says otherwise), never the platform's.
 */
function isAssignable(roles: RoleMatrix<string>, role: string): boolean {
  const contract = roleIn(roleContractsOf(roles), role)
  return !!contract && contract.invite && !contract.platform
}

/** The invitation roles a member holding `role` could no longer issue — what a demotion ends. */
export function rolesNotIssuableBy(roles: RoleMatrix<string>, role: string): InvitationRole[] {
  return roleContractsOf(roles).keys.filter(
    r => isAssignable(roles, r) && !roleMayIssue(roles, role, r as InvitationRole)
  ) as InvitationRole[]
}

/** Nightly prune: counters from before yesterday can no longer limit anything. */
export async function pruneInvitationSendCounters(db: KitDatabase): Promise<number> {
  const rows = await db
    .delete(invitationSendCounters)
    .where(sql`${invitationSendCounters.day} < (now() at time zone 'utc')::date - 1`)
    .returning({ scope: invitationSendCounters.scope })
  return rows.length
}

type InviteLogger = Pick<Logger, 'info' | 'warn' | 'error'>

/**
 * Invitation emails go through the outbox (`email/internal/outbox.ts`): the row is written in the
 * invitation's own transaction, and its `email.send` job, which carries the row's id, is queued
 * once that has committed, so the route answers as soon as the rows exist and the consumer retries
 * delivery. The magic-link email deliberately stays INLINE
 * (identity/sign-in/magic-link-sign-in.ts) — a person is waiting on that one, so its latency
 * matters more than offloading it. A missing binding throws `JobsQueueNotConfiguredError` before
 * anything is written, never silently drops mail.
 */
async function writeInvitationEmail(
  tx: KitDatabase,
  cfg: CoreConfig,
  input: {
    to: string
    tenantId: string
    tenantName: string
    inviterName: string
    role: string
    token: string
  }
): Promise<OutboxRef> {
  const message = invitationEmail(cfg, input.to, {
    tenantName: input.tenantName,
    inviterName: input.inviterName,
    role: input.role,
    acceptUrl: acceptUrl(cfg, input.token),
  })
  return writeOutboxEmail(tx, { ...message, reason: 'invitation', tenantId: input.tenantId })
}

async function tenantName(db: KitDatabase, cfg: CoreConfig, tenantId: string): Promise<string> {
  const row = await db.query.tenants.findFirst({
    columns: { name: true },
    where: eq(tenants.id, tenantId),
  })
  return row?.name ?? `your ${orgWordsOf(cfg).organisation}`
}

/** 403 `email_domain_not_allowed` for an address the deployment's domain fence refuses. */
function assertInvitableDomain(
  cfg: Pick<CoreConfig, 'ALLOWED_EMAIL_DOMAINS' | 'BOOTSTRAP_ADMIN_EMAILS'>,
  email: string
): void {
  if (emailDomainAllowed(cfg, email)) return
  throw new ForbiddenError(
    `Only addresses at ${cfg.ALLOWED_EMAIL_DOMAINS.join(', ')} can be invited: this deployment signs in no other domain`,
    ERROR_CODES.emailDomainNotAllowed
  )
}

/**
 * Hold the account of `email`, if there is one, until this transaction ends: an account being deleted
 * at this moment (`identity/internal/former-external.ts`) is then gone already, or is kept because of
 * the invitation. First in its transaction, as the deletion takes it; of the owner, since whose
 * account it is is no concern of this organisation's, and nothing is told of it.
 */
async function holdAccountOf(tx: KitDatabase, email: string): Promise<void> {
  await asDatabaseOwner(tx, owner =>
    owner
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .for('key share')
  )
}

/**
 * Insert the row and queue the email. Throws 409 when the address is a member or already invited,
 * 403 `email_domain_not_allowed` when `ALLOWED_EMAIL_DOMAINS` would never let it sign in.
 */
export async function createInvitation(
  db: KitDatabase,
  cfg: CoreConfig,
  _logger: InviteLogger,
  jobs: ValidatedJobs | null,
  input: InviteInput
): Promise<{ invitation: Invitation; token: string }> {
  assertMayIssueRole(input.actor, input.role)
  const email = input.email.toLowerCase()
  assertInvitableDomain(cfg, email)
  // As the owner, still in this organisation alone: under row-level security `lower()` cannot use its
  // index, and both would read everybody the organisation has, once for each address invited.
  const [member, pending] = await asDatabaseOwner(db, owner =>
    Promise.all([
      owner
        .select({ userId: tenantUsers.userId })
        .from(tenantUsers)
        .innerJoin(users, eq(users.id, tenantUsers.userId))
        .where(and(eq(tenantUsers.tenantId, input.tenantId), sql`lower(${users.email}) = ${email}`))
        .limit(1),
      owner.query.teamInvitations.findFirst({
        where: and(pendingWhere(input.tenantId), sql`lower(${teamInvitations.email}) = ${email}`),
      }),
    ])
  )
  if (member.length > 0)
    // Said of an external user too, whoever asks: hiding it would tell the sender an untruth.
    throw new ConflictError('Already a member of this organisation', 'already_member')

  if (pending)
    throw new ConflictError('An invitation is already pending for this address', 'already_invited')

  requireJobsQueue(jobs)
  const token = randomToken(32)
  const tokenHash = await hashToken(token)
  const name = await tenantName(db, cfg, input.tenantId)
  const { row, email: queued } = await db.transaction(async tx => {
    await holdAccountOf(tx, email)
    await chargeInvitationEmail(tx, cfg, {
      tenantId: input.tenantId,
      userId: input.inviter.id,
    })
    // A stale (expired) pending row would violate the partial unique index; revoke it first.
    await tx
      .update(teamInvitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(teamInvitations.tenantId, input.tenantId),
          sql`lower(${teamInvitations.email}) = ${email}`,
          isNull(teamInvitations.acceptedAt),
          isNull(teamInvitations.revokedAt)
        )
      )
    const [row] = await tx
      .insert(teamInvitations)
      .values({
        tenantId: input.tenantId,
        email,
        role: input.role,
        tokenHash,
        invitedByUserId: input.inviter.id,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      })
      .returning()
    if (!row) throw new Error('createInvitation: insert returned no row')
    const queued = await writeInvitationEmail(tx, cfg, {
      to: email,
      tenantId: input.tenantId,
      tenantName: name,
      inviterName: input.inviter.name,
      role: input.role,
      token,
    })
    return { row, email: queued }
  })

  await enqueueOutboxEmail(jobs, queued)
  nudge(input.realtime, realtimeEvent('invitation.changed', input.tenantId, { id: row.id }))
  return { invitation: toInvitation(row, input.inviter.name), token }
}

export interface BulkInviteOutcome {
  email: string
  status: 'invited' | 'skipped' | 'failed'
  reason?: string
  invitationId?: string
}

export async function bulkInvite(
  db: KitDatabase,
  cfg: CoreConfig,
  logger: InviteLogger,
  jobs: ValidatedJobs | null,
  input: { tenantId: string; emails: string[]; role: TenantRole; inviter: User; actor: RoleView }
): Promise<BulkInviteOutcome[]> {
  assertMayIssueRole(input.actor, input.role)
  const results: BulkInviteOutcome[] = []
  const seen = new Set<string>()
  let stopped = false
  for (const raw of input.emails) {
    const email = raw.toLowerCase()
    if (stopped) {
      results.push({ email, status: 'failed', reason: 'send_limit' })
      continue
    }
    if (seen.has(email)) {
      results.push({ email, status: 'skipped', reason: 'duplicate' })
      continue
    }
    seen.add(email)
    try {
      const { invitation } = await createInvitation(db, cfg, logger, jobs, { ...input, email })
      results.push({ email, status: 'invited', invitationId: invitation.id })
    } catch (err) {
      if (err instanceof ConflictError) {
        results.push({ email, status: 'skipped', reason: err.code ?? 'conflict' })
      } else if (err instanceof ForbiddenError && err.code === ERROR_CODES.emailDomainNotAllowed) {
        results.push({ email, status: 'skipped', reason: ERROR_CODES.emailDomainNotAllowed })
      } else if (err instanceof RateLimitedError) {
        // Nothing queued at all is the refusal; otherwise report what went out and what did not.
        if (!results.some(r => r.status === 'invited')) throw err
        results.push({ email, status: 'failed', reason: 'send_limit' })
        stopped = true
      } else {
        logger.error({ err, email }, 'bulk invite failed for one address')
        results.push({ email, status: 'failed', reason: 'error' })
      }
    }
  }
  return results
}

/** New token + fresh 7-day expiry, email re-queued. Only pending invitations can be resent. */
export async function resendInvitation(
  db: KitDatabase,
  cfg: CoreConfig,
  _logger: InviteLogger,
  jobs: ValidatedJobs | null,
  input: { tenantId: string; id: string; inviter: User; actor: RoleView }
): Promise<Invitation> {
  const existing = await db.query.teamInvitations.findFirst({
    where: and(eq(teamInvitations.id, input.id), eq(teamInvitations.tenantId, input.tenantId)),
  })
  if (!existing) throw new NotFoundError('Invitation not found')
  if (existing.acceptedAt || existing.revokedAt) {
    throw new ConflictError('Only pending invitations can be resent', 'invitation_not_pending')
  }
  assertMayIssueRole(input.actor, existing.role)
  // One sent before the fence to an address outside it is not mailed again.
  assertInvitableDomain(cfg, existing.email)
  requireJobsQueue(jobs)
  const token = randomToken(32)
  const tokenHash = await hashToken(token)
  const name = await tenantName(db, cfg, input.tenantId)
  const { row, email: queued } = await db.transaction(async tx => {
    await holdAccountOf(tx, existing.email)
    // The conditional update is the claim: of simultaneous resends exactly one matches.
    const [row] = await tx
      .update(teamInvitations)
      .set({
        tokenHash,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        lastSentAt: new Date(),
      })
      .where(
        and(
          eq(teamInvitations.id, existing.id),
          lte(
            teamInvitations.lastSentAt,
            new Date(Date.now() - INVITATION_RESEND_COOLDOWN_SECONDS * 1000)
          )
        )
      )
      .returning()
    if (!row) {
      const elapsedSeconds = Math.floor((Date.now() - existing.lastSentAt.getTime()) / 1000)
      throw new RateLimitedError(
        'This invitation was sent a moment ago. Try again shortly.',
        Math.max(1, INVITATION_RESEND_COOLDOWN_SECONDS - elapsedSeconds)
      )
    }
    await chargeInvitationEmail(tx, cfg, {
      tenantId: input.tenantId,
      userId: input.inviter.id,
    })
    const queued = await writeInvitationEmail(tx, cfg, {
      to: row.email,
      tenantId: input.tenantId,
      tenantName: name,
      inviterName: input.inviter.name,
      role: row.role,
      token,
    })
    return { row, email: queued }
  })
  await enqueueOutboxEmail(jobs, queued)
  return toInvitation(row, input.inviter.name)
}

export async function revokeInvitation(
  db: KitDatabase,
  tenantId: string,
  id: string,
  realtime?: Realtime
): Promise<Invitation> {
  const row = await revokeRow(db, tenantId, id)
  nudge(realtime, realtimeEvent('invitation.changed', tenantId, { id }))
  return row
}

/**
 * A person whose membership has ended takes their pending invitations in this tenant with them, in
 * the caller's transaction; `roles` narrows it to the invitations of those roles (a demotion ends
 * only what the new role could not issue). A global admin's stay: their authority is the platform
 * flag, which the membership never held. Returns the ids revoked, for the caller's nudge after
 * commit.
 */
export async function revokeInvitationsIssuedBy(
  tx: KitDatabase,
  input: { tenantId: string; userId: string; roles?: readonly InvitationRole[] }
): Promise<string[]> {
  if (input.roles?.length === 0) return []
  // The issuer's platform flag decides, whether or not the organisation can still see them.
  const revoked = await asDatabaseOwner(tx, owner =>
    owner
      .update(teamInvitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(teamInvitations.tenantId, input.tenantId),
          eq(teamInvitations.invitedByUserId, input.userId),
          input.roles ? inArray(teamInvitations.role, [...input.roles]) : undefined,
          isNull(teamInvitations.acceptedAt),
          isNull(teamInvitations.revokedAt),
          sql`NOT EXISTS (SELECT 1 FROM ${users} WHERE ${users.id} = ${input.userId} AND ${users.isGlobalAdmin})`
        )
      )
      .returning({ id: teamInvitations.id })
  )
  return revoked.map(row => row.id)
}

/**
 * A blocked person's authority is gone everywhere, so every pending invitation they issued goes,
 * in every tenant and whatever their platform flag, in the block's transaction. Unblocking
 * restores none. Returns the revoked rows, for the caller's nudges after commit.
 */
export async function revokeEveryInvitationIssuedBy(
  tx: KitDatabase,
  userId: string
): Promise<{ id: string; tenantId: string }[]> {
  await endSiteLinksIssuedBy(tx, userId)
  return tx
    .update(teamInvitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(teamInvitations.invitedByUserId, userId),
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt)
      )
    )
    .returning({ id: teamInvitations.id, tenantId: teamInvitations.tenantId })
}

async function revokeRow(db: KitDatabase, tenantId: string, id: string): Promise<Invitation> {
  const [row] = await db
    .update(teamInvitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(teamInvitations.id, id),
        eq(teamInvitations.tenantId, tenantId),
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt)
      )
    )
    .returning()
  if (!row) throw new NotFoundError('Pending invitation not found')
  return toInvitation(row, null)
}

async function findByToken(db: KitDatabase, token: string) {
  if (!token || token.length > 256) return undefined
  const tokenHash = await hashToken(token)
  const [row] = await db
    .select({
      invitation: teamInvitations,
      tenant: { name: tenants.name, slug: tenants.slug },
      invitedByName: users.name,
    })
    .from(teamInvitations)
    .innerJoin(tenants, eq(tenants.id, teamInvitations.tenantId))
    .leftJoin(users, eq(users.id, teamInvitations.invitedByUserId))
    .where(eq(teamInvitations.tokenHash, tokenHash))
    .limit(1)
  return row
}

/** What the public accept page may see. Null → 404. */
export async function getInvitationDetails(
  db: KitDatabase,
  token: string
): Promise<InvitationDetails | null> {
  const row = await findByToken(db, token)
  if (!row) return null
  return {
    email: row.invitation.email,
    role: row.invitation.role,
    status: invitationStatus(row.invitation),
    tenant: row.tenant,
    invitedByName: row.invitedByName,
    expiresAt: row.invitation.expiresAt,
  }
}

/**
 * What decides whether an invitation's issuer still holds its authority: their user row and their
 * membership, if any, in the invitation's tenant.
 */
export interface IssuerStanding {
  blockedAt: Date | null
  isGlobalAdmin: boolean
  /** Their role in the invitation's tenant; null without a membership there. */
  role: string | null
}

/**
 * THE rule an invitation is honoured by, wherever it is honoured — accept, and admission at
 * sign-up (`hasPendingInvitation`): the issuer exists, is not blocked, and is a global admin or a
 * member of the invitation's tenant whose role could issue its role (`roleMayIssue`).
 */
export function issuerMayIssue(
  roles: RoleMatrix<string>,
  issuer: IssuerStanding | undefined,
  role: InvitationRole
): boolean {
  if (!issuer || issuer.blockedAt !== null) return false
  return issuer.isGlobalAdmin || roleMayIssue(roles, issuer.role, role)
}

/** `issuerMayIssue` over the issuer's rows as they are now. */
async function issuerMayStillIssue(
  tx: KitDatabase,
  roles: RoleMatrix<string>,
  inv: TeamInvitation
): Promise<boolean> {
  const [issuer] = await tx
    .select({
      blockedAt: users.blockedAt,
      isGlobalAdmin: users.isGlobalAdmin,
      role: tenantUsers.role,
    })
    .from(users)
    .leftJoin(
      tenantUsers,
      and(eq(tenantUsers.userId, users.id), eq(tenantUsers.tenantId, inv.tenantId))
    )
    .where(eq(users.id, inv.invitedByUserId))
  return issuerMayIssue(roles, issuer, inv.role)
}

/** Another way in (a site link, a second accept) wrote the membership between our read and our write. */
class JoinedMeanwhile extends Error {}

/**
 * Accept: ONE transaction — membership upsert (never demoting), `acceptedAt`, session points at
 * the tenant. The signed-in user's email must match the invitation (403 `invitation_email_mismatch`),
 * and its issuer must still hold the authority to issue it (`issuerMayStillIssue`) — otherwise the
 * invitation is marked revoked, committed, and the answer is 410 `invitation_revoked`. An
 * organisation that is not active (suspended) is refused first, 403 `tenant_suspended`, with
 * nothing written: suspension does not revoke an invitation, so it is accepted again once the
 * organisation is reactivated, as its memberships return.
 */
export async function acceptInvitation(
  db: KitDatabase,
  input: {
    token: string
    user: User
    sessionId: string | null
    /**
     * The person accepting (`auth.actor`), what `member.joined` is written as. Their actor names
     * another organisation (or none): they are not a member here until this commits.
     */
    actor: Actor | null | undefined
    /** The app's matrix (`roleMatrixOf(units)`): whether the issuer may still issue is read from it. */
    roles: RoleMatrix<string>
    realtime?: Realtime
    /**
     * `MAX_OWNED_TENANTS_PER_USER`: an owner invitation that would make the person an owner is
     * refused (403 `tenant_limit_reached`, the invitation left pending) when they already own
     * that many. Omitted, no ceiling.
     */
    maxOwnedTenants?: number
    /**
     * `ALLOWED_EMAIL_DOMAINS` (with `BOOTSTRAP_ADMIN_EMAILS`, always admitted), the request's
     * config: an invitation to an address outside them — sent before the fence, or by hand — is
     * refused (403 `email_domain_not_allowed`, the invitation left pending). Required, so no
     * caller can skip the fence by leaving it out.
     */
    emailDomains: Pick<CoreConfig, 'ALLOWED_EMAIL_DOMAINS' | 'BOOTSTRAP_ADMIN_EMAILS'>
  }
): Promise<{
  tenantId: string
  tenantName: string
  role: MembershipRole
  invitation: TeamInvitation
  joined: boolean
}> {
  const row = await findByToken(db, input.token)
  if (!row) throw new NotFoundError('Invitation not found')
  const inv = row.invitation
  const status = invitationStatus(inv)
  if (status !== 'pending') {
    throw new ApiError(410, `This invitation is ${status}`, `invitation_${status}`)
  }
  if (inv.email.toLowerCase() !== input.user.email.toLowerCase()) {
    throw new ForbiddenError(
      'This invitation was sent to a different email address',
      'invitation_email_mismatch'
    )
  }
  if (!emailDomainAllowed(input.emailDomains, inv.email)) {
    throw new ForbiddenError(
      'This email address is not in a domain this app accepts',
      ERROR_CODES.emailDomainNotAllowed
    )
  }

  const accept = async (tx: KitDatabase) => {
    // A suspended organisation takes no one in: refused before anything is written, the invitation
    // left pending for when it is reactivated. FOR SHARE holds the row, so a suspend racing this
    // accept waits for it to commit, or this read waits for the suspend and sees it.
    const [org] = await tx
      .select({ status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, inv.tenantId))
      .for('share')
    if (org?.status !== 'active') {
      throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
    }
    // The invitation is only as good as its issuer's authority NOW: a role change, a block or a
    // lost global-admin flag since it was sent ends it here, and the row says so once committed.
    // So does a role the app no longer declares: nobody joins holding a role with no meaning.
    const ranks = roleContractsOf(input.roles)
    if (
      !Object.hasOwn(ranks.definitions, inv.role) ||
      !(await issuerMayStillIssue(tx, input.roles, inv))
    ) {
      await tx
        .update(teamInvitations)
        .set({ revokedAt: new Date() })
        .where(and(eq(teamInvitations.id, inv.id), isNull(teamInvitations.revokedAt)))
      return null
    }
    const existing = await tx.query.tenantUsers.findFirst({
      where: and(eq(tenantUsers.tenantId, inv.tenantId), eq(tenantUsers.userId, input.user.id)),
    })
    let joined = false
    // An `idp` row follows the issuer; the invitation is accepted and the row stays as it is.
    const role = existing?.source === 'idp' ? existing.role : inv.role
    const becomesOwner = role === 'owner' && existing?.role !== 'owner'
    if (becomesOwner && input.maxOwnedTenants !== undefined) {
      await assertMayOwnAnother(tx, input.user.id, input.maxOwnedTenants)
    }
    if (!existing) {
      const [inserted] = await tx
        .insert(tenantUsers)
        .values({
          tenantId: inv.tenantId,
          userId: input.user.id,
          role: inv.role,
          invitedByUserId: inv.invitedByUserId,
        })
        .onConflictDoNothing()
        .returning({ userId: tenantUsers.userId })
      if (!inserted) throw new JoinedMeanwhile()
      joined = true
    } else if (
      existing.source !== 'idp' &&
      // Accepting never lowers a membership: rank is the app's (`contracts.roles`); a role the
      // app no longer declares ranks below every real one, so an invitation repairs it.
      roleRankIn(ranks, inv.role) > roleRankIn(ranks, existing.role)
    ) {
      await tx
        .update(tenantUsers)
        .set({ role: inv.role })
        .where(and(eq(tenantUsers.tenantId, inv.tenantId), eq(tenantUsers.userId, input.user.id)))
    }
    await markLetIn(tx, input.user.id)
    await tx
      .update(teamInvitations)
      .set({ acceptedAt: new Date() })
      .where(eq(teamInvitations.id, inv.id))
    if (input.sessionId) {
      await tx
        .update(userSessions)
        .set({ selectedTenantId: inv.tenantId })
        .where(eq(userSessions.id, input.sessionId))
    }
    await recordActivityAs(
      tx,
      {
        tenantId: inv.tenantId,
        userId: input.user.id,
        type: 'member.joined',
        subjectType: 'TenantMember',
        subjectId: input.user.id,
        metadata: { via: 'invitation', invitationId: inv.id, role },
      },
      input.actor
    )
    if (joined) {
      await notify(
        tx,
        {
          tenantId: inv.tenantId,
          userId: inv.invitedByUserId,
          type: 'invitation_accepted',
          title: `${input.user.name} accepted your invitation`,
          body: `${input.user.email} joined ${row.tenant.name} as ${inv.role}.`,
          data: { userId: input.user.id, invitationId: inv.id },
        },
        input.realtime
      )
      const admins = await tx
        .select({ userId: tenantUsers.userId })
        .from(tenantUsers)
        .where(
          and(
            eq(tenantUsers.tenantId, inv.tenantId),
            inArray(tenantUsers.role, organisationAdmins(input.roles) as MembershipRole[]),
            sql`${tenantUsers.userId} <> ${inv.invitedByUserId}`,
            sql`${tenantUsers.userId} <> ${input.user.id}`
          )
        )
      await notifyMany(
        tx,
        admins.map(a => a.userId),
        {
          tenantId: inv.tenantId,
          type: 'member_joined',
          title: `${input.user.name} joined ${row.tenant.name}`,
          body: `${input.user.email} joined as ${inv.role}.`,
          data: { userId: input.user.id },
        },
        input.realtime
      )
    }
    return {
      tenantId: inv.tenantId,
      tenantName: row.tenant.name,
      role,
      invitation: inv,
      joined,
    }
  }
  let result: Awaited<ReturnType<typeof accept>>
  try {
    result = await db.transaction(accept)
  } catch (err) {
    if (!(err instanceof JoinedMeanwhile)) throw err
    // The row is there now: decide again, over what it holds.
    result = await db.transaction(accept)
  }
  // Two nudges, deliberately: the People page lists members AND pending invitations, and accept
  // changes both. Deferred, so they fire after the transaction has committed.
  nudge(input.realtime, realtimeEvent('invitation.changed', inv.tenantId, { id: inv.id }))
  if (!result) throw new ApiError(410, 'This invitation is revoked', 'invitation_revoked')
  if (result.joined) {
    nudge(input.realtime, realtimeEvent('member.changed', inv.tenantId, { id: input.user.id }))
  }
  return result
}

/**
 * Pending invitations addressed to `email` across every tenant (cross-tenant by nature), but only
 * into active organisations: one into a suspended organisation cannot be accepted, so it is not
 * shown, and it is listed again (still pending) once the organisation is reactivated.
 */
export async function listPendingForEmail(db: KitDatabase, email: string): Promise<Invitation[]> {
  const rows = await db
    .select({ invitation: teamInvitations, tenantName: tenants.name, invitedByName: users.name })
    .from(teamInvitations)
    .innerJoin(tenants, eq(tenants.id, teamInvitations.tenantId))
    .leftJoin(users, eq(users.id, teamInvitations.invitedByUserId))
    .where(
      and(
        sql`lower(${teamInvitations.email}) = ${email.toLowerCase()}`,
        eq(tenants.status, 'active'),
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt),
        sql`${teamInvitations.expiresAt} > now()`
      )
    )
    .orderBy(desc(teamInvitations.createdAt))
  return rows.map(r => toInvitation(r.invitation, r.invitedByName, r.tenantName))
}

/** Nightly prune: expired, never-accepted invitations older than 30 days. */
export async function pruneInvitations(db: KitDatabase): Promise<number> {
  const rows = await db
    .delete(teamInvitations)
    .where(
      and(
        isNull(teamInvitations.acceptedAt),
        sql`${teamInvitations.expiresAt} < now() - interval '30 days'`
      )
    )
    .returning({ id: teamInvitations.id })
  return rows.length
}
