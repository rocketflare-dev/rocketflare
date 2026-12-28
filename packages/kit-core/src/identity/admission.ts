/**
 * Sign-up gating and login plumbing. `admitUser` is the ONE function every login path
 * (magic link, OAuth, invite accept, dev-login bypasses it) runs to turn a verified email into a
 * user row — or a refusal. `emailDomainAllowed` is the deployment's domain fence
 * (`ALLOWED_EMAIL_DOMAINS`), which `admitUser` applies first and the paths that skip it for a
 * linked identity apply themselves. `onNoTenant` is the one hook that decides what a member-less user
 * gets: the single tenant, a personal workspace, or nothing (→ /pending or /select-tenant). A
 * returning account with no membership reaches it as a new account would (`joinsOnReturn`), unless
 * it was removed from the tenant or left it.
 * `buildSessionResponse` is `/auth/session`'s body, also returned by select-tenant and accept.
 */

import type { CreateAccessRequest } from '@rocketflare/kit-contracts/identity/access-requests'
import type { SessionResponse, TenantSummary } from '@rocketflare/kit-contracts/identity/auth'
import type { TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordActivityAs } from '../activity/activity'
import type { CoreConfig } from '../config'
import type { KitDatabase } from '../db/client'
import type { AuthContext } from '../http/types'
import type { Logger } from '../observability/logger'
import { barredFromRejoining } from '../org/departures'
import { createTenantForUser, getSingleTenant } from '../org/internal/tenant-creation'
import { issuerMayIssue } from '../org/invitations'
import { tenantCreationRefusal } from '../org/tenants'
import { packRules, type RoleMatrix, roleContractsOf, roleMatrixOf } from '../permissions/internal'
import { staffRoles } from '../permissions/roles'
import type { HostSlice } from '../platform/host'
import { accessRequests, teamInvitations, tenants, tenantUsers, type User, users } from '../schema'
import { assertAccountSession } from './api-keys/internal/api-key-session'
import { emailDomainAllowed } from './email-domains'
import { markLetIn } from './external-only'

export { emailDomainAllowed }

export interface AdmitInput {
  email: string
  name?: string | null
  /** The login proved ownership of the address (magic link; provider said verified). */
  verified: boolean
  avatarUrl?: string | null
  /**
   * The issuer already decided this person may use the app (`OIDC_MANAGED_TENANCY`: the verified
   * claims carry an org, the admit claim or the global-admin claim). A new user is created whatever
   * `SIGNUP_MODE` says, with no access request and no `onNoTenant` — the claims reconcile the
   * tenants right after.
   */
  admittedBy?: 'idp'
  /**
   * Who proved the address. `kit` is the kit's own login — a magic link, Google, Microsoft, the
   * deployment's OIDC issuer — and the only proof that earns `BOOTSTRAP_ADMIN_EMAILS`; `plugin`
   * is a plugin's identity provider, which speaks for one tenant and never for the platform.
   */
  proof: 'kit' | 'plugin'
}

export type AdmitResult =
  | { ok: true; user: User; created: boolean }
  | { ok: false; reason: 'not_invited' | 'blocked' | 'email_domain_not_allowed' }

export type AdmitLogger = Pick<Logger, 'info' | 'warn'>

/** `"jane.doe@x"` → `"Jane Doe"` when the provider gave no name. */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? 'user'
  const words = local
    .split(/[._\-+]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
  return words.join(' ') || 'User'
}

export function isBootstrapAdmin(cfg: CoreConfig, email: string): boolean {
  return cfg.BOOTSTRAP_ADMIN_EMAILS.includes(email.toLowerCase())
}

export async function findUserByEmail(db: KitDatabase, email: string): Promise<User | undefined> {
  return db.query.users.findFirst({ where: sql`lower(${users.email}) = ${email.toLowerCase()}` })
}

/**
 * An open invitation to this address that would still be honoured: one query reads each pending
 * row with its issuer's standing in that row's tenant, and `issuerMayIssue` — the rule accept
 * applies — decides. An invitation whose issuer was blocked or lost the role that issued it is no
 * invitation at all. Neither is one into an organisation that is not active (suspended): accept
 * would refuse it. Suspension does not revoke it, so it admits again once the organisation is
 * reactivated.
 */
export async function hasPendingInvitation(
  db: KitDatabase,
  roles: RoleMatrix<string>,
  email: string
): Promise<boolean> {
  const rows = await db
    .select({
      role: teamInvitations.role,
      blockedAt: users.blockedAt,
      isGlobalAdmin: users.isGlobalAdmin,
      issuerRole: tenantUsers.role,
    })
    .from(teamInvitations)
    .innerJoin(users, eq(users.id, teamInvitations.invitedByUserId))
    .innerJoin(tenants, eq(tenants.id, teamInvitations.tenantId))
    .leftJoin(
      tenantUsers,
      and(
        eq(tenantUsers.userId, teamInvitations.invitedByUserId),
        eq(tenantUsers.tenantId, teamInvitations.tenantId)
      )
    )
    .where(
      and(
        sql`lower(${teamInvitations.email}) = ${email.toLowerCase()}`,
        eq(tenants.status, 'active'),
        isNull(teamInvitations.acceptedAt),
        isNull(teamInvitations.revokedAt),
        sql`${teamInvitations.expiresAt} > now()`
      )
    )
  return rows.some(row =>
    issuerMayIssue(
      roles,
      { blockedAt: row.blockedAt, isGlobalAdmin: row.isGlobalAdmin, role: row.issuerRole },
      row.role
    )
  )
}

export async function membershipCount(db: KitDatabase, userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(tenantUsers)
    .where(eq(tenantUsers.userId, userId))
  return Number(row?.count ?? 0)
}

/**
 * Whether an EXISTING account with no membership joins THE tenant on this sign-in, as a new account
 * would under `TENANCY_MODE=single` with `SIGNUP_MODE=open`. It covers an account made while it
 * could not join (before the tenant existed, or while sign-up was closed), which would otherwise
 * wait on /pending for good. The new-account path's other gates hold too: the domain fence ran
 * first, an issuer-admitted person's tenants come from the claims, and an invitee joins by
 * accepting. The tenant must exist (only a bootstrap admin creates it), and the person must never
 * have been removed from it or left it (`tenant_departures`, and for the time before those were
 * recorded, any `TenantMember` activity about them).
 */
async function joinsOnReturn(
  db: KitDatabase,
  cfg: CoreConfig,
  user: User,
  input: AdmitInput,
  host: HostSlice<'features'>
): Promise<boolean> {
  if (cfg.TENANCY_MODE !== 'single' || cfg.SIGNUP_MODE !== 'open') return false
  if (input.admittedBy === 'idp') return false
  if ((await membershipCount(db, user.id)) > 0) return false
  const single = await getSingleTenant(db)
  if (!single) return false
  if (await barredFromRejoining(db, cfg, single.id, user)) return false
  return !(await hasPendingInvitation(db, roleMatrixOf(host.units), user.email))
}

/** Under single tenancy, whether the person left THE tenant or was removed from it. */
export async function barredFromSingle(
  db: KitDatabase,
  cfg: CoreConfig,
  user: Pick<User, 'id' | 'email'>
): Promise<boolean> {
  if (cfg.TENANCY_MODE !== 'single') return false
  const single = await getSingleTenant(db)
  return single ? barredFromRejoining(db, cfg, single.id, user) : false
}

/** Whether they hold a staff role anywhere: a membership some code of the app's own may have written. */
async function isStaffAnywhere(
  db: KitDatabase,
  units: HostSlice<'features'>['units'],
  userId: string
): Promise<boolean> {
  const roles = staffRoles(roleMatrixOf(units)) as (typeof tenantUsers.$inferSelect.role)[]
  const [row] = await db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.userId, userId), inArray(tenantUsers.role, roles)))
    .limit(1)
  return row !== undefined
}

/**
 * Whether somebody whose account came from a public site, and who was never staff, may sign in to
 * the app: what `SIGNUP_MODE` says of a stranger, since nobody has let them in. While they hold an
 * external membership they may, confined to what its role reaches. Under `approval` the first sign-in
 * asks for access; a later one does not ask again.
 */
async function admitsFormerExternal(
  db: KitDatabase,
  cfg: CoreConfig,
  user: User,
  input: AdmitInput,
  host: HostSlice<'features'>
): Promise<boolean> {
  if (cfg.SIGNUP_MODE === 'open' || input.admittedBy === 'idp') return true
  if ((await membershipCount(db, user.id)) > 0) return true
  if (await hasPendingInvitation(db, roleMatrixOf(host.units), user.email)) return true
  if (cfg.SIGNUP_MODE === 'invite_only') return false
  const asked = await db.query.accessRequests.findFirst({
    columns: { id: true },
    where: sql`${accessRequests.email} = ${user.email.toLowerCase()}`,
  })
  if (!asked) await ensureAccessRequest(db, { email: user.email, userId: user.id })
  return true
}

async function createUser(
  db: KitDatabase,
  input: AdmitInput,
  extra: { isGlobalAdmin: boolean }
): Promise<User> {
  const [user] = await db
    .insert(users)
    .values({
      email: input.email.toLowerCase(),
      name: input.name?.trim() || nameFromEmail(input.email),
      avatarUrl: input.avatarUrl ?? null,
      isGlobalAdmin: extra.isGlobalAdmin,
      emailVerifiedAt: input.verified ? new Date() : null,
    })
    .returning()
  if (!user) throw new Error('admitUser: insert returned no row')
  return user
}

/**
 * Turn a login into a user row, or refuse. Pure decision + writes; never throws for gating so
 * redirect-based callers can map `reason` to `/login?error=<code>`.
 */
export async function admitUser(
  db: KitDatabase,
  cfg: CoreConfig,
  input: AdmitInput,
  logger: AdmitLogger,
  /** The app's units and contracts (`kit`): a first sign-in's new organisation runs their hooks. */
  host: HostSlice<'features'>
): Promise<AdmitResult> {
  const email = input.email.toLowerCase()
  // The deployment's domain fence comes first: no row is read, created or promoted past it.
  if (!emailDomainAllowed(cfg, email)) return { ok: false, reason: 'email_domain_not_allowed' }
  // Only the kit's own login earns the platform role: a plugin's IdP may assert any address.
  const bootstrap = input.proof === 'kit' && input.verified && isBootstrapAdmin(cfg, email)

  const existing = await findUserByEmail(db, email)
  if (existing) {
    if (existing.blockedAt) return { ok: false, reason: 'blocked' }
    const patch: Partial<typeof users.$inferInsert> = {}
    if (input.verified && !existing.emailVerifiedAt) patch.emailVerifiedAt = new Date()
    if (bootstrap && !existing.isGlobalAdmin) {
      patch.isGlobalAdmin = true
      logger.warn(
        { email },
        'BOOTSTRAP_ADMIN_EMAILS: promoted an existing user to GLOBAL ADMIN on verified login'
      )
    }
    if (input.avatarUrl && !existing.avatarUrl) patch.avatarUrl = input.avatarUrl
    if (existing.externalOnly) {
      if (bootstrap || (await isStaffAnywhere(db, host.units, existing.id))) {
        patch.externalOnly = false
      } else if (!(await admitsFormerExternal(db, cfg, existing, input, host))) {
        return { ok: false, reason: 'not_invited' }
      }
    }
    let user = existing
    if (Object.keys(patch).length > 0) {
      const [updated] = await db
        .update(users)
        .set(patch)
        .where(eq(users.id, existing.id))
        .returning()
      user = updated ?? existing
    }
    if (bootstrap && (await membershipCount(db, user.id)) === 0) {
      await onNoTenant(db, cfg, user, logger, host, { proof: input.proof })
    } else if (await joinsOnReturn(db, cfg, user, input, host)) {
      await onNoTenant(db, cfg, user, logger, host, { proof: input.proof })
    }
    return { ok: true, user, created: false }
  }

  if (bootstrap) {
    const user = await createUser(db, { ...input, email }, { isGlobalAdmin: true })
    logger.warn(
      { email },
      'BOOTSTRAP_ADMIN_EMAILS: created the first GLOBAL ADMIN on verified login'
    )
    await onNoTenant(db, cfg, user, logger, host, { proof: input.proof })
    return { ok: true, user, created: true }
  }

  if (input.admittedBy === 'idp') {
    const user = await createUser(db, { ...input, email }, { isGlobalAdmin: false })
    logger.info({ userId: user.id }, 'IdP-managed tenancy: admitted by the token claims')
    return { ok: true, user, created: true }
  }

  if (await hasPendingInvitation(db, roleMatrixOf(host.units), email)) {
    // Membership comes from accepting the invitation; any SIGNUP_MODE admits an invitee.
    const user = await createUser(db, { ...input, email }, { isGlobalAdmin: false })
    return { ok: true, user, created: true }
  }

  switch (cfg.SIGNUP_MODE) {
    case 'invite_only':
      return { ok: false, reason: 'not_invited' }
    case 'open': {
      const user = await createUser(db, { ...input, email }, { isGlobalAdmin: false })
      // After the insert, which waits for an account of theirs being deleted at this moment. Somebody
      // who left before it was deleted gets what they would with it: a session, and no organisation.
      if (!(await barredFromSingle(db, cfg, user))) {
        await onNoTenant(db, cfg, user, logger, host, { proof: input.proof })
      }
      return { ok: true, user, created: true }
    }
    case 'approval': {
      const user = await createUser(db, { ...input, email }, { isGlobalAdmin: false })
      await ensureAccessRequest(db, { email, userId: user.id })
      return { ok: true, user, created: true }
    }
  }
}

/** One pending request per email; re-login updates `userId` on the open row instead of duplicating. */
export async function ensureAccessRequest(
  db: KitDatabase,
  input: {
    email: string
    userId: string | null
    message?: string | null
    requestedTenantId?: string | null
  }
) {
  const email = input.email.toLowerCase()
  const pending = await db.query.accessRequests.findFirst({
    where: and(eq(accessRequests.email, email), eq(accessRequests.status, 'pending')),
  })
  if (pending) {
    const [row] = await db
      .update(accessRequests)
      .set({
        userId: input.userId ?? pending.userId,
        message: input.message ?? pending.message,
        requestedTenantId: input.requestedTenantId ?? pending.requestedTenantId,
      })
      .where(eq(accessRequests.id, pending.id))
      .returning()
    return row ?? pending
  }
  const [row] = await db
    .insert(accessRequests)
    .values({
      email,
      userId: input.userId,
      message: input.message ?? null,
      requestedTenantId: input.requestedTenantId ?? null,
    })
    .returning()
  if (!row) throw new Error('ensureAccessRequest: insert returned no row')
  return row
}

/**
 * A signed-in person with no organisation asks to be let in (`POST /api/access-requests`). A
 * session only (403 `insufficient_scope` for an API key); the email is ALWAYS the caller's, never
 * the body's. Creates or updates the one pending request for that address.
 */
export async function requestAccessAs(
  scope: { db: KitDatabase; auth: Pick<AuthContext, 'session' | 'user'> },
  input: Pick<CreateAccessRequest, 'message' | 'requestedTenantId'>
) {
  const { db, auth } = scope
  assertAccountSession(auth)
  const row = await ensureAccessRequest(db, {
    email: auth.user.email,
    userId: auth.user.id,
    message: input.message ?? null,
    requestedTenantId: input.requestedTenantId ?? null,
  })
  return {
    id: row.id,
    email: row.email,
    userId: row.userId,
    requestedTenantId: row.requestedTenantId,
    message: row.message,
    status: row.status,
    decidedByUserId: row.decidedByUserId,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
  }
}

/**
 * What a member-less user gets:
 *   single           → join the one tenant at the app's join role (`member` unless its role
 *                      declaration says otherwise), or as `admin` for a `TENANT_ADMIN_EMAILS`
 *                      address the kit's own login verified (`joinsAsTenantAdmin`); a bootstrap admin
 *                      creates the tenant if missing
 *   multi + open     → a personal workspace as `owner`
 *   otherwise        → nothing; the session has no tenant (→ /pending or /select-tenant)
 */
/** The role a person joins a single-tenant organisation with: the app's (`contracts.roles`). */
function joinRoleOf(units: HostSlice<'features'>['units']): TenantRole {
  return roleContractsOf(roleMatrixOf(units)).joinRole as TenantRole
}

/**
 * Whether a member-less person joins THE single tenant as `admin` rather than the join role: an
 * address on `TENANT_ADMIN_EMAILS` (the whole address, any case) that the kit's own login verified.
 * A plugin's identity provider may assert any address, and an unverified one proves nothing, so
 * neither earns it. Only the first join reads it: an existing membership is never changed here, so
 * nobody is promoted or demoted by the list changing.
 */
function joinsAsTenantAdmin(cfg: CoreConfig, user: User, proof: AdmitInput['proof']): boolean {
  const listed = cfg.TENANT_ADMIN_EMAILS.includes(user.email.trim().toLowerCase())
  return listed && proof === 'kit' && user.emailVerifiedAt !== null
}

export async function onNoTenant(
  db: KitDatabase,
  cfg: CoreConfig,
  user: User,
  logger: AdmitLogger,
  /** The app's units and contracts (`kit`): a tenant created here runs their `onTenantCreated`. */
  host: HostSlice<'features'>,
  /**
   * Who proved the address (`AdmitInput.proof`). Only `kit` can earn `TENANT_ADMIN_EMAILS`'s
   * `admin`; missing is `plugin`, so a caller that does not say never grants it.
   */
  opts: { proof?: AdmitInput['proof'] } = {}
): Promise<string | null> {
  if (cfg.TENANCY_MODE === 'single') {
    const single = await getSingleTenant(db)
    if (!single) {
      if (!user.isGlobalAdmin) return null
      const created = await createTenantForUser(db, {
        actor: null,
        name: cfg.APP_NAME,
        slug: 'default',
        userId: user.id,
        role: 'owner',
        config: cfg,
        units: host.units,
        contracts: host.contracts,
      })
      logger.warn(
        { tenantId: created.id },
        'TENANCY_MODE=single: bootstrap admin created the tenant'
      )
      return created.id
    }
    const asAdmin = joinsAsTenantAdmin(cfg, user, opts.proof ?? 'plugin')
    const role: TenantRole = asAdmin ? 'admin' : joinRoleOf(host.units)
    await db
      .insert(tenantUsers)
      .values({ tenantId: single.id, userId: user.id, role })
      .onConflictDoNothing()
    await markLetIn(db, user.id)
    if (asAdmin) {
      logger.warn(
        { tenantId: single.id, userId: user.id },
        'TENANT_ADMIN_EMAILS: joined the tenant as admin on verified login'
      )
    }
    await recordActivityAs(
      db,
      {
        tenantId: single.id,
        userId: user.id,
        type: 'member.joined',
        subjectType: 'TenantMember',
        subjectId: user.id,
        metadata: { via: 'single_tenant_auto_join', role },
      },
      null
    )
    return single.id
  }
  if (cfg.SIGNUP_MODE === 'open') {
    const tenant = await createTenantForUser(db, {
      actor: null,
      name: `${user.name}'s workspace`,
      userId: user.id,
      role: 'owner',
      config: cfg,
      units: host.units,
      contracts: host.contracts,
    })
    return tenant.id
  }
  return null
}

/**
 * The tenant a fresh session selects: the oldest ACTIVE membership, else the oldest suspended one
 * (the session then answers `suspendedTenant`, and the person has nowhere else to go).
 */
export async function defaultTenantFor(db: KitDatabase, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ tenantId: tenantUsers.tenantId })
    .from(tenantUsers)
    .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(eq(tenantUsers.userId, userId))
    .orderBy(sql`${tenants.status} = 'suspended'`, tenantUsers.joinedAt)
    .limit(1)
  return row?.tenantId ?? null
}

export async function listTenantSummaries(
  db: KitDatabase,
  userId: string
): Promise<TenantSummary[]> {
  return db
    .select({ id: tenants.id, name: tenants.name, slug: tenants.slug, role: tenantUsers.role })
    .from(tenantUsers)
    .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(eq(tenantUsers.userId, userId))
    .orderBy(tenantUsers.joinedAt)
}

export function toPublicUser(user: User): SessionResponse['user'] {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    isGlobalAdmin: user.isGlobalAdmin,
    emailVerifiedAt: user.emailVerifiedAt,
    createdAt: user.createdAt,
  }
}

/** `suspendedTenant`, present only when there is one, so every other answer is unchanged. */
function suspendedTenantField(summaries: TenantSummary[], id: string | null | undefined) {
  const suspended = id ? summaries.find(t => t.id === id) : undefined
  return suspended ? { suspendedTenant: suspended } : {}
}

export async function buildSessionResponse(
  db: KitDatabase,
  cfg: CoreConfig,
  auth: AuthContext,
  /** The session's selected organisation when it is suspended (`auth` then has no tenant). */
  options: { suspendedTenantId?: string | null } = {}
): Promise<SessionResponse> {
  const summaries = await listTenantSummaries(db, auth.user.id)
  const current = auth.tenantId ? (summaries.find(t => t.id === auth.tenantId) ?? null) : null
  let accessRequest: SessionResponse['accessRequest'] = null
  if (!current) {
    const latest = await db.query.accessRequests.findFirst({
      columns: { status: true },
      where: sql`${accessRequests.email} = ${auth.user.email.toLowerCase()}`,
      orderBy: desc(accessRequests.createdAt),
    })
    if (latest && latest.status !== 'approved') accessRequest = { status: latest.status }
  }
  return {
    user: toPublicUser(auth.user),
    tenant: current,
    tenants: summaries,
    permissions: packRules(auth.ability),
    features: auth.features,
    featuresOptedOut: auth.featuresOptedOut ?? [],
    domains: auth.domains,
    accessRequest,
    ...suspendedTenantField(summaries, options.suspendedTenantId),
    tenancyMode: cfg.TENANCY_MODE,
    signupMode: cfg.SIGNUP_MODE,
    canCreateTenant: cfg.TENANCY_MODE === 'multi' && tenantCreationRefusal(cfg, auth) === null,
    version: cfg.RELEASE_VERSION,
  }
}
