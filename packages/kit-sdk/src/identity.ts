/**
 * `identityFor(c, pluginId)` — how a plugin signs a person in and provisions memberships without
 * touching `user_sessions`, cookie flags, sign-up rules or `tenant_users` itself. The plugin's own
 * identity provider (a SAML assertion, a SCIM call, a per-tenant OIDC connection) PROVES who the
 * person is; this module does everything after that, through the same functions the kit's own
 * OIDC sign-in runs: `admitUser`, a provider link, the `idp` membership primitives of
 * `@rocketflare/kit-core/identity/idp/internal/idp-tenancy`, and `establishSession`
 * (`@rocketflare/kit-core/identity/sign-in/login`).
 *
 * **Why a function of `(c, pluginId)` rather than a field on `PublicCtx`.** `signIn` sets a cookie
 * and answers a redirect, so it needs the Hono context — it cannot live on a context-free object
 * like `JobCtx`. And `PublicCtx` does not know which plugin built it (`publicCtx(c)` takes no id),
 * while every identity this module writes is namespaced by one: links are stored under the
 * provider `plugin:<pluginId>`, so a plugin's subjects never meet `google`, `oidc` or another
 * plugin's. Binding the id ONCE, at the call site, is what keeps that namespace from being a
 * per-call argument a handler can get wrong. `provisionFor(ctx, pluginId)` is the cookie-free half
 * on its own, for a job or a cron (a SCIM sync, a directory pull) that has a `PluginContext` and no
 * request.
 *
 * **The trust contract is `PublicCtx`'s.** Nothing here proves anything: `signIn` believes the
 * `subject`, `email` and `emailVerified` it is handed, and every method that takes a `tenantId`
 * believes the caller may speak for that tenant. The CALLER must have proved both — a verified
 * signature over the assertion, the connection row that maps this IdP to this tenant — before it
 * calls. What this module DOES enforce: the tenant exists, a blocked person is refused, an
 * unverified email is never signed in or linked to an existing account, an address whose domain
 * the plugin has not proved (`linkByEmail`) is never claimed or created, a `BOOTSTRAP_ADMIN_EMAILS`
 * address is never claimed or created at all, a suspended tenant is refused, a membership it writes
 * is `source = 'idp'` (read-only in the app — 409 `idp_managed`), and `owner`/`support`/`manual`
 * rows are never removed by it, and in `TENANCY_MODE=multi` nothing it does is global: `deprovision`
 * ends a person's presence in ONE tenant and never blocks them, because a tenant's IdP does not
 * speak for their other tenants.
 *
 * **`TENANCY_MODE=single`: the one tenant is the deployment.** Every `tenantId` must be that tenant
 * (`getSingleTenant`) — another id answers as a tenant that does not exist, so no plugin can seat
 * anybody in a second, unreachable organisation. And `deprovision` BLOCKS the leaver
 * (`users.blocked_source = 'plugin:<id>'`) and ends every session of theirs: there are no other
 * tenants for the IdP not to speak for, and without the block a magic link, Google or another
 * plugin would sign them straight back in (dev login and the bootstrap break-glass even re-seat
 * them through `onNoTenant`). Only the SAME plugin's `setMembership` — the IdP reactivating them —
 * lifts that block; an admin's block is `manual` and no plugin lifts it.
 *
 * **`subject` is the plugin's to namespace.** It is stored verbatim as `provider_user_id`, unique
 * per plugin: a plugin with several connections makes it unique across them itself, e.g.
 * `<connectionId>|<nameId>` — two IdPs may both call somebody `jane`.
 *
 * **SSO required applies here as well** (`ServerPlugin.ssoPolicy`,
 * `@rocketflare/kit-core/identity/sign-in/sso-policy`): `signIn` for an address some plugin's
 * connection claims passes only when THIS plugin is one of the claimers; another plugin's IdP
 * asserting it is refused with `sso_required`, exactly like the kit's own methods. The policy
 * runs over the request's own unit list (`kit.units`, as the sign-in routes run it), or over an
 * `SsoCheck` the caller passes: this module never imports a unit list. `provisionFor` mints no
 * session and is not checked.
 *
 * **External people** (`register`, `invite`, `revokeInvitation`, `endMembership`, `signOutEverywhere`) are the other half:
 * a person outside the organisation, proved by the kit's own emailed link rather than by an identity
 * provider, who joins under an external role this plugin offers and signs in on a public site host.
 * There the plugin names no tenant at all: `register` reads the host's, `invite` the caller's.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { IdpAppRole } from '@rocketflare/kit-contracts/identity/internal/idp'
import type { MembershipSource } from '@rocketflare/kit-contracts/org/tenants'
import { ownerDatabase } from '@rocketflare/kit-core/db/client'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@rocketflare/kit-core/http/errors'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { publicSiteBindingOf } from '@rocketflare/kit-core/http/middleware/internal/public-site-binding'
import {
  publicSiteVisitorOf,
  rememberProfileNonce,
  rememberSignedOut,
  visitorActor,
} from '@rocketflare/kit-core/http/middleware/internal/public-site-visitor'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { clientIp } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { makeDefer, requestRealtime } from '@rocketflare/kit-core/http/route-helpers'
import type { AppContext } from '@rocketflare/kit-core/http/types'
import {
  admitUser,
  emailDomainAllowed,
  findUserByEmail,
  isBootstrapAdmin,
} from '@rocketflare/kit-core/identity/admission'
import { assertAccountSession } from '@rocketflare/kit-core/identity/api-keys/internal/api-key-session'
import {
  blockDeprovisioned,
  deprovisionIdpMember,
  liftIdpBlock,
  removeIdpMembership,
  upsertIdpMembership,
} from '@rocketflare/kit-core/identity/idp/internal/idp-tenancy'
import { deleteFormerExternal } from '@rocketflare/kit-core/identity/internal/former-external'
import {
  findProviderLink,
  linkPluginIdentity,
  type PluginProviderKey,
} from '@rocketflare/kit-core/identity/providers/oauth-providers'
import { cookieJar } from '@rocketflare/kit-core/identity/sessions/cookies'
import { deleteSiteSessionsOf } from '@rocketflare/kit-core/identity/sessions/internal/site-sessions'
import {
  type LoginErrorCode,
  loginErrorPath,
  safeRedirectPath,
} from '@rocketflare/kit-core/identity/sign-in/internal/login-redirects'
import {
  endMembershipOffered,
  endSiteMembership,
  inviteToSite,
  requestSiteRegistration,
  revokeSiteInvitation,
  type SiteCaller,
} from '@rocketflare/kit-core/identity/sign-in/internal/site-access'
import { establishSession, loginRequestMeta } from '@rocketflare/kit-core/identity/sign-in/login'
import {
  evaluateSsoPolicyForAll,
  type SsoCheck,
  ssoAllows,
  ssoRequiredLoginPath,
} from '@rocketflare/kit-core/identity/sign-in/sso-policy'
import { isUnitOff, requireUnitOn } from '@rocketflare/kit-core/org/internal/domain-switch'
import { getSingleTenant } from '@rocketflare/kit-core/org/internal/tenant-creation'
import { roleMatrixIfAny } from '@rocketflare/kit-core/permissions/internal/abilities'
import { PUBLIC_ACTOR } from '@rocketflare/kit-core/permissions/internal/actor'
import { externalRoles, roleContractsOf, staffRoles } from '@rocketflare/kit-core/permissions/roles'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  oauthProviders,
  tenants,
  tenantUsers,
  type User,
  users,
} from '@rocketflare/kit-core/schema'
import { and, eq, inArray, notInArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { MembershipRole } from './auth'
import type { PluginContext } from './types'

export type { IdpAppRole } from '@rocketflare/kit-contracts/identity/internal/idp'
export type { PluginLoginMethodDeclaration } from '@rocketflare/kit-core/identity/sign-in/internal/plugin-login-methods'
export type { SsoRequirement } from '@rocketflare/kit-core/identity/sign-in/sso-policy'
export { resolveOwnerTenant } from '@rocketflare/kit-core/org/internal/tenant-creation'

/** A person as this module answers them: plain fields, never the row. */
export interface PluginIdentityUser {
  id: string
  email: string
  name: string
  emailVerified: boolean
  blocked: boolean
}

/** What a plugin's IdP proved about the person, handed to `signIn`. */
export interface PluginSignInInput {
  /** The person's stable id at the plugin's IdP, namespaced by the plugin (`<connection>|<id>`). */
  subject: string
  email: string
  /** `false` is refused (`/login?error=email_unverified`). Pass `true` only when the IdP says so. */
  emailVerified: boolean
  /**
   * Has the plugin proved this IdP speaks for the email's domain (a DNS-verified domain on the
   * connection)? Needed for any sign-in that is not already linked, and it is what lets one attach
   * to an EXISTING account with that email or create a NEW one. Absent: `/login?error=account_exists`
   * in both cases, whether or not the account exists — a per-tenant IdP can assert any address, so
   * it may neither sign in as anyone nor reserve an address the owner has not claimed yet.
   */
  linkByEmail?: boolean
  /**
   * The connection this assertion came through. Needed when the plugin's `ssoPolicy` names one
   * (`SsoRequirement.connectionId`): only the claiming connection satisfies that claim.
   */
  connectionId?: string
  name?: string | null
  avatarUrl?: string | null
  /**
   * The tenant the IdP speaks for — proved by the CALLER. With `role`, the person gets (or keeps)
   * an `idp` membership with that role and a new person is admitted whatever `SIGNUP_MODE` says;
   * without, the session selects it only when they already belong to it.
   */
  tenantId?: string
  role?: IdpAppRole
  /** A same-origin path to land on (`safeRedirectPath`), default `/`. */
  redirectTo?: string | null
}

/** One row of `listMembers`: the membership and the person, plain fields. */
export interface PluginMember {
  userId: string
  email: string
  name: string
  role: MembershipRole
  source: MembershipSource
  joinedAt: Date
  blocked: boolean
}

/** What `provision.deprovision` did in the tenant. */
export interface PluginDeprovisionResult {
  /** An `idp` membership was removed by this call (`false` on a repeat). */
  removed: boolean
  /**
   * Sessions deleted: the ones pinned to the tenant — in single-tenant mode, when the person is
   * blocked, every session they have.
   */
  sessionsEnded: number
  /**
   * The person's account is blocked after the call. Single-tenant mode: by this deprovision (or an
   * earlier one, or an admin) — unless the IdP does not speak for them (`retained`, no link from
   * this plugin and no `idp` row) or they are a global / bootstrap admin, whom no IdP locks out of
   * the console. Multi mode: only ever an admin's block; a deprovision there never blocks.
   */
  blocked: boolean
  /** A `manual` / `owner` / `support` membership the IdP does not own, left as is; else null. */
  retained: { role: MembershipRole; source: MembershipSource } | null
}

/** Tenant-explicit user and membership writes with no session: SCIM, a directory sync. */
export interface PluginProvision {
  /** By the plugin's own subject, or by email (case-insensitive). */
  findUser(by: { subject: string } | { email: string }): Promise<PluginIdentityUser | null>
  /**
   * Create the person (with a link, without a session) or refresh their name and link. Creation is
   * an IdP admission — no `SIGNUP_MODE` gate, no personal workspace. A blocked person stays
   * blocked (`blocked: true` comes back) — a block this plugin's own `deprovision` set as well:
   * a profile refresh is not a reactivation, `setMembership` is. A subject with no link from this
   * plugin needs `linkByEmail: true` (the plugin proved the IdP owns the email's domain), whether
   * the account exists or not: else 409 `account_exists`, answered identically in both cases, and
   * always for a `BOOTSTRAP_ADMIN_EMAILS` address. An unverified email never links to an existing
   * account: 409 `email_unverified`. A subject already linked to somebody else: 409
   * `provider_linked_elsewhere`. With `ALLOWED_EMAIL_DOMAINS` set, the email or an existing
   * account's own outside it: 403 `email_domain_not_allowed`, nothing written.
   */
  upsertUser(input: {
    subject: string
    email: string
    name?: string | null
    emailVerified: boolean
    linkByEmail?: boolean
  }): Promise<PluginIdentityUser>
  /**
   * Give the person an `idp` membership with `role`; an `owner` or `support` row is left as is.
   * Answers the row as it now stands. 404 when the tenant or the person does not exist, 403
   * `tenant_suspended` when the tenant is suspended (every tenant-taking method here). This is
   * the IdP (re)admitting them, so it also lifts a block THIS plugin's `deprovision` set
   * (single-tenant mode) — never an admin's or another plugin's. A person whose address is outside
   * `ALLOWED_EMAIL_DOMAINS` is 403 `email_domain_not_allowed`.
   */
  setMembership(input: {
    tenantId: string
    userId: string
    role: IdpAppRole
  }): Promise<{ role: MembershipRole; source: MembershipSource }>
  /**
   * The MEMBERSHIP only — the IdP no longer grants this tenant (a role mapping or group change):
   * remove the person's `idp` row (never a `manual`, `owner` or `support` one) with their
   * per-tenant settings, and UNPIN their sessions selected to that tenant, which stay signed in
   * and fall back to another membership. `false` when there was no `idp` row to remove. 404 when
   * the tenant does not exist. For a leaver, `deprovision`.
   */
  removeMembership(input: { tenantId: string; userId: string }): Promise<boolean>
  /**
   * A leaver (SCIM `active: false`, gone from the directory): remove the `idp` membership as
   * `removeMembership` does AND END (delete) the sessions pinned to that tenant. In multi mode
   * never global: no block, and sessions selected to another tenant — and every other membership
   * — survive, since this IdP speaks for this tenant only. API keys they created in the tenant stop
   * authenticating with the membership. A `manual`, `owner` or `support` row is not the IdP's: it
   * is left, with its sessions, and comes back as `retained` (`removed: false`). Idempotent; 404
   * when the tenant does not exist.
   *
   * Single-tenant mode also BLOCKS the person (`blocked: true`) and ends every session they have,
   * because the tenant is the deployment: their API keys then answer 403 `blocked`. Only when the
   * IdP speaks for them — it just removed their `idp` row, or they are linked to this plugin — and
   * never a global or `BOOTSTRAP_ADMIN_EMAILS` admin (logged). `setMembership` reactivates them.
   */
  deprovision(input: { tenantId: string; userId: string }): Promise<PluginDeprovisionResult>
  /**
   * Every member of the tenant, oldest first, with `source` — what a SCIM `GET /Users` lists.
   * External users (people holding an `external` role) are left out: no directory manages them.
   */
  listMembers(input: { tenantId: string }): Promise<PluginMember[]>
  /**
   * Remove an external person from `tenantId` where no person signed in asks for it: a job, after the
   * app's own record behind them has gone. What ends is what `identityFor(c, id).endMembership` ends. Only
   * a holder of a role this plugin offers; `false`, and nothing changes, for anybody else, so a job may
   * run it again. The activity names who the context acts as. The plugin decides whether it may.
   */
  endExternalMembership(input: { tenantId: string; userId: string }): Promise<boolean>
  /**
   * Delete the account of an external person who has left `tenantId`, once nothing needs it: they are
   * in no organisation at all, never were staff, are no global admin, are not blocked, have neither a
   * staff invitation nor an access request waiting and own no stored file. Call it after `endMembership`, or from a
   * `kit.member.left` handler, which covers a removal on the People page. The plugin decides who may.
   *
   * `true` when the account is gone. `false` when it stays, or there was none; the log says why. The
   * reason may lie in another organisation, so it is not answered.
   *
   * What refers to the person goes or stays as each table's `ON DELETE` says; a table that refuses
   * keeps the account. Their unused links and decided access requests go too, and their
   * address is blanked in the activity of the organisations they left, in rows whose subject is a
   * person or an invitation: a row of yours about anything else should hold their id, not the address. They still cannot register again, nor join by signing in: each organisation
   * they left keeps a keyed hash of the address, never the address. An invitation brings them back, as
   * a new account. Needs `OAUTH_ENCRYPTION_KEY`; without it every account stays, and after it was
   * replaced with no `OAUTH_ENCRYPTION_KEY_PREVIOUS`, so does that of anybody who left an organisation
   * with hashes under the old one.
   */
  deleteFormerExternal(input: { tenantId: string; userId: string }): Promise<boolean>
}

/** `identityFor(c, id).register(…)`: somebody asks to join, on a public site host. */
export interface RegisterExternalInput {
  email: string
  /** One of this plugin's own `shared.roles`, `external: true` and registered in `APP_ROLES`. */
  role: string
  /** The path on the site to land on once the link is used; anything but a path is `/`. */
  redirectTo?: string | null
  /**
   * What else the form asked for: a JSON object of at most 4 KB (400 above it). Kept with the link
   * and handed to `hooks.onExternalMemberAdmitted` when it is used in the browser that filled in the
   * form ({@link ExternalRegistration}), UNTRUSTED. Dropped, and the person admitted all the same,
   * from any other browser; dropped too when they are a member already.
   */
  profile?: Readonly<Record<string, unknown>>
}

/** What `register` answers, the same whoever has the address. */
export interface ExternalRegistration {
  /**
   * Proof that this browser filled in the form, without which the link's `profile` is dropped. On a
   * site with `publicSites.visitors` the kit sets it as a cookie on the handler's response and reads
   * it back when the link is used: do nothing with it, and never put it in a mail, a URL or a log.
   */
  profileNonce: string
}

/** `identityFor(c, id).invite(…)`: a signed-in person asks somebody to join. */
export interface InviteExternalInput {
  email: string
  /** As in {@link RegisterExternalInput}. */
  role: string
  /** The public site host they will sign in on, which must be bound to the caller's organisation. */
  host: string
  redirectTo?: string | null
  /**
   * What the invitation is for, in a few words: "Acme Ltd, as an administrator". The mail and the page
   * its link opens show it, in quotation marks and never as the organisation's own words. Plain text of
   * at most 160 characters (400 above it) on one line; what would make a link or an address of it is
   * taken out, so "Booking.com" is shown as "Booking com".
   */
  description?: string | null
}

export interface ExternalInvitation {
  /** Keep it beside the plugin's own row: the hook and `kit.member.joined` name it. */
  invitationId: string
  expiresAt: Date
}

/** `identityFor(c, pluginId)`: sign a person in, or provision them. */
export interface PluginIdentity {
  /**
   * Finish a sign-in the plugin's IdP proved: find the person by their link (else, with
   * `linkByEmail`, by verified email or by admitting them), link them, apply `tenantId` + `role`,
   * mint the session (cookie set,
   * the `OIDC_SESSION_MAX_AGE_DAYS` cap under managed tenancy) and answer the redirect. Without
   * `tenantId` + `role` a NEW person is admitted by `SIGNUP_MODE` like any sign-in (single-tenant
   * mode, `open`: auto-joined as `member`). A block — including one this plugin's `deprovision`
   * set — is refused, never lifted, by a sign-in: an IdP still asserting a deactivated person is
   * out of step with its own directory. Every
   * refusal is a redirect to `/login?error=<code>` — `email_unverified`, `blocked`,
   * `not_invited`, `provider_linked_elsewhere`, `account_exists` (no `linkByEmail` for an address
   * with no link from this plugin, or a `BOOTSTRAP_ADMIN_EMAILS` address), `no_access` (the tenant
   * does not exist or is suspended — in single-tenant mode, is not THE tenant),
   * `domain_unavailable` (this plugin is turned off for `tenantId` in Settings → Domains),
   * `email_domain_not_allowed` (the address, or the linked person's, is outside
   * `ALLOWED_EMAIL_DOMAINS`),
   * `oauth_failed` (input that would not parse) — so the handler just returns what this returns.
   */
  signIn(input: PluginSignInInput): Promise<Response>
  provision: PluginProvision
  /**
   * Mail the person a link that confirms their address and joins them to the organisation this
   * request's PUBLIC SITE HOST is bound to. Answers the same whether the address is new, a member's
   * (who gets a sign-in link), barred, or over a limit: show one message.
   * The work that depends on the address is deferred, so make this the handler's last call, and check
   * the form's Turnstile token before it.
   *
   * Throws only for what holds for any address: 403 `external_role_not_offered`, 403 `site_not_bound`
   * (not a site host, or its organisation is not named by id or not active), 404
   * `domain_unavailable`, 400 `validation_failed`, 429 (ten a minute from one IP address).
   *
   * Nothing is written about the person until they use the link. Then, in one transaction, the kit
   * writes the account and the membership and runs `hooks.onExternalMemberAdmitted`.
   */
  register(input: RegisterExternalInput): Promise<ExternalRegistration>
  /**
   * Invite somebody, from any page the caller is signed in on; the organisation is the caller's. THE
   * PLUGIN DECIDES WHO MAY INVITE: the kit checks only that this is a signed-in member (never an API
   * key), that `host` is their organisation's and that the role is offered. One mail, one link, seven
   * days; the caller's earlier invitation of the address stops working. It also asks back somebody
   * who was removed or left.
   *
   * Beside `register`'s errors: 403 `email_domain_not_allowed` or `oidc_only`; 429 within five
   * minutes of the caller's last invitation of the address, or past the daily invitation limits (an
   * external caller's are their own, and smaller); 403 for a role the app does not declare. Staff are
   * also told 409 `already_staff`, `blocked` or `oidc_only` of a member HERE, and 403 `sso_required`.
   * Of any other account nobody is told anything, and an EXTERNAL caller of none: the mail goes out
   * and its link is refused.
   *
   * One person gets at most three mails a day from an organisation's external callers together. Past
   * that the answer is as ever and nothing is sent; it may name the caller's earlier invitation again,
   * which then still stands.
   */
  invite(input: InviteExternalInput): Promise<ExternalInvitation>
  /**
   * End an invitation this plugin sent in the caller's organisation; `false` when it was used, ended
   * or never theirs. The plugin decides who may. The kit ends one by itself when its sender leaves the
   * organisation or is blocked, but knows nothing of the plugin's own reasons (they lost the right to
   * invite, or the outside organisation was suspended): call this then. It also ends one, when it is
   * used, whose sender now holds a lower role than they invited as.
   */
  revokeInvitation(input: { invitationId: string }): Promise<boolean>
  /**
   * Remove an external person from the caller's organisation, or let them leave: only a holder of a
   * role this plugin offers, else 404. The plugin decides who may. Ends their sessions there, revokes
   * their keys, their outstanding links and the invitations they sent, runs every unit's membership
   * hooks and emits `kit.member.left`. They cannot register again; an invitation brings them back.
   */
  endMembership(input: { userId: string }): Promise<void>
  /**
   * On a public site host: end every session the visitor has on this organisation's sites, this one
   * included, and clear its cookie. Only ever the visitor the kit resolved (401 when there is none, or
   * off a site host), so it takes nobody's id. Their sessions on the app's own host, and on another
   * organisation's sites, stay; so does a link already in their mail. Call it from a declared form.
   */
  signOutEverywhere(): Promise<void>
}

const PLUGIN_ID = /^[a-z][a-z0-9-]*$/

/** 403 `email_domain_not_allowed` unless every address is inside `ALLOWED_EMAIL_DOMAINS`. */
function assertInsideFence(
  config: Pick<PluginContext['config'], 'ALLOWED_EMAIL_DOMAINS' | 'BOOTSTRAP_ADMIN_EMAILS'>,
  addresses: Array<string | undefined>
): void {
  if (addresses.every(a => !a || emailDomainAllowed(config, a))) return
  throw new ForbiddenError(
    'This email address is not in a domain this app accepts',
    ERROR_CODES.emailDomainNotAllowed
  )
}

function providerKeyOf(pluginId: string): PluginProviderKey {
  if (!PLUGIN_ID.test(pluginId)) throw new Error(`identity: '${pluginId}' is not a plugin id`)
  return `plugin:${pluginId}`
}

const subjectSchema = z.string().trim().min(1).max(512)
const emailSchema = z.string().trim().toLowerCase().email().max(320)

/** What `signIn` takes, over the roles an issuer may map to (the app's: `idpRoleSchema`). */
const signInSchemaFor = (idpRole: z.ZodType<IdpAppRole>) =>
  z.object({
    subject: subjectSchema,
    email: emailSchema,
    emailVerified: z.boolean(),
    linkByEmail: z.boolean().optional(),
    connectionId: z.string().min(1).max(200).optional(),
    name: z.string().trim().max(200).nullish(),
    avatarUrl: z.string().url().max(2048).nullish(),
    tenantId: z.string().uuid().optional(),
    role: idpRole.optional(),
    redirectTo: z.string().nullish(),
  })

/** The roles an issuer may map to in this app: its role contracts, as its matrix carries them. */
const idpRolesOf = (units: PluginContext['units']) =>
  roleContractsOf(roleMatrixIfAny(units)).idpRoleSchema as z.ZodType<IdpAppRole>

function toIdentityUser(user: User): PluginIdentityUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerified: user.emailVerifiedAt !== null,
    blocked: user.blockedAt !== null,
  }
}

/**
 * The tenant as a provider may act on it: `missing` when it does not exist — in
 * `TENANCY_MODE=single`, when it is not THE tenant (`getSingleTenant`): any other row is a leftover
 * nobody can reach, so seating somebody there would be a second organisation — and `suspended`,
 * which this path never reaches through the auth middleware.
 */
async function tenantState(
  db: PluginContext['db'],
  config: PluginContext['config'],
  tenantId: string
): Promise<'active' | 'suspended' | 'missing'> {
  if (!z.string().uuid().safeParse(tenantId).success) return 'missing'
  if (config.TENANCY_MODE === 'single') {
    const only = await getSingleTenant(db)
    return only?.id === tenantId ? only.status : 'missing'
  }
  const row = await db.query.tenants.findFirst({
    columns: { status: true },
    where: eq(tenants.id, tenantId),
  })
  return row?.status ?? 'missing'
}

async function requireTenant(
  ctx: PluginContext,
  tenantId: string,
  pluginId: string
): Promise<void> {
  const state = await tenantState(ctx.db, ctx.config, tenantId)
  if (state === 'missing') throw new NotFoundError('Tenant not found')
  if (state === 'suspended') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
  // The plugin turned off for this organisation (Settings → Domains) provisions nothing there.
  await requireUnitOn({ db: ctx.db, tenantId }, pluginId)
}

/**
 * May this provider claim `email` for a subject it has no link for? Only with a proved domain:
 * a per-tenant IdP can assert any address, so without one it could sign in as an existing account
 * or reserve the address before its owner arrives. A `BOOTSTRAP_ADMIN_EMAILS` address is never
 * claimable: the link would outlive a later verified login that promotes the account to global
 * admin.
 */
function mayClaimEmail(
  config: PluginContext['config'],
  email: string,
  linkByEmail: boolean | undefined
): boolean {
  return Boolean(linkByEmail) && !isBootstrapAdmin(config, email)
}

async function linkedTo(
  db: PluginContext['db'],
  provider: PluginProviderKey,
  userId: string
): Promise<boolean> {
  const row = await db.query.oauthProviders.findFirst({
    columns: { id: true },
    where: and(eq(oauthProviders.userId, userId), eq(oauthProviders.provider, provider)),
  })
  return Boolean(row)
}

async function userById(db: PluginContext['db'], userId: string): Promise<User | undefined> {
  if (!z.string().uuid().safeParse(userId).success) return undefined
  return db.query.users.findFirst({ where: eq(users.id, userId) })
}

async function userBySubject(
  db: PluginContext['db'],
  provider: PluginProviderKey,
  subject: string
): Promise<User | undefined> {
  const link = await findProviderLink(db, provider, subject)
  return link ? userById(db, link.userId) : undefined
}

/** The cookie-free half: usable from any `PluginContext` — a public handler, a job, a cron. */
export function provisionFor(ctx: PluginContext, pluginId: string): PluginProvision {
  const provider = providerKeyOf(pluginId)
  const { units } = ctx
  // People, links and sessions are accounts, not one organisation's rows.
  const db = ownerDatabase(ctx.db)
  // What each unit's `afterMembershipEnded` is handed once a removal or block has committed.
  const after = { platform: ctx.platform, config: ctx.config, logger: ctx.logger }
  // No `waitUntil` on this surface (a queue consumer can call it): the socket closes are awaited.
  const realtime = collectingRealtime(ctx.platform.realtime)
  return {
    async findUser(by) {
      const user =
        'subject' in by
          ? await userBySubject(db, provider, subjectSchema.parse(by.subject))
          : await findUserByEmail(db, emailSchema.parse(by.email))
      return user ? toIdentityUser(user) : null
    },

    async upsertUser(input) {
      const subject = subjectSchema.parse(input.subject)
      const email = emailSchema.parse(input.email)
      const name = input.name?.trim() || null
      let user = await userBySubject(db, provider, subject)
      if (!user) {
        // One answer whether or not the account exists: the IdP's operator learns nothing from it.
        if (!mayClaimEmail(ctx.config, email, input.linkByEmail)) {
          throw new ConflictError(
            'This identity provider may not claim that email address',
            ERROR_CODES.accountExists
          )
        }
        const byEmail = await findUserByEmail(db, email)
        if (byEmail) {
          // Linking an address nobody proved to an existing account would hand that account over.
          if (!input.emailVerified) {
            throw new ConflictError(
              'The email is not verified, so it cannot be linked to an existing account',
              'email_unverified'
            )
          }
          user = byEmail
        }
      }
      // `ALLOWED_EMAIL_DOMAINS`: neither the asserted address nor an existing account's own may be
      // outside it, so a provider never links, or later grants, a person the deployment fences out.
      assertInsideFence(ctx.config, [email, user?.email])
      if (!user) {
        const admitted = await admitUser(
          db,
          ctx.config,
          { email, name, verified: input.emailVerified, admittedBy: 'idp', proof: 'plugin' },
          ctx.logger,
          ctx
        )
        // An IdP admission is refused for a blocked existing row (looked up above).
        if (!admitted.ok) throw new ConflictError('The person cannot be admitted', admitted.reason)
        user = admitted.user
      } else if (name && name !== user.name) {
        const [renamed] = await db
          .update(users)
          .set({ name, updatedAt: new Date() })
          .where(eq(users.id, user.id))
          .returning()
        user = renamed ?? user
      }
      await linkPluginIdentity(db, { userId: user.id, provider, providerUserId: subject, email })
      return toIdentityUser(user)
    },

    async setMembership({ tenantId, userId, role }) {
      await requireTenant(ctx, tenantId, pluginId)
      const member = await userById(db, userId)
      if (!member) throw new NotFoundError('User not found')
      assertInsideFence(ctx.config, [member.email])
      await upsertIdpMembership(db, {
        tenantId,
        userId,
        role: idpRolesOf(units).parse(role),
        units,
        logger: ctx.logger,
      })
      // The IdP (re)admits them: a block its own deprovision set goes; nobody else's does.
      if (await liftIdpBlock(db, { userId, source: provider })) {
        ctx.logger.info({ plugin: pluginId, userId }, 'identity: reactivated, IdP block lifted')
      }
      const row = await db.query.tenantUsers.findFirst({
        columns: { role: true, source: true },
        where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)),
      })
      if (!row) throw new NotFoundError('Member not found')
      return row
    },

    async removeMembership({ tenantId, userId }) {
      await requireTenant(ctx, tenantId, pluginId)
      if (!z.string().uuid().safeParse(userId).success) return false
      const removed = await removeIdpMembership(db, { tenantId, userId, units, after }, realtime)
      await realtime.flush()
      return removed
    },

    async deprovision({ tenantId, userId }) {
      await requireTenant(ctx, tenantId, pluginId)
      const user = await userById(db, userId)
      if (!user) return { removed: false, sessionsEnded: 0, retained: null, blocked: false }
      const result = await deprovisionIdpMember(db, { tenantId, userId, units, after }, realtime)
      await realtime.flush()
      const blocked = user.blockedAt !== null
      // Multi mode: one tenant's IdP never speaks for the person's others — nothing global.
      if (ctx.config.TENANCY_MODE !== 'single' || result.retained) return { ...result, blocked }
      // Single mode: the tenant is the deployment. Block — but only someone this IdP speaks for.
      if (!result.removed && !blocked && !(await linkedTo(db, provider, userId))) {
        return { ...result, blocked }
      }
      if (!blocked && (user.isGlobalAdmin || isBootstrapAdmin(ctx.config, user.email))) {
        ctx.logger.warn(
          { plugin: pluginId, userId },
          'identity.deprovision: a global or bootstrap admin is never blocked by an IdP'
        )
        return { ...result, blocked }
      }
      const ended = await blockDeprovisioned(
        db,
        { userId, source: provider, units, after },
        realtime
      )
      await realtime.flush()
      if (!blocked) {
        ctx.logger.info({ plugin: pluginId, userId }, 'identity.deprovision: blocked (single)')
      }
      return { ...result, sessionsEnded: result.sessionsEnded + ended, blocked: true }
    },

    async endExternalMembership({ tenantId, userId }) {
      await requireTenant(ctx, tenantId, pluginId)
      const { config, logger, platform, actor } = ctx
      const ended = await endMembershipOffered(
        { db, config, logger, platform, units, realtime },
        { tenantId, pluginId, userId, actor, actorUserId: null }
      )
      await realtime.flush()
      return ended
    },

    async deleteFormerExternal({ tenantId, userId }) {
      await requireTenant(ctx, tenantId, pluginId)
      if (!z.string().uuid().safeParse(userId).success) return false
      const { config, logger, actor } = ctx
      return deleteFormerExternal({ db, config, logger, actor }, { tenantId, userId })
    },

    async listMembers({ tenantId }) {
      await requireTenant(ctx, tenantId, pluginId)
      const matrix = roleMatrixIfAny(units)
      const staff = matrix && (staffRoles(matrix) as MembershipRole[])
      const external = matrix && (externalRoles(matrix) as MembershipRole[])
      // Staff, and the rows a provider wrote in a role the app dropped: it still manages those.
      const staffOnly =
        staff &&
        or(
          inArray(tenantUsers.role, staff),
          and(
            eq(tenantUsers.source, 'idp'),
            external?.length ? notInArray(tenantUsers.role, external) : undefined
          )
        )
      const rows = await db
        .select({
          userId: tenantUsers.userId,
          email: users.email,
          name: users.name,
          role: tenantUsers.role,
          source: tenantUsers.source,
          joinedAt: tenantUsers.joinedAt,
          blocked: sql<boolean>`${users.blockedAt} is not null`,
        })
        .from(tenantUsers)
        .innerJoin(users, eq(users.id, tenantUsers.userId))
        .where(and(eq(tenantUsers.tenantId, tenantId), staffOnly))
        .orderBy(tenantUsers.joinedAt)
      return rows.map(r => ({ ...r, blocked: Boolean(r.blocked) }))
    },
  }
}

/**
 * The person signed in to an organisation who is asking, or a refusal; an API key is not one. On a
 * public site host that is the visitor the kit resolved and nobody else: whatever a site's router
 * put in `auth` is not looked at.
 */
function siteCallerOf(c: AppContext): SiteCaller {
  if (publicSiteBindingOf(c)) {
    const visitor = publicSiteVisitorOf(c)
    if (!visitor) throw new UnauthorizedError()
    const { userId, name, tenantId, role } = visitor
    return { user: { id: userId, name }, tenantId, role, actor: visitorActor(visitor) }
  }
  const auth = c.get('auth')
  if (!auth) throw new UnauthorizedError()
  assertAccountSession(auth)
  if (!auth.tenantId || !auth.tenantUser) {
    throw new ForbiddenError('No organisation is selected', ERROR_CODES.noTenant)
  }
  const { user, tenantId, tenantUser, actor } = auth
  return { user, tenantId, role: tenantUser.role, actor }
}

/**
 * Both halves, bound to this request and this plugin's namespace. `sso` answers the "SSO
 * required" question for the addresses a sign-in involves; absent, it is the policy of every
 * plugin and domain on the request's unit list, as the kit's own sign-in routes ask it. Either
 * way, no caller can sign anybody in without asking it.
 */
export function identityFor(c: AppContext, pluginId: string, sso?: SsoCheck): PluginIdentity {
  const db = ownerDatabase(c.get('db'))
  const config = c.get('config')
  const logger = c.get('logger')
  const provider = providerKeyOf(pluginId)
  const host = hostOf(c)
  const ssoCheck: SsoCheck =
    sso ??
    (emails =>
      evaluateSsoPolicyForAll(
        host.units.filter((u): u is typeof u & { shared: { id: string } } => 'shared' in u),
        db,
        config,
        emails,
        logger
      ))
  const provision = provisionFor(
    {
      db,
      config,
      logger,
      env: c.env,
      platform: platformOf(c),
      units: host.units,
      contracts: host.contracts,
      // A sign-in: nobody has proved who is calling yet, so the public actor, as on a public mount.
      actor: PUBLIC_ACTOR,
    },
    pluginId
  )
  const refuse = (code: LoginErrorCode) => c.redirect(loginErrorPath(code), 302)
  const { units } = host
  const site = { db, config, logger, sso: ssoCheck, units, platform: platformOf(c) }

  return {
    provision,
    register: async input => {
      const registration = await requestSiteRegistration(
        { ...site, defer: makeDefer(c), ip: clientIp(c.req.raw.headers) },
        { ...input, pluginId, binding: publicSiteBindingOf(c) }
      )
      rememberProfileNonce(c, registration.profileNonce)
      return registration
    },
    invite: async input => inviteToSite(site, { ...input, pluginId, caller: siteCallerOf(c) }),
    revokeInvitation: async ({ invitationId }) =>
      revokeSiteInvitation(site, { invitationId, pluginId, caller: siteCallerOf(c) }),
    endMembership: async ({ userId }) =>
      endSiteMembership(
        { ...site, realtime: requestRealtime(c) },
        { userId, pluginId, caller: siteCallerOf(c) }
      ),
    async signOutEverywhere() {
      const visitor = publicSiteVisitorOf(c)
      if (!visitor) throw new UnauthorizedError()
      await deleteSiteSessionsOf(db, { userId: visitor.userId, tenantId: visitor.tenantId })
      rememberSignedOut(c)
    },
    async signIn(raw) {
      if (raw.emailVerified === false) return refuse('email_unverified')
      const parsed = signInSchemaFor(idpRolesOf(host.units)).safeParse(raw)
      if (!parsed.success) {
        logger.warn(
          { plugin: pluginId, issues: parsed.error.issues.map(i => i.path.join('.')) },
          'identity.signIn: the assertion did not parse'
        )
        return refuse('oauth_failed')
      }
      const input = parsed.data
      if (input.tenantId && (await tenantState(db, config, input.tenantId)) !== 'active') {
        logger.warn(
          { plugin: pluginId, tenantId: input.tenantId },
          'identity.signIn: tenant missing or suspended'
        )
        return refuse('no_access')
      }
      // The plugin turned off for that organisation (Settings → Domains) signs nobody in there.
      // Before any link, admission or membership is written; the kit's own methods stay open, so
      // an admin can always sign in another way and turn it back on.
      if (input.tenantId && (await isUnitOff(db, input.tenantId, pluginId))) {
        logger.warn(
          { plugin: pluginId, tenantId: input.tenantId },
          'identity.signIn: the plugin is turned off for this organisation'
        )
        return refuse('domain_unavailable')
      }
      const grants =
        input.tenantId && input.role ? { tenantId: input.tenantId, role: input.role } : null

      // 1. The link wins; 2. else the verified email; 3. else admission.
      let user = await userBySubject(db, provider, input.subject)
      if (user?.blockedAt) return refuse('blocked')
      // SSO required: only a plugin that claims the address may sign it in.
      const decision = await ssoCheck([input.email, user?.email])
      if (!ssoAllows(decision, { pluginId, connectionId: input.connectionId })) {
        logger.warn({ plugin: pluginId }, 'identity.signIn: another connection requires SSO here')
        const returnUrl = safeRedirectPath(input.redirectTo)
        return c.redirect(ssoRequiredLoginPath(decision, { returnUrl }), 302)
      }
      // The deployment's domain fence, for a linked person too (`admitUser` applies it to the rest).
      if (![input.email, user?.email].every(a => !a || emailDomainAllowed(config, a))) {
        logger.info({ plugin: pluginId }, 'identity.signIn: email domain not allowed')
        return refuse('email_domain_not_allowed')
      }
      if (!user && !mayClaimEmail(config, input.email, input.linkByEmail)) {
        // No link yet and no right to claim the address: `admitUser` would hand back or create
        // the account. One answer whether or not it exists.
        logger.warn({ plugin: pluginId }, 'identity.signIn: this IdP may not claim that email')
        return refuse('account_exists')
      }
      if (!user) {
        const admitted = await admitUser(
          db,
          config,
          {
            email: input.email,
            name: input.name,
            verified: true,
            avatarUrl: input.avatarUrl,
            admittedBy: grants ? 'idp' : undefined,
            proof: 'plugin',
          },
          logger,
          host
        )
        if (!admitted.ok) return refuse(admitted.reason)
        user = admitted.user
      }

      try {
        await linkPluginIdentity(db, {
          userId: user.id,
          provider,
          providerUserId: input.subject,
          email: input.email,
        })
      } catch (err) {
        if (err instanceof ConflictError) return refuse('provider_linked_elsewhere')
        throw err
      }

      if (grants) {
        await upsertIdpMembership(db, {
          tenantId: grants.tenantId,
          userId: user.id,
          role: grants.role,
          units: host.units,
          logger,
        })
      }
      let selected: string | null = null
      if (input.tenantId) {
        const member = await db.query.tenantUsers.findFirst({
          columns: { tenantId: true },
          where: and(eq(tenantUsers.tenantId, input.tenantId), eq(tenantUsers.userId, user.id)),
        })
        selected = member?.tenantId ?? null
      }

      await establishSession(
        { db, config },
        cookieJar(c),
        loginRequestMeta(c.req.raw.headers),
        user,
        selected,
        { sso: { pluginId, connectionId: input.connectionId } }
      )
      return c.redirect(safeRedirectPath(input.redirectTo), 302)
    },
  }
}
