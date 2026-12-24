/**
 * Using an external person's link: the one step that writes. `POST /__auth/confirm` on a public site
 * host (`http/middleware/public-site-auth.ts`) calls it and, on `ok`, mints a session pinned to
 * that host for `user` in `tenantId`; this module mints none and sets no cookie.
 *
 * Its own way in, beside `admitUser`: it reads no `SIGNUP_MODE`, never runs `onNoTenant`, and never
 * promotes a `BOOTSTRAP_ADMIN_EMAILS` or `TENANT_ADMIN_EMAILS` address. The only row it can give is
 * the external role the link names, and it never changes a membership that exists.
 *
 * Everything asked when the link was sent is asked again, since days may have passed: the host is
 * still bound to the organisation, which is active; the app still registers the role and the plugin
 * still offers it and is on; the address may still sign in here; the inviter could still invite.
 *
 * One transaction uses the link up, creates the person when they are new, writes the membership and
 * runs the plugin's hook. **Any refusal, and any failure, rolls all of it back and leaves the link
 * unused**, as a staff invitation into a suspended organisation is left pending. The locks are taken
 * in the order an ending membership takes them (membership, then link), so the two cannot deadlock.
 */
import { KIT_MEMBER_JOINED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import { and, eq, sql } from 'drizzle-orm'
import { recordActivityAs } from '../../activity/activity'
import { asAppDatabase, asTenant, type KitDatabase, ownerDatabase } from '../../db/client'
import { announceMember } from '../../events/member-events'
import type { PublicSiteBinding } from '../../http/internal/public-site-hosts'
import { barredFromRejoining } from '../../org/departures'
import { erasedDepartureAt } from '../../org/erased-departures'
import { isUnitOff } from '../../org/internal/domain-switch'
import { resolvePublicSiteTenant } from '../../org/internal/public-site-tenant'
import { type MembershipRole, tenantUsers } from '../../org/internal/tables/tenant-users'
import { tenantDepartures } from '../../org/tables/tenant-departures'
import { tenants } from '../../org/tables/tenants'
import { nudge, type Realtime, realtimeEvent } from '../../realtime/internal/realtime'
import type { CoreUnit, ExternalMemberAdmitted } from '../../units/units'
import { nameFromEmail } from '../admission'
import type { MagicLinkToken } from '../tables/magic-link-tokens'
import { type User, users } from '../tables/users'
import { safeRedirectPath } from './internal/login-redirects'
import {
  inviterStanding,
  offersExternalRole,
  roleIsOpen,
  type SiteAccessDeps,
  siteAccountRefusal,
  siteAddressRefusal,
} from './internal/site-access'
import { consumeSiteLink, findSiteLink, profileFor } from './site-links'

export type SiteLinkRefusal =
  /** Unknown, used, ended, for another host, or an ordinary sign-in link. */
  | 'invalid_token'
  | 'expired'
  /** The host is bound to no active organisation. */
  | 'site_unavailable'
  /** The app or the plugin no longer has the role, or the plugin is turned off. */
  | 'role_unavailable'
  | 'invitation_revoked'
  /** They were removed, or left, and nobody has invited them since. */
  | 'departed'
  /** A plain sign-in by somebody who is not a member. */
  | 'not_a_member'
  /** Staff, or a global admin: they sign in on the app's own host. */
  | 'not_external'
  | 'blocked'
  | 'oidc_only'
  | 'sso_required'
  | 'email_domain_not_allowed'

export type SiteLinkRedemption =
  | {
      ok: true
      user: User
      tenantId: string
      /** The role they hold, which may not be the one the link named. */
      role: MembershipRole
      /** The host the session is for: the bound one. */
      host: string
      /** A path on that host, checked. */
      redirectTo: string
      joined: boolean
    }
  /** Show one page whatever `reason` says; it is for the log and for the few a person can act on. */
  | { ok: false; reason: SiteLinkRefusal }

/** Thrown inside the transaction to roll it back; never leaves this module. */
class Refused extends Error {
  constructor(readonly reason: SiteLinkRefusal) {
    super(reason)
  }
}

export async function redeemSiteLink(
  deps: SiteAccessDeps & { realtime?: Realtime },
  input: {
    token: string
    binding: PublicSiteBinding | undefined
    /**
     * What `register` handed the browser, if this is that one. Absent or another's, the person is
     * admitted all the same and the plugin is told nothing of what the form said.
     */
    profileNonce?: string | null
  }
): Promise<SiteLinkRedemption> {
  const { config, units, logger } = deps
  // The person may be new, and the link table is no organisation's: the owner's handle throughout.
  const db = ownerDatabase(deps.db)
  const { binding } = input
  const tenant = binding ? await resolvePublicSiteTenant(db, config, binding) : null
  const refuse = (reason: SiteLinkRefusal, kind?: string | null): SiteLinkRedemption => {
    const where = { tenantId: tenant?.id, host: binding?.host }
    logger.info({ ...where, kind, reason }, 'site link: refused')
    return { ok: false, reason }
  }
  if (!binding || !tenant) return refuse('site_unavailable')
  const { host } = binding
  const link = await findSiteLink(db, input.token, { host, tenantId: tenant.id })
  if (!link) return refuse('invalid_token')
  if (link.expiresAt.getTime() < Date.now()) return refuse('expired', link.intentKind)
  // Outside the transaction: a plugin's single sign-on policy may take its time.
  const address = await siteAddressRefusal(deps, host, link.email)
  if (address) return refuse(address, link.intentKind)

  let admitted: Admission
  try {
    const profile = await profileFor(link, input.profileNonce)
    admitted = await admitWithRetry(db, deps, { ...link, intentProfile: profile }, tenant.id)
  } catch (err) {
    if (err instanceof Refused) return refuse(err.reason, link.intentKind)
    throw err
  }
  const { user, role, joined } = admitted
  if (joined) {
    nudge(deps.realtime, realtimeEvent('member.changed', tenant.id, { id: user.id }))
    const invited = link.intentKind === 'invite'
    await announceMember(
      db,
      { jobs: deps.platform.jobs, units, logger },
      {
        name: KIT_MEMBER_JOINED_EVENT,
        tenantId: tenant.id,
        payload: {
          userId: user.id,
          role,
          external: true,
          via: invited ? 'invitation' : 'registration',
          pluginId: link.intentPluginId as string,
          invitationId: invited ? link.id : null,
        },
      }
    )
  }
  const redirectTo = safeRedirectPath(link.redirectTo)
  return { ok: true, user, tenantId: tenant.id, role, host, redirectTo, joined }
}

interface Admission {
  user: User
  role: MembershipRole
  joined: boolean
}

/** A row somebody else wrote between our read and our write: start again and read theirs. */
class Overtaken extends Error {}

async function admitWithRetry(
  db: KitDatabase,
  deps: SiteAccessDeps,
  link: MagicLinkToken,
  tenantId: string
): Promise<Admission> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(tx => admit(tx, deps, link, tenantId))
    } catch (err) {
      if (!(err instanceof Overtaken) || attempt === 3) throw err
    }
  }
}

async function admit(
  tx: KitDatabase,
  deps: SiteAccessDeps,
  link: MagicLinkToken,
  tenantId: string
): Promise<Admission> {
  const { config, units } = deps
  // FOR SHARE: a suspension racing this waits for it, or is seen by it.
  const [org] = await tx
    .select({ status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .for('share')
  if (org?.status !== 'active') throw new Refused('site_unavailable')
  if (link.intentKind !== 'sign_in') await assertRoleAvailable(tx, units, link, tenantId)

  let user = await lockUser(tx, link.email)
  let held: MembershipRole | undefined
  if (user) {
    held = await lockMembership(tx, tenantId, user.id)
    const refused = await siteAccountRefusal(tx, config, units, user, held)
    if (refused) throw new Refused(refused)
  }
  if (link.intentKind === 'invite') {
    await assertInvitationStands(tx, deps, link, tenantId, user?.id)
  }
  if (held === undefined) {
    if (link.intentKind === 'sign_in') throw new Refused('not_a_member')
    if (
      link.intentKind === 'register' &&
      (await barredFromRejoining(tx, config, tenantId, { id: user?.id, email: link.email }))
    ) {
      throw new Refused('departed')
    }
  } else if (!(await roleIsOpen(tx, units, tenantId, held))) {
    throw new Refused('role_unavailable')
  }
  if (!(await consumeSiteLink(tx, link.id))) throw new Refused('invalid_token')

  user ??= await createUser(tx, link.email)
  if (!user.emailVerifiedAt) {
    const [verified] = await tx
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning()
    user = verified ?? user
  }
  const joined = held === undefined
  const role = held ?? (await join(tx, link, tenantId, user.id))
  // Somebody already here under another plugin's role is none of this one's.
  const theirs = offersExternalRole(units, link.intentPluginId ?? '', role)
  if (theirs && (joined || link.intentKind === 'invite')) {
    await tellPlugin(tx, units, link, { tenantId, userId: user.id, role, joined })
  }
  return { user, role, joined }
}

/** The role may have been dropped, or its plugin turned off, since the link was sent. */
async function assertRoleAvailable(
  tx: KitDatabase,
  units: readonly CoreUnit[],
  link: MagicLinkToken,
  tenantId: string
): Promise<void> {
  const { intentPluginId: pluginId, intentRole: role } = link
  if (
    !pluginId ||
    !role ||
    !offersExternalRole(units, pluginId, role) ||
    (await isUnitOff(tx, tenantId, pluginId))
  ) {
    throw new Refused('role_unavailable')
  }
}

/**
 * The person, locked against a second link of theirs and against a block. NO KEY UPDATE: a departure
 * being written refers to this row, and its transaction already holds the membership we want next.
 */
async function lockUser(tx: KitDatabase, email: string): Promise<User | undefined> {
  const [row] = await tx
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .for('no key update')
  return row
}

async function lockMembership(
  tx: KitDatabase,
  tenantId: string,
  userId: string
): Promise<MembershipRole | undefined> {
  const [row] = await tx
    .select({ role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
    .for('share')
  return row?.role
}

/**
 * An invitation is as good as its sender is now: the kit cannot ask whether the plugin would still let
 * them invite, so a role it does not declare, or one below the role they invited as, ends it. And it is newer than the last time the person left: it is
 * how somebody who left is asked back, as a staff invitation is.
 */
async function assertInvitationStands(
  tx: KitDatabase,
  { config, units }: Pick<SiteAccessDeps, 'config' | 'units'>,
  link: MagicLinkToken,
  tenantId: string,
  userId: string | undefined
): Promise<void> {
  const inviterId = link.intentInvitedByUserId as string
  const [inviter] = await tx
    .select({
      blockedAt: users.blockedAt,
      isGlobalAdmin: users.isGlobalAdmin,
      role: tenantUsers.role,
    })
    .from(users)
    .leftJoin(
      tenantUsers,
      and(eq(tenantUsers.userId, users.id), eq(tenantUsers.tenantId, tenantId))
    )
    .where(eq(users.id, inviterId))
  const now = inviterStanding(units, inviter?.role ?? '')
  const then = inviterStanding(units, link.intentInvitedAs as string)
  const mayStill = inviter?.isGlobalAdmin || (now && then && now.rank >= then.rank)
  if (!inviter || inviter.blockedAt || !mayStill) {
    throw new Refused('invitation_revoked')
  }
  // Of an account since deleted, whether or not there is another by now.
  const erased = await erasedDepartureAt(tx, config, tenantId, link.email)
  if (erased && erased >= link.createdAt) throw new Refused('departed')
  if (!userId) return
  const [departure] = await tx
    .select({ at: tenantDepartures.departedAt })
    .from(tenantDepartures)
    .where(and(eq(tenantDepartures.tenantId, tenantId), eq(tenantDepartures.userId, userId)))
  if (departure && departure.at >= link.createdAt) throw new Refused('departed')
}

/** A new person, with no platform right whatever the deployment's lists say of the address. */
async function createUser(tx: KitDatabase, email: string): Promise<User> {
  const [user] = await tx
    .insert(users)
    .values({
      email,
      name: nameFromEmail(email),
      emailVerifiedAt: new Date(),
      externalOnly: true,
    })
    .onConflictDoNothing()
    .returning()
  // Somebody else created the account a moment ago (another link, a sign-in on the app's own host):
  // what it may do was never asked, so ask again from the start.
  if (!user) throw new Overtaken()
  return user
}

/** The external membership. A conflict is a staff invitation accepted a moment ago: that one stands. */
async function join(
  tx: KitDatabase,
  link: MagicLinkToken,
  tenantId: string,
  userId: string
): Promise<MembershipRole> {
  const role = link.intentRole as MembershipRole
  const [row] = await tx
    .insert(tenantUsers)
    .values({ tenantId, userId, role, invitedByUserId: link.intentInvitedByUserId })
    .onConflictDoNothing()
    .returning({ role: tenantUsers.role })
  if (!row) throw new Overtaken()
  await recordActivityAs(
    tx,
    {
      tenantId,
      userId,
      type: 'member.joined',
      subjectType: 'TenantMember',
      subjectId: userId,
      metadata: {
        via: link.intentKind === 'invite' ? 'site_invitation' : 'site_registration',
        role,
        plugin: link.intentPluginId,
      },
    },
    null
  )
  return row.role
}

/** `onExternalMemberAdmitted`, for the plugin that offers the role and no other. */
async function tellPlugin(
  tx: KitDatabase,
  units: readonly CoreUnit[],
  link: MagicLinkToken,
  who: Pick<ExternalMemberAdmitted, 'tenantId' | 'userId' | 'role' | 'joined'>
): Promise<void> {
  const invited = link.intentKind === 'invite'
  const event: ExternalMemberAdmitted = {
    ...who,
    email: link.email,
    via: invited ? 'invitation' : 'registration',
    ...(invited && {
      invitationId: link.id,
      invitedByUserId: link.intentInvitedByUserId as string,
    }),
    ...(link.intentProfile && { profile: link.intentProfile }),
  }
  for (const unit of units) {
    if ((unit as { shared?: { id: string } }).shared?.id !== link.intentPluginId) continue
    // A plugin's code, in the owner's transaction: it gets the one organisation's rows.
    await asTenant(tx, who.tenantId, async own =>
      unit.hooks?.onExternalMemberAdmitted?.(asAppDatabase(own), event)
    )
  }
}
