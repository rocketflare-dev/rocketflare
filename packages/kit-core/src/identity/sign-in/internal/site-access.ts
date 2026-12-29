/**
 * How an external person (`AddedRole.external`) gets a link to a public site: they register
 * (`requestSiteRegistration`), they return (`requestSiteSignIn`), or somebody asks them
 * (`inviteToSite`). Using the link is `../site-redemption.ts`.
 *
 * - **The organisation is the host's**, from the binding the kit read in the deployment's config,
 *   never an argument of the plugin's. An invitation is sent from the app's own host, so there it is
 *   the signed-in caller's, and the host named must be bound to it.
 * - **The role** is one the calling plugin offers, registered by the app as external. Asked here and
 *   again when the link is used, since the app may drop the role in between.
 * - **A visitor learns nothing about an address.** Registering and signing in throw only for what is
 *   the same whoever is asked about; everything that depends on the address runs deferred, after the
 *   answer. An invitation tells staff what is wrong with the address of a MEMBER here, and nothing of
 *   any other account; an external caller (an organisation's own admin) is told only about their own
 *   request, and the mail goes out as it would for anybody.
 *
 * Every function takes any handle and works on the owner's: finding a person by email and the link
 * table itself cross organisations, so each query names its own tenant.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { isExternalRoleIn, roleIn } from '@rocketflare/kit-contracts/registry/roles'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { type CoreConfig, isOidcOnly } from '../../../config'
import { randomToken } from '../../../crypto/internal/ids'
import { type KitDatabase, ownerDatabase, pgErrorCode } from '../../../db/client'
import {
  enqueueOutboxEmail,
  SITE_INVITATION,
  writeOutboxEmail,
} from '../../../email/internal/outbox'
import {
  chargeExternalInvitation,
  chargeInvitationEmail,
  chargeInvitedRecipient,
  chargeRegistrationEmail,
  INVITATION_RESEND_COOLDOWN_SECONDS,
  INVITATION_TTL_MS,
} from '../../../email/invitation-limits'
import { sendEmail } from '../../../email/outbound'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from '../../../http/errors'
import type { PublicSiteBinding } from '../../../http/internal/public-site-hosts'
import { publicSiteBindingFor } from '../../../http/middleware/public-site-claims'
import { enforceRateLimit, RATE_LIMITS_PER_MINUTE } from '../../../http/middleware/rate-limit'
import { platformReplacingStampAs } from '../../../jobs/internal/job-actor'
import { requireJobsQueue } from '../../../jobs/internal/producer'
import type { Logger } from '../../../observability/logger'
import { barredFromRejoining } from '../../../org/departures'
import { endMembership } from '../../../org/end-membership'
import { isUnitOff, requireUnitOn } from '../../../org/internal/domain-switch'
import { resolvePublicSiteTenant } from '../../../org/internal/public-site-tenant'
import { tenantUsers } from '../../../org/internal/tables/tenant-users'
import type { Tenant } from '../../../org/tables/tenants'
import { roleMatrixIfAny } from '../../../permissions/internal/abilities'
import type { Actor, PersonActor } from '../../../permissions/internal/actor'
import { systemActor } from '../../../permissions/internal/system-actor'
import { roleContractsOf } from '../../../permissions/roles'
import type { Platform } from '../../../platform/types'
import type { Realtime } from '../../../realtime/internal/realtime'
import { type CoreUnit, KIT_UNIT_IDS } from '../../../units/units'
import { emailDomainAllowed, findUserByEmail } from '../../admission'
import { refusesNonOidcSignIn } from '../../idp/internal/idp-tenancy'
import { magicLinkTokens } from '../../tables/magic-link-tokens'
import type { User } from '../../tables/users'
import { parseInvitationDescription } from '../invitation-description'
import { MAGIC_LINK_TTL_MS } from '../magic-link'
import { recipientMailAllowed } from '../magic-link-sign-in'
import { ENDED, issueSiteLink, type SiteLinkIntent, siteLinkUrl } from '../site-links'
import { siteLinkEmail, visitorSiteName } from '../site-mail'
import { type SsoCheck, ssoAllows } from '../sso-policy'
import { safeRedirectPath } from './login-redirects'

export interface SiteAccessDeps {
  db: KitDatabase
  config: CoreConfig
  logger: Pick<Logger, 'info' | 'warn' | 'error'>
  /** "Must this address use single sign-on?", asked of every plugin. */
  sso: SsoCheck
  /** Every unit (`kit.units`): their roles, their public sites, their hooks. */
  units: readonly CoreUnit[]
  platform: Pick<Platform, 'jobs' | 'rateLimiter' | 'mailer'>
}

/** A visitor's request also defers, and is counted against the address it came from. */
export interface SiteVisitorDeps extends SiteAccessDeps {
  /** Past the answer (`makeDefer(c)`): what it does must not be measurable in the answer. */
  defer(work: () => Promise<unknown>): void
  ip: string
}

/** Requests for a link from one IP address, on one host, whatever the address asked for. */
export const SITE_LINK_RATE_LIMIT = { max: RATE_LIMITS_PER_MINUTE.strict, windowSeconds: 60 }

/** The largest `profile` a registration may carry, as JSON in UTF-8 bytes. */
export const SITE_PROFILE_MAX_BYTES = 4096

const siteEmailSchema = z.string().trim().toLowerCase().email().max(320)

function parseEmail(raw: string): string {
  const parsed = siteEmailSchema.safeParse(raw)
  if (!parsed.success) throw new ValidationError(parsed.error.issues)
  return parsed.data
}

/** A plain JSON object of a bounded size, as Postgres can store it. */
function parseProfile(raw: unknown): Record<string, unknown> | null {
  if (raw === undefined || raw === null) return null
  const refuse = (message: string) => new ValidationError([{ path: ['profile'], message }])
  let text: string | undefined
  try {
    text = JSON.stringify(raw)
  } catch {
    throw refuse('Not JSON')
  }
  if (typeof raw !== 'object' || Array.isArray(raw) || !text?.startsWith('{')) {
    throw refuse('Not an object')
  }
  if (new TextEncoder().encode(text).length > SITE_PROFILE_MAX_BYTES) {
    throw refuse(`Larger than ${SITE_PROFILE_MAX_BYTES} bytes`)
  }
  const value = JSON.parse(text) as Record<string, unknown>
  // `jsonb` holds neither a NUL nor half a surrogate pair, and would fail after the answer.
  const storable = (v: unknown): boolean =>
    typeof v === 'string'
      ? !v.includes('\u0000') && !/\p{Surrogate}/u.test(v)
      : typeof v !== 'object' || v === null
        ? true
        : Object.entries(v).every(([k, inner]) => storable(k) && storable(inner))
  if (!storable(value)) throw refuse('Holds a character that cannot be stored')
  return value
}

/** The plugins that offer `role`, when the app registered it as external; none otherwise. */
export function unitsOffering(units: readonly CoreUnit[], role: string): CoreUnit[] {
  if (!isExternalHere(units, role)) return []
  return units.filter(unit => {
    const { shared } = unit as { shared?: { roles?: Readonly<Record<string, unknown>> } }
    return !!shared?.roles && Object.hasOwn(shared.roles, role)
  })
}

/** Is a plugin that offers `role` on for this organisation? Its holder is nobody here while none is. */
export async function roleIsOpen(
  db: KitDatabase,
  units: readonly CoreUnit[],
  tenantId: string,
  role: string
): Promise<boolean> {
  for (const { id } of unitsOffering(units, role)) {
    if (!(await isUnitOff(db, tenantId, id))) return true
  }
  return false
}

/** Is `role` one that `pluginId` offers AND the app registered as external? */
export function offersExternalRole(
  units: readonly CoreUnit[],
  pluginId: string,
  role: string
): boolean {
  return unitsOffering(units, role).some(
    unit => (unit as { shared?: { id: string } }).shared?.id === pluginId
  )
}

/** Is `role` external in this app, whoever offers it? */
export function isExternalHere(units: readonly CoreUnit[], role: string): boolean {
  const matrix = roleMatrixIfAny(units)
  return !!matrix && isExternalRoleIn(roleContractsOf(matrix), role)
}

/**
 * What an inviter's role is in this app, or undefined for one it does not declare: nobody invites on
 * the strength of a role with no meaning, and its holder is not staff.
 */
export function inviterStanding(
  units: readonly CoreUnit[],
  role: string
): { external: boolean; rank: number } | undefined {
  const matrix = roleMatrixIfAny(units)
  const declared = matrix && roleIn(roleContractsOf(matrix), role)
  return declared && { external: declared.external === true, rank: declared.rank }
}

function assertOffered(units: readonly CoreUnit[], pluginId: string, role: string): void {
  if (offersExternalRole(units, pluginId, role)) return
  throw new ForbiddenError(
    `'${role}' is not an external role that ${pluginId} offers and this app registered`,
    'external_role_not_offered'
  )
}

/**
 * Why this address may not sign in on this host by email link, or null. What the deployment and the
 * address's domain say; nothing about whether it has an account.
 */
export async function siteAddressRefusal(
  deps: Pick<SiteAccessDeps, 'config' | 'sso'>,
  host: string,
  email: string
): Promise<'oidc_only' | 'email_domain_not_allowed' | 'sso_required' | null> {
  const { config } = deps
  if (isOidcOnly(config)) return 'oidc_only'
  if (!config.PUBLIC_SITE_ANY_EMAIL_HOSTS.includes(host) && !emailDomainAllowed(config, email)) {
    return 'email_domain_not_allowed'
  }
  return ssoAllows(await deps.sso([email]), 'core') ? null : 'sso_required'
}

/** For staff, who can have it changed: what refused the address, and the setting that would not. */
function closedToDomain(config: CoreConfig, host: string): string {
  const hosts = [...config.PUBLIC_SITE_ANY_EMAIL_HOSTS, host].join(',')
  return (
    `ALLOWED_EMAIL_DOMAINS keeps this address out of ${host}. To let any address sign in there, ` +
    `set PUBLIC_SITE_ANY_EMAIL_HOSTS=${hosts} in the app's configuration`
  )
}

/** The organisation of the host the request arrived on, or 403: none is proved, or it is not active. */
async function requireSiteTenant(
  db: KitDatabase,
  config: CoreConfig,
  binding: PublicSiteBinding | undefined
): Promise<{ host: string; tenant: Tenant }> {
  const tenant = binding ? await resolvePublicSiteTenant(db, config, binding) : null
  if (!binding || !tenant) {
    throw new ForbiddenError(
      'This host is not a public site bound to an active organisation',
      'site_not_bound'
    )
  }
  return { host: binding.host, tenant }
}

/** What the person is to this organisation, read for the address alone. */
async function standingOf(db: KitDatabase, tenantId: string, email: string) {
  const user = await findUserByEmail(db, email)
  if (!user) return { user: undefined, role: undefined }
  const [row] = await db
    .select({ role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, user.id)))
    .limit(1)
  return { user, role: row?.role as string | undefined }
}

/** Why an existing account may not use a link here at all, or null. */
export async function siteAccountRefusal(
  db: KitDatabase,
  config: CoreConfig,
  units: readonly CoreUnit[],
  user: User,
  role: string | undefined
): Promise<'blocked' | 'not_external' | 'oidc_only' | null> {
  if (user.blockedAt) return 'blocked'
  // The platform's people and the organisation's own staff are never visitors.
  if (user.isGlobalAdmin) return 'not_external'
  if (role !== undefined && !isExternalHere(units, role)) return 'not_external'
  return (await refusesNonOidcSignIn(db, config, user)) ? 'oidc_only' : null
}

interface VisitorRequest {
  /** The host the request arrived on (`publicSiteBindingOf(c)`). */
  binding: PublicSiteBinding | undefined
  email: string
  /** A path on the site; anything else is `/`. */
  redirectTo?: string | null
}

/** Mint a link and send it now, as the kit's own sign-in link is: a person is waiting for it. */
async function sendSiteLink(
  deps: SiteAccessDeps,
  db: KitDatabase,
  tenant: Tenant,
  intent: SiteLinkIntent
): Promise<void> {
  const kind = intent.kind === 'invite' ? 'invite' : 'sign_in'
  const siteName = await visitorSiteName({ ...deps, db }, intent.host, tenant, kind)
  const { token } = await issueSiteLink(db, intent)
  const mail = await siteLinkEmail(deps, intent.host, intent.email, {
    kind: intent.kind,
    url: siteLinkUrl(deps.config, intent.host, token),
    expiresIn: '15 minutes',
    org: tenant.name,
    siteName,
  })
  await sendEmail(deps.config, deps.logger, mail, deps.platform.mailer)
}

/**
 * The half that knows the address, deferred. A holder of an external role here gets a sign-in link,
 * whichever way they asked; anybody else gets one only by registering.
 */
async function answerVisitor(
  deps: SiteAccessDeps,
  db: KitDatabase,
  site: { host: string; tenant: Tenant },
  request: { email: string; redirectTo: string },
  registration: Pick<
    Extract<SiteLinkIntent, { kind: 'register' }>,
    'role' | 'pluginId' | 'profile' | 'profileNonce'
  > | null
): Promise<void> {
  const { host, tenant } = site
  const { email, redirectTo } = request
  // Never the address or the account: a log reader learns that a link was not sent, not to whom.
  const notSent = (reason: string) =>
    deps.logger.info({ tenantId: tenant.id, host, reason }, 'site link: not sent')

  // First, and of every registration: were it only of those that will be mailed, a day used up would
  // say which addresses had an account. Counted for registrations alone, so using it up never stops a
  // member from signing in.
  if (registration && !(await chargeRegistrationEmail(db, deps.config, tenant.id))) {
    deps.logger.warn({ tenantId: tenant.id, host }, 'site link: daily registration limit reached')
    return
  }
  const refused = await siteAddressRefusal(deps, host, email)
  if (refused) return notSent(refused)
  const { user, role } = await standingOf(db, tenant.id, email)
  const barred = user && (await siteAccountRefusal(db, deps.config, deps.units, user, role))
  if (barred) return notSent(barred)
  const link = { host, tenantId: tenant.id, email, redirectTo, ttlMs: MAGIC_LINK_TTL_MS }

  if (role === undefined) {
    if (!registration) return notSent('not_a_member')
    const who = { id: user?.id, email }
    if (await barredFromRejoining(db, deps.config, tenant.id, who)) return notSent('departed')
  } else if (!(await roleIsOpen(db, deps.units, tenant.id, role))) {
    return notSent('role_unavailable')
  }
  if (!(await recipientMailAllowed(deps.platform.rateLimiter, email))) {
    return notSent('recipient_limit')
  }
  // What was typed for an existing member is dropped: anybody can type their address into the form.
  if (role !== undefined || !registration) {
    return sendSiteLink(deps, db, tenant, { ...link, kind: 'sign_in' })
  }
  await sendSiteLink(deps, db, tenant, { ...link, kind: 'register', ...registration })
}

/** Defer the half that knows the address. A database error quotes its parameters: log its code. */
function deferAnswer(deps: SiteVisitorDeps, ...rest: Tail<Parameters<typeof answerVisitor>>): void {
  deps.defer(async () => {
    try {
      await answerVisitor(deps, ...rest)
    } catch (err) {
      const [, { host, tenant }] = rest
      const what = { tenantId: tenant.id, host, error: (err as Error)?.name, pg: pgErrorCode(err) }
      deps.logger.error(what, 'site link: could not answer a visitor')
    }
  })
}

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never

async function limitVisitor(deps: SiteVisitorDeps, host: string): Promise<void> {
  const key = `rl:site-link:${host}:${deps.ip}`
  await enforceRateLimit(deps.platform.rateLimiter, key, SITE_LINK_RATE_LIMIT)
}

/**
 * Ask to join as `role` (`identityFor(c, pluginId).register`). Throws for the host, the role, a
 * malformed input or too many requests; otherwise answers one thing whatever the address is: a nonce
 * for the browser that asked, made before the address is read. Whoever uses the link without it joins
 * without the profile, so nobody can put words in the mouth of somebody else's address.
 */
export async function requestSiteRegistration(
  deps: SiteVisitorDeps,
  input: VisitorRequest & { pluginId: string; role: string; profile?: unknown }
): Promise<{ profileNonce: string }> {
  const db = ownerDatabase(deps.db)
  const { pluginId, role } = input
  assertOffered(deps.units, pluginId, role)
  const site = await requireSiteTenant(db, deps.config, input.binding)
  await requireUnitOn({ db, tenantId: site.tenant.id }, pluginId)
  await limitVisitor(deps, site.host)
  const request = { email: parseEmail(input.email), redirectTo: safeRedirectPath(input.redirectTo) }
  const profileNonce = randomToken(32)
  const registration = { role, pluginId, profile: parseProfile(input.profile), profileNonce }
  deferAnswer(deps, db, site, request, registration)
  return { profileNonce }
}

/** Ask for a sign-in link on a site host: `requestSiteRegistration`'s rules, for a member only. */
export async function requestSiteSignIn(
  deps: SiteVisitorDeps,
  input: VisitorRequest
): Promise<void> {
  const db = ownerDatabase(deps.db)
  const site = await requireSiteTenant(db, deps.config, input.binding)
  await limitVisitor(deps, site.host)
  const request = { email: parseEmail(input.email), redirectTo: safeRedirectPath(input.redirectTo) }
  deferAnswer(deps, db, site, request, null)
}

/** Who invites, revokes or removes: a person signed in to the organisation it is done in. */
export interface SiteCaller {
  user: Pick<User, 'id' | 'name'>
  tenantId: string
  /** The role they hold there. */
  role: string
  actor: PersonActor | undefined
}

export interface SiteInvitation {
  /** Names the invitation to `revokeSiteInvitation`, the plugin's hook and `kit.member.joined`. */
  invitationId: string
  expiresAt: Date
}

/**
 * What staff are told about an address before inviting it: only what concerns a member here. That any
 * other account exists, let alone is blocked, is not this organisation's to learn; its link says no.
 */
async function assertInvitableAccount(
  deps: SiteAccessDeps,
  db: KitDatabase,
  tenantId: string,
  email: string
): Promise<void> {
  const { user, role } = await standingOf(db, tenantId, email)
  if (!user || role === undefined) return
  const refused = await siteAccountRefusal(db, deps.config, deps.units, user, role)
  if (refused === 'not_external') {
    throw new ConflictError('This person is staff here already', 'already_staff')
  }
  if (refused) throw new ConflictError('This person cannot sign in on this site', refused)
}

/**
 * Invite `email` to join as `role` on `host` (`identityFor(c, pluginId).invite`). The caller has been
 * allowed by the plugin; this holds them to their own organisation and its hosts.
 */
export async function inviteToSite(
  deps: SiteAccessDeps,
  input: {
    caller: SiteCaller
    pluginId: string
    email: string
    role: string
    host: string
    redirectTo?: string | null
    description?: string | null
  }
): Promise<SiteInvitation> {
  const db = ownerDatabase(deps.db)
  const { caller, pluginId, role } = input
  const { tenantId } = caller
  assertOffered(deps.units, pluginId, role)
  const standing = inviterStanding(deps.units, caller.role)
  if (!standing) throw new ForbiddenError('Your role here may not invite anybody')
  await requireUnitOn({ db, tenantId }, pluginId)
  const host = input.host.trim().toLowerCase()
  const binding = publicSiteBindingFor(deps.units, deps.config, deps.logger, host)
  const tenant = binding ? await resolvePublicSiteTenant(db, deps.config, binding) : null
  if (!binding || tenant?.id !== tenantId) {
    // One answer for a host nobody serves and one bound to another organisation.
    throw new ForbiddenError(
      `'${host}' is not a public site of this organisation`,
      'site_not_bound'
    )
  }
  const email = parseEmail(input.email)
  const description = parseInvitationDescription(input.description)
  const staff = !standing.external
  const refused = await siteAddressRefusal(deps, host, email)
  // The deployment's own rules are nobody's secret; who runs single sign-on is, except to staff.
  if (refused && (staff || refused !== 'sso_required')) {
    const domains = staff && refused === 'email_domain_not_allowed'
    throw new ForbiddenError(
      domains ? closedToDomain(deps.config, host) : 'This address cannot sign in on this site',
      refused
    )
  }
  if (staff) await assertInvitableAccount(deps, db, tenantId, email)

  // The kit's own job, not the caller's: an external caller may cause none, and one who has left by
  // the time it runs has had the invitation ended already.
  const { jobs } = platformReplacingStampAs(
    { jobs: deps.platform.jobs },
    systemActor(KIT_UNIT_IDS.core)
  )
  requireJobsQueue(jobs)
  const redirectTo = safeRedirectPath(input.redirectTo)
  const siteName = await visitorSiteName({ ...deps, db }, host, tenant, 'invite')
  const { issued, queued } = await db.transaction(async tx => {
    const by = { tenantId, userId: caller.user.id }
    // First: it locks the caller's counter, so their own double click waits here.
    await (staff ? chargeInvitationEmail : chargeExternalInvitation)(tx, deps.config, by)
    const mine = { tenantId, pluginId, email, invitedByUserId: caller.user.id }
    await assertNotJustInvited(tx, mine)
    const mailed = staff || (await chargeInvitedRecipient(tx, deps.config, { tenantId, email }))
    if (!mailed) {
      // Nothing more is mailed today, and nobody is told: a link of theirs that was mailed still stands.
      const standing = await outstandingInvitation(tx, mine)
      if (standing) return { issued: standing }
    }
    await tx
      .update(magicLinkTokens)
      .set({ ...ENDED, consumedAt: new Date() })
      .where(and(invitationsBy(mine), isNull(magicLinkTokens.consumedAt)))
    const issued = await issueSiteLink(tx, {
      kind: 'invite',
      host,
      tenantId,
      email,
      redirectTo,
      ttlMs: INVITATION_TTL_MS,
      role,
      pluginId,
      invitedByUserId: caller.user.id,
      invitedAs: caller.role,
      description,
    })
    if (!mailed) return { issued }
    const mail = await siteLinkEmail(deps, host, email, {
      kind: 'invite',
      url: siteLinkUrl(deps.config, host, issued.token),
      expiresIn: '7 days',
      org: tenant.name,
      siteName,
      inviter: caller.user.name,
      ...(description && { description }),
    })
    const queued = await writeOutboxEmail(tx, { ...mail, reason: SITE_INVITATION, tenantId })
    return { issued, queued }
  })
  if (queued) await enqueueOutboxEmail(jobs, queued)
  return { invitationId: issued.id, expiresAt: issued.expiresAt }
}

interface OneInviter {
  tenantId: string
  pluginId: string
  email: string
  invitedByUserId: string
}

/** This caller's invitations of the address: that somebody else invited it is not theirs to learn. */
const invitationsBy = (by: OneInviter) =>
  and(
    eq(magicLinkTokens.email, by.email),
    eq(magicLinkTokens.intentKind, 'invite'),
    eq(magicLinkTokens.intentTenantId, by.tenantId),
    eq(magicLinkTokens.intentPluginId, by.pluginId),
    eq(magicLinkTokens.intentInvitedByUserId, by.invitedByUserId)
  )

/** The one that can still be used; each new one ends the last. */
async function outstandingInvitation(tx: KitDatabase, by: OneInviter) {
  const [row] = await tx
    .select({ id: magicLinkTokens.id, expiresAt: magicLinkTokens.expiresAt })
    .from(magicLinkTokens)
    .where(
      and(
        invitationsBy(by),
        isNull(magicLinkTokens.consumedAt),
        gt(magicLinkTokens.expiresAt, new Date())
      )
    )
    .limit(1)
  return row
}

/** 429 when this caller invited the address minutes ago, whatever became of it. */
async function assertNotJustInvited(tx: KitDatabase, by: OneInviter): Promise<void> {
  const cooldownMs = INVITATION_RESEND_COOLDOWN_SECONDS * 1000
  const since = new Date(Date.now() - cooldownMs)
  const [recent] = await tx
    .select({ createdAt: magicLinkTokens.createdAt })
    .from(magicLinkTokens)
    .where(and(invitationsBy(by), gt(magicLinkTokens.createdAt, since)))
    .limit(1)
  if (!recent) return
  throw new RateLimitedError(
    'This address was invited a moment ago. Try again shortly.',
    Math.max(1, Math.ceil((recent.createdAt.getTime() + cooldownMs - Date.now()) / 1000))
  )
}

/** End an unused invitation of this plugin's in the caller's organisation; false when none was. */
export async function revokeSiteInvitation(
  deps: Pick<SiteAccessDeps, 'db'>,
  input: { caller: SiteCaller; pluginId: string; invitationId: string }
): Promise<boolean> {
  if (!z.string().uuid().safeParse(input.invitationId).success) return false
  const ended = await ownerDatabase(deps.db)
    .update(magicLinkTokens)
    .set({ ...ENDED, consumedAt: new Date() })
    .where(
      and(
        eq(magicLinkTokens.id, input.invitationId),
        eq(magicLinkTokens.intentKind, 'invite'),
        eq(magicLinkTokens.intentTenantId, input.caller.tenantId),
        eq(magicLinkTokens.intentPluginId, input.pluginId),
        isNull(magicLinkTokens.consumedAt)
      )
    )
    .returning({ id: magicLinkTokens.id })
  return ended.length > 0
}

/**
 * End an external person's membership in the caller's organisation, their own included
 * (`identityFor(c, pluginId).endMembership`). Only a holder of a role this plugin offers: 404 for
 * anybody else, staff and another plugin's people alike.
 */
export async function endSiteMembership(
  deps: EndSiteMembershipDeps,
  input: { caller: SiteCaller; pluginId: string; userId: string }
): Promise<void> {
  const { tenantId, user, actor } = input.caller
  const { pluginId, userId } = input
  const by = { actorUserId: user.id, actor }
  if (await endMembershipOffered(deps, { tenantId, pluginId, userId, ...by })) return
  throw new NotFoundError('Member not found', ERROR_CODES.notFound)
}

type EndSiteMembershipDeps = Omit<SiteAccessDeps, 'platform' | 'sso'> & {
  platform: Platform
  realtime?: Realtime
}

/**
 * The step under `endSiteMembership` and the SDK's `provisionFor(ctx, id).endExternalMembership`,
 * whose job no person asked for. `false`: they hold no role this plugin offers, and nothing changed.
 */
export async function endMembershipOffered(
  deps: EndSiteMembershipDeps,
  input: {
    tenantId: string
    pluginId: string
    userId: string
    actorUserId: string | null
    actor: Actor | undefined
  }
): Promise<boolean> {
  const db = ownerDatabase(deps.db)
  const { tenantId, actorUserId, actor } = input
  const [row] = z.string().uuid().safeParse(input.userId).success
    ? await db
        .select({ role: tenantUsers.role })
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, input.userId)))
        .limit(1)
    : []
  if (!row || !offersExternalRole(deps.units, input.pluginId, row.role)) return false
  await endMembership(db, {
    tenantId,
    userId: input.userId,
    role: row.role,
    actorUserId,
    actor,
    runsAs: actor,
    units: deps.units,
    after: { platform: deps.platform, config: deps.config, logger: deps.logger },
    realtime: deps.realtime,
  })
  return true
}
