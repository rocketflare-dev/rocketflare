/**
 * Authentication middleware. Applied PER MOUNT in `index.ts`, never inside a
 * route file. Two credentials:
 *   - `Authorization: Bearer <api key>` → the key's tenant, acting as the key's creator (its
 *     GROUPS too, re-read per request)
 *   - `__Host-session` cookie → `resolveSession` (one LATERAL query), sliding expiry via waitUntil
 * Builds `AuthContext` (`buildAbility({ role, isGlobalAdmin, features, domainRoles })`, the features
 * resolved by `features/internal/resolve.ts` from `[vars]` plus the tenant's rollout rows, the
 * domain roles by `permissions/internal/domains.ts` from the grants the person's groups hold) and
 * `c.set('auth')`. Errors are envelopes: 401 `unauthorized`; 403 `blocked` / `tenant_suspended` /
 * `insufficient_scope` (a Bearer key whose scopes do not allow the method). A valid session
 * with NO tenant passes with `tenantId: null` — `withAuthAndDb` turns that into 403 `no_tenant` /
 * `pending_approval`, while tenant-free routes (`withAuth`) keep working.
 *
 * `globalAdminMiddleware` (`/api/admin/*`): cookie session with `users.isGlobalAdmin`, tenant-free
 * by design — the only cross-tenant auth path.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { GroupRef } from '@rocketflare/kit-contracts/org/groups'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type { FeatureFlagEvaluationBase } from '@rocketflare/kit-contracts/registry/features'
import {
  CONFINED_ROLE_SESSION_PATHS,
  roleIn,
  runsAheadOfRolloutIn,
} from '@rocketflare/kit-contracts/registry/roles'
import { createMiddleware } from 'hono/factory'
import { recordActivityAs } from '../../activity/activity'
import type { CoreConfig } from '../../config'
import { type KitDatabase, ownerDatabase, tenantDatabase } from '../../db/client'
import { listFeatureFlagRows, primeFeatureFlagRows } from '../../features/internal/features'
import { API_KEY_SESSION_PREFIX } from '../../identity/api-keys/internal/api-key-session'
import {
  API_KEY_TOUCH_INTERVAL_MS,
  touchApiKeyUsage,
  validateApiKey,
} from '../../identity/api-keys/internal/api-keys'
import { emailDomainAllowed } from '../../identity/email-domains'
import { cookieJar, readSessionToken } from '../../identity/sessions/cookies'
import {
  deleteSession,
  resolveSession,
  touchDue,
  touchSession,
  touchTenantAccess,
  updateSelectedTenant,
} from '../../identity/sessions/internal/sessions'
import { platformActingAs } from '../../jobs/internal/job-actor'
import { listUserDomainGrants } from '../../org/internal/domain-grants'
import {
  DomainUnavailableError,
  listDomainSettings,
  openDomainsFor,
  primeDomainSettings,
} from '../../org/internal/domain-settings'
import { listUserGroups } from '../../org/internal/groups'
import { primeTenantStatus } from '../../org/internal/tenant-status'
import {
  buildAbility,
  declaredRole,
  type HeldDomainGrant,
  optedOutFeatures,
  personActor,
  resolveDomainRoles,
  resolveFeatures,
  roleContractsOf,
  roleMatrixIfAny,
  roleMatrixOf,
  type StoredDomainSetting,
} from '../../permissions/internal'
import type { User } from '../../schema'
import type { CoreUnit } from '../../units/units'
import { ForbiddenError, UnauthorizedError } from '../errors'
import type { AppContext, AppEnv, AuthContext } from '../types'
import { isUnderPrefix } from './body-limit'
import { deferOrAwait } from './database'
import { hostOf } from './host'
import { seesAllRows } from './internal/permissions'

/** Fire-and-forget side effect: `waitUntil` when available, awaited inline otherwise; never throws. */
export function fireAndForget(c: AppContext, work: () => Promise<unknown>, what: string): void {
  void deferOrAwait(c, () =>
    work().catch(err => {
      c.get('logger').warn({ err }, `Failed to ${what}`)
    })
  )
}

/**
 * Resolve the cookie session into an `AuthContext`, or null when there is no valid cookie.
 * Throws 403 `blocked` / `tenant_suspended`. Shared by `authMiddleware`, `globalAdminMiddleware`
 * and the public `/auth/*` routes that need to know who is asking (session, select-tenant, cli).
 */
export async function resolveCookieAuth(
  c: AppContext,
  token: string | undefined = readSessionToken(cookieJar(c))
): Promise<AuthContext | null> {
  const resolved = await resolveCookie(c, token, 'refuse', REQUEST_READ(c))
  return resolved?.auth ?? null
}

/** The organisation a session had selected, when it is suspended. */
export interface SuspendedSelection {
  id: string
  name: string
  slug: string
}

/**
 * `resolveCookieAuth` for the two routes a person whose selected organisation is SUSPENDED must
 * still reach — `GET /auth/session` (to learn why) and `POST /auth/select-tenant` (to switch to
 * another membership). Instead of throwing 403 `tenant_suspended` it answers the session as if it
 * had no organisation (`tenantId: null`, no tenant role, no domains) and names the suspended one in
 * `suspendedTenant`. Never use it for anything that reads tenant data: every other route keeps the
 * refusal. Still throws 403 `blocked`.
 */
export async function resolveCookieAuthAllowingSuspended(
  c: AppContext
): Promise<{ auth: AuthContext; suspendedTenant: SuspendedSelection | null } | null> {
  return resolveCookie(c, readSessionToken(cookieJar(c)), 'detach', REQUEST_READ(c))
}

/**
 * Where a credential is read, and whether the read records itself: a request reads on its own
 * client and touches the session, key and tenant it used; a re-check ({@link reauthenticate}) reads
 * on the client it is handed and touches nothing, because it is not a use of the credential.
 */
interface CredentialRead {
  db: KitDatabase
  touch: boolean
}

const REQUEST_READ = (c: AppContext): CredentialRead => ({ db: c.get('db'), touch: true })

async function resolveCookie(
  c: AppContext,
  token: string | undefined,
  onSuspended: 'refuse' | 'detach',
  read: CredentialRead
): Promise<{ auth: AuthContext; suspendedTenant: SuspendedSelection | null } | null> {
  if (!token) return null
  const { db, touch } = read
  const resolved = await resolveSession(db, token)
  if (!resolved) return null

  const { session, user, accessRequestStatus } = resolved
  if (session.expiresAt.getTime() <= Date.now()) {
    if (touch) fireAndForget(c, () => deleteSession(db, session.id), 'delete expired session')
    return null
  }
  if (user.blockedAt) throw new ForbiddenError('Account is blocked', ERROR_CODES.blocked)
  let membership = resolved.membership
  let suspendedTenant: SuspendedSelection | null = null
  if (membership?.tenant.status === 'suspended') {
    if (onSuspended === 'refuse') {
      throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
    }
    const { id, name, slug } = membership.tenant
    suspendedTenant = { id, name, slug }
    // Nothing of the suspended organisation reaches the context, and the selection is not moved.
    membership = null
  }

  // A use is recorded at most hourly: inside the hour no statement is sent (the SQL throttles too).
  if (touch && touchDue(session.lastSeenAt)) {
    fireAndForget(c, () => touchSession(db, session.id), 'touch session')
  }
  if (membership && touch) {
    if (session.selectedTenantId !== membership.tenantId) {
      // The LATERAL join already fell back to another membership; persist the new selection.
      fireAndForget(
        c,
        () => updateSelectedTenant(db, session.id, membership.tenantId),
        'update selected tenant'
      )
    }
    if (touchDue(membership.tenantLastAccessedAt)) {
      fireAndForget(c, () => touchTenantAccess(db, membership.tenantId), 'touch tenant access')
    }
    // The one query read the organisation's status, flags and unit settings: the rest of the
    // request reads them from its memo (`db/internal/request-memo.ts`), never again.
    primeTenantStatus(db, membership.tenantId, membership.tenant)
    primeFeatureFlagRows(db, membership.tenantId, resolved.flagRows)
    primeDomainSettings(db, membership.tenantId, membership.domainSettings)
  }

  // The flag rows carry the resolved membership's overrides; a detached session has none.
  const flagRows = suspendedTenant
    ? resolved.flagRows.map(row => ({ ...row, override: null }))
    : resolved.flagRows
  const host = hostOf(c)
  const { units } = host
  if (membership && touch) {
    reportUnknownRole(c, units, { ...membership, user })
  }
  // Shut by default: a confined role's session resolves only on its own paths and the plumbing.
  const { pathname } = new URL(c.req.url)
  if (!UPLOAD_CONFIRM_RE.test(pathname)) {
    refuseConfinedRole(units, membership?.role ?? null, user.isGlobalAdmin, pathname)
  }
  // A role with no path of its own can use no feature and open no unit here, so it is told of none.
  const shut =
    membership !== null &&
    !user.isGlobalAdmin &&
    confinementOf(units, membership.role)?.length === 0
  const subject = {
    tenantId: membership?.tenantId ?? null,
    userId: user.id,
    aheadOfRollout: runsAheadOfRolloutIn(
      roleContractsOf(roleMatrixIfAny(units)),
      membership?.role ?? null
    ),
  }
  const [features, featuresOptedOut] = shut
    ? [[], []]
    : await Promise.all([
        resolveFeatures(c.get('config'), host, flagRows, subject),
        optedOutFeatures(c.get('config'), host, flagRows, subject),
      ])
  const domainRoles = resolveDomainRoles(
    membership?.role ?? null,
    membership?.domainGrants ?? [],
    roleContractsOf(roleMatrixIfAny(units))
  )
  const open = openDomainsFor(units, {
    tenantRole: shut ? null : declaredRole(roleMatrixIfAny(units), membership?.role),
    bypass: seesAllRows({
      isGlobalAdmin: user.isGlobalAdmin,
      tenantUser: membership ? { role: membership.role } : null,
      ...(membership ? { roles: roleMatrixOf(units) } : {}),
    }),
    grants: membership?.domainGrants ?? [],
    settings: membership?.domainSettings ?? [],
  })

  const actor = personActor('session', {
    userId: user.id,
    tenantId: membership?.tenantId ?? null,
    role: membership?.role ?? null,
    groupIds: (membership?.groups ?? []).map(g => g.id),
  })
  const auth: AuthContext = {
    user,
    tenantId: membership?.tenantId ?? null,
    tenantUser: membership ? { role: membership.role } : null,
    tenant: membership
      ? { id: membership.tenant.id, name: membership.tenant.name, slug: membership.tenant.slug }
      : null,
    session: { id: session.id },
    ability: buildAbility(
      {
        role: membership?.role ?? null,
        isGlobalAdmin: user.isGlobalAdmin,
        features,
        domainRoles,
        actor,
      },
      units
    ),
    actor,
    isGlobalAdmin: user.isGlobalAdmin,
    features,
    featuresOptedOut,
    groups: membership?.groups ?? [],
    domainRoles,
    domains: open.domains,
    grantedDomains: open.granted,
    accessRequestStatus,
  }
  return { auth, suspendedTenant }
}

async function resolveBearerAuth(
  c: AppContext,
  plaintext: string,
  read: CredentialRead
): Promise<AuthContext> {
  const { db, touch } = read
  const result = await validateApiKey(db, plaintext)
  if (!result.ok) throw new UnauthorizedError('Invalid API key')
  if (result.user.blockedAt) throw new ForbiddenError('Account is blocked', ERROR_CODES.blocked)
  // A key outlives the sign-in that minted it: `ALLOWED_EMAIL_DOMAINS` holds at every use.
  if (!emailDomainAllowed(c.get('config'), result.user.email)) {
    throw new ForbiddenError(
      'This email address is not in a domain this app accepts',
      ERROR_CODES.emailDomainNotAllowed
    )
  }
  if (result.tenant.status === 'suspended') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
  if (!apiKeyScopesAllow(result.key.scopes, c.req.method)) {
    throw new ForbiddenError(
      "This API key's scopes do not allow this request",
      ERROR_CODES.insufficientScope
    )
  }
  if (touch) {
    const lastUsed = result.key.lastUsedAt
    if (!lastUsed || Date.now() - lastUsed.getTime() >= API_KEY_TOUCH_INTERVAL_MS) {
      fireAndForget(c, () => touchApiKeyUsage(db, result.key.id), 'touch API key usage')
    }
    if (touchDue(result.tenantLastAccessedAt)) {
      fireAndForget(c, () => touchTenantAccess(db, result.tenant.id), 'touch tenant access')
    }
    primeTenantStatus(db, result.tenant.id, result.tenant)
    reportUnknownRole(c, hostOf(c).units, {
      tenantId: result.tenant.id,
      role: result.role,
      user: result.user,
    })
  }
  // The cookie path gets both of these out of `resolveSession`'s one query; a Bearer request has no
  // session row to join onto, so it pays two small reads — run together rather than in sequence.
  const [groups, flagRows, domainGrants, domainSettings] = await Promise.all([
    listUserGroups(db, result.tenant.id, result.user.id),
    listFeatureFlagRows(db, result.tenant.id),
    listUserDomainGrants(db, result.tenant.id, result.user.id),
    listDomainSettings(db, result.tenant.id),
  ])
  // A tenant key carries its CREATOR's groups, re-read on every request: removing someone
  // from a group narrows their keys on the next call, with nothing to revoke. Feature flags and
  // the domain grants those groups hold are re-read the same way, so a rollout or a grant reaches
  // API-key callers on their next request too.
  return tenantAuthContext(c.get('config'), {
    ...hostOf(c),
    user: result.user,
    tenant: result.tenant,
    role: result.role,
    groups,
    flagRows,
    domainGrants,
    domainSettings,
    sessionId: `${API_KEY_SESSION_PREFIX}${result.key.id}`,
    isGlobalAdmin: result.user.isGlobalAdmin,
  })
}

export interface TenantAuthInput {
  /** The app's units (`hostOf(c)`): their grants, deployment features and access modes. */
  units: readonly CoreUnit[]
  /** The app's contracts (`hostOf(c)`): the flag registry the features are resolved over. */
  contracts: KitContractsSlice<'features'>
  user: User
  tenant: { id: string; name: string; slug: string }
  role: MembershipRole
  groups: GroupRef[]
  flagRows: readonly FeatureFlagEvaluationBase[]
  /** The domain grants `groups` hold (`listUserDomainGrants`) — `[]` when the tenant has none. */
  domainGrants: readonly HeldDomainGrant[]
  /** The tenant's `domain_settings` rows (`listDomainSettings`) — `[]` when it has none. */
  domainSettings: readonly StoredDomainSetting[]
  /** What `AuthContext.session.id` reads — a credential without a session row names itself. */
  sessionId: string
  /** The person's platform flag — or `false` for a credential that must act as the member only. */
  isGlobalAdmin: boolean
  /** Which credential this is, for the ability's actor; an API key (the CLI's too) when absent. */
  actorKind?: 'apiKey' | 'mcp'
}

/**
 * The `AuthContext` of a credential bound to ONE tenant (an API key, an MCP access token): the
 * membership role, groups and features as read for this request, and the ability built from them
 * exactly as the cookie path builds it. One assembly, so no credential can drift from the others.
 */
export async function tenantAuthContext(
  cfg: CoreConfig,
  input: TenantAuthInput
): Promise<AuthContext> {
  // An API key and an MCP token are credentials a person mints for a program: a confined role has
  // no business with either, and one minted before the role changed stops working.
  refuseConfinedRole(input.units, input.role, input.isGlobalAdmin)
  const subject = {
    tenantId: input.tenant.id,
    userId: input.user.id,
    aheadOfRollout: runsAheadOfRolloutIn(roleContractsOf(roleMatrixOf(input.units)), input.role),
  }
  const [features, featuresOptedOut] = await Promise.all([
    resolveFeatures(cfg, input, input.flagRows, subject),
    optedOutFeatures(cfg, input, input.flagRows, subject),
  ])
  const domainRoles = resolveDomainRoles(
    input.role,
    input.domainGrants,
    roleContractsOf(roleMatrixOf(input.units))
  )
  const open = openDomainsFor(input.units, {
    tenantRole: declaredRole(roleMatrixOf(input.units), input.role),
    bypass: seesAllRows({
      isGlobalAdmin: input.isGlobalAdmin,
      tenantUser: { role: input.role },
      roles: roleMatrixOf(input.units),
    }),
    grants: input.domainGrants,
    settings: input.domainSettings,
  })
  const actor = personActor(input.actorKind ?? 'apiKey', {
    userId: input.user.id,
    tenantId: input.tenant.id,
    role: input.role,
    groupIds: input.groups.map(g => g.id),
  })
  return {
    user: input.user,
    tenantId: input.tenant.id,
    tenantUser: { role: input.role },
    tenant: { id: input.tenant.id, name: input.tenant.name, slug: input.tenant.slug },
    session: { id: input.sessionId },
    ability: buildAbility(
      {
        role: input.role,
        isGlobalAdmin: input.isGlobalAdmin,
        features,
        domainRoles,
        actor,
      },
      input.units
    ),
    actor,
    isGlobalAdmin: input.isGlobalAdmin,
    features,
    featuresOptedOut,
    groups: input.groups,
    domainRoles,
    domains: open.domains,
    grantedDomains: open.granted,
    accessRequestStatus: null,
  }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * A key's scopes limit what it may do: reads need `read`, `write` or `*`; everything else needs
 * `write` or `*`. Enforced here, once, for every Bearer request; the CASL check on the creator's
 * role still applies on top of it.
 */
function apiKeyScopesAllow(scopes: string[], method: string): boolean {
  if (scopes.includes('*') || scopes.includes('write')) return true
  return READ_METHODS.has(method.toUpperCase()) && scopes.includes('read')
}

function bearerToken(c: AppContext): string | undefined {
  const header = c.req.header('Authorization')
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined
}

/**
 * The request is authenticated: its auth context, and from here on a `platform` whose `jobs` stamps
 * every job this request enqueues with its person (`jobs/internal/job-actor.ts`), so the consumer
 * runs the job as that person — re-derived when it runs — or refuses it once they have lost access.
 */
function setAuth(c: AppContext, auth: AuthContext): void {
  c.set('auth', auth)
  const platform = c.get('platform')
  if (platform && auth.actor) c.set('platform', platformActingAs(platform, auth.actor))
}

/** Members already reported by this isolate, as `tenant:user:role`: one report each, not one a request. */
const reportedUnknownRoles = new Set<string>()

/**
 * A membership whose stored role the app does not declare (a role it removed, or a hand-edited
 * row) is about to be refused by {@link refuseConfinedRole}. Say so first, once per isolate and
 * member: a warning in the log, and a `member.role_unknown` row in the activity log, where an owner
 * sees it — and repairs it in People, which offers the row a role.
 */
function reportUnknownRole(
  c: AppContext,
  units: readonly CoreUnit[],
  held: { tenantId: string; role: string; user: Pick<User, 'id' | 'isGlobalAdmin'> }
): void {
  const { tenantId, role, user } = held
  if (user.isGlobalAdmin || declaredRole(roleMatrixIfAny(units), role)) return
  const key = `${tenantId}:${user.id}:${role}`
  if (reportedUnknownRoles.has(key)) return
  if (reportedUnknownRoles.size >= 1000) reportedUnknownRoles.clear()
  reportedUnknownRoles.add(key)
  c.get('logger').warn(
    { tenantId, userId: user.id, role },
    'auth: the membership holds a role the app does not declare; it grants nothing'
  )
  fireAndForget(
    c,
    () =>
      recordActivityAs(
        tenantDatabase(c.get('db'), tenantId),
        {
          tenantId,
          userId: user.id,
          type: 'member.role_unknown',
          subjectType: 'user',
          subjectId: user.id,
          metadata: { role },
        },
        // Nobody acted: the kit noticed a stored role it cannot honour.
        null
      ),
    'record an unknown role'
  )
}

/**
 * `POST /api/uploads/:id/confirm` lets a confined session through to `confirmUpload`, which refuses
 * it itself: a person moved into such a role after they sent a file leaves no stored bytes behind.
 */
const UPLOAD_CONFIRM_RE = /^\/api\/uploads\/[^/]+\/confirm\/?$/

/**
 * The paths `role` is confined to, or null for one that is not. A role the app does not declare is
 * confined to none: nothing says what it may do, and it may have been an outside person's.
 */
function confinementOf(units: readonly CoreUnit[], role: string): readonly string[] | null {
  const contract = roleIn(roleContractsOf(roleMatrixIfAny(units)), role)
  return contract ? contract.confinedTo : []
}

/**
 * 403 `role_confined` for a confined role (`AddedRole.confinedTo`), or one the app no longer
 * declares — outside its own paths and
 * `CONFINED_ROLE_SESSION_PATHS` when a `pathname` is given; always when none is (an API key, an MCP
 * token, the WebSocket of the organisation it is confined in). A global admin is never confined:
 * their authority is the platform flag. Every door that turns a credential into an `AuthContext`
 * calls it, so a route added later is shut to the role without anyone remembering to shut it.
 */
export function refuseConfinedRole(
  units: readonly CoreUnit[],
  role: string | null,
  isGlobalAdmin: boolean,
  pathname?: string
): void {
  if (!role || isGlobalAdmin) return
  const confinedTo = confinementOf(units, role)
  if (!confinedTo) return
  const allowed = [...confinedTo, ...CONFINED_ROLE_SESSION_PATHS]
  if (pathname !== undefined && allowed.some(prefix => isUnderPrefix(pathname, prefix))) return
  throw new ForbiddenError(
    'This account can only use what was shared with it',
    ERROR_CODES.roleConfined
  )
}

export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const bearer = bearerToken(c)
  const auth = bearer
    ? await resolveBearerAuth(c, bearer, REQUEST_READ(c))
    : await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Authentication required')
  setAuth(c, auth)
  scopeToTenant(c, auth.tenantId)
  await next()
})

/**
 * From here on the request's database is the organisation's own (`tenantDatabase`), and so is every
 * further handle it opens (a stream's). The credential was read, and is touched, on the owner's
 * handle; `/api/admin/*` and a session with no organisation keep it. `/mcp`, which signs people in by
 * OAuth token rather than through this middleware, calls it once it knows the caller.
 */
export function scopeToTenant(c: AppContext, tenantId: string | null): void {
  if (!tenantId) return
  c.set('db', tenantDatabase(c.get('db'), tenantId))
  const open = c.get('openDatabase')
  if (!open) return
  c.set('openDatabase', () => {
    const handle = open()
    return { ...handle, db: tenantDatabase(handle.db, tenantId) }
  })
}

/**
 * The request's credential (its Bearer key, else its session cookie) resolved again exactly as
 * {@link authMiddleware} resolved it, on `db` — for a response that outlives its request, such as
 * a stream re-checking its viewer on its own client. `null` when it no longer admits anybody:
 * signed out or expired, a revoked or expired key, a blocked account, a suspended organisation.
 * The membership, groups, grants and features are today's, so the caller re-asks its own question
 * of the context returned (the tenant it serves, the row it shows). Touches nothing.
 */
export async function reauthenticate(c: AppContext, db: KitDatabase): Promise<AuthContext | null> {
  // A credential is read as `authMiddleware` read it: before any organisation, on the owner's handle.
  const read: CredentialRead = { db: ownerDatabase(db), touch: false }
  try {
    const bearer = bearerToken(c)
    if (bearer) return await resolveBearerAuth(c, bearer, read)
    return (await resolveCookie(c, readSessionToken(cookieJar(c)), 'refuse', read))?.auth ?? null
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) return null
    throw err
  }
}

export const globalAdminMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Authentication required')
  if (!auth.isGlobalAdmin) throw new ForbiddenError('Global admin access required')
  setAuth(c, auth)
  await next()
})

/**
 * Stamp the unit (plugin or app domain) whose mount answers this request, after its
 * `authMiddleware`. `requestCtx` reads it for `unitRole` / `isUnitAdmin`; nothing else does.
 */
export function unitMiddleware(unitId: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('unitId', unitId)
    await next()
  })
}

/**
 * A unit's door, after its `authMiddleware` and stamp: 404 `domain_unavailable` unless the person
 * may open the unit here (`auth.domains`) — restricted to groups they are not in, or turned off for
 * the organisation. A session with no organisation passes, so the route answers `no_tenant` as
 * before. With no domain settings every unit is in `auth.domains` and nothing changes.
 */
export function unitDoorMiddleware(unitId: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get('auth')
    if (auth?.tenantId && !auth.domains.includes(unitId)) throw new DomainUnavailableError(unitId)
    await next()
  })
}
