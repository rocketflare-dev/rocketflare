/**
 * Signing in to a native app through the system browser, as the routes under `/auth/native` run it.
 * Google and others refuse sign-in inside a WebView, so the app opens the browser, the person signs
 * in there as they always do, says yes on one page, and the app ends up with a session of its own.
 *
 * 1. `nativeSignInStart`: the app's redirect URI must be one a unit declares (`./native-apps.ts`).
 *    Creates nothing. The page always asks, remembered or not: a phone may be shared.
 * 2. `confirmNativeSignIn`: mints a code (256 bits, only its hash stored, 60 seconds) bound to the
 *    browser's session, the organisation the page showed and the app's PKCE challenge.
 * 3. `redeemNativeSignIn`: deletes the code whatever happens next, checks the verifier, and makes a
 *    session through `establishSession`. The token is only ever in the cookie.
 *
 * **The new session is no better than the browser's.** Steps 2 and 3 ask the same questions
 * (`handedOn`) of the database, so what ended in between ends the hand-off. Signing the browser out
 * deletes its session row, and the code with it. The new session ends by the browser's own bound
 * (`max_expires_at`) and carries the time of its sign-in and the SSO it came from.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  type NativeConfirmRequest,
  type NativeConfirmResponse,
  type NativeRedeemRequest,
  type NativeSignInDetails,
  nativeSignInQuerySchema,
} from '@rocketflare/kit-contracts/identity/auth'
import { and, eq, gt, isNull, lt } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import { isIdpManaged } from '../../config'
import { hashToken, safeEqual } from '../../crypto/internal/hash'
import { randomToken, toBase64Url } from '../../crypto/internal/ids'
import { type KitDatabase, pgErrorCode } from '../../db/client'
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../http/errors'
import { refuseConfinedRole } from '../../http/middleware/auth'
import { assertSameOrigin } from '../../http/middleware/csrf'
import type { AuthContext } from '../../http/types'
import type { Logger } from '../../observability/logger'
import { DomainUnavailableError, isUnitOff } from '../../org/internal/domain-switch'
import { tenantUsers } from '../../org/internal/tables/tenant-users'
import { tenants } from '../../org/tables/tenants'
import { roleMatrixOf } from '../../permissions/internal'
import { actorOfAuth } from '../../permissions/internal/actor'
import { roleProperties } from '../../permissions/roles'
import type { CoreUnit } from '../../units/units'
import { emailDomainAllowed } from '../email-domains'
import type { CookieJar } from '../sessions/cookies'
import type { SessionSso } from '../sessions/internal/sessions'
import { nativeSignInCodes } from '../tables/native-sign-in-codes'
import { userSessions } from '../tables/user-sessions'
import { type User, users } from '../tables/users'
import { type AuthRedirect, loginError } from './internal/login-redirects'
import { type CurrentAuth, establishSession, loginRequestMeta } from './login'
import { type DeclaredNativeApp, nativeSignInApps, redirectMatches } from './native-apps'
import { type SsoCheck, ssoAllows } from './sso-policy'

export const NATIVE_CODE_TTL_MS = 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export interface NativeSignInDeps {
  db: KitDatabase
  config: CoreConfig
  logger: Pick<Logger, 'info'>
  sso: SsoCheck
  /** Every unit (`kit.units`): the apps they declare, and the role matrix. */
  units: readonly CoreUnit[]
}

const declaredApp = (
  { units, config }: Pick<NativeSignInDeps, 'config' | 'units'>,
  redirectUri: string
) => nativeSignInApps(units, config).find(a => redirectMatches(a.redirectUri, redirectUri))

/** The declared app `redirectUri` belongs to: 404 when none is declared at all, 400 when not this. */
function requireApp(
  deps: Pick<NativeSignInDeps, 'config' | 'units'>,
  redirectUri: string | undefined
): DeclaredNativeApp {
  if (nativeSignInApps(deps.units, deps.config).length === 0) throw new NotFoundError()
  const app = redirectUri && declaredApp(deps, redirectUri)
  if (!app) {
    throw new BadRequestError('redirect_uri is not one this app declares', 'invalid_redirect_uri')
  }
  return app
}

/**
 * `GET /auth/native`: where the browser goes next. The return path carries the whole request, so it
 * works from a sign-in link opened in another tab or browser.
 */
export async function nativeSignInStart(
  deps: Pick<NativeSignInDeps, 'config' | 'units'>,
  query: { redirect_uri?: string; challenge?: string; state?: string },
  currentAuth: CurrentAuth
): Promise<AuthRedirect> {
  requireApp(deps, query.redirect_uri)
  const parsed = nativeSignInQuerySchema.safeParse(query)
  if (!parsed.success) throw new ValidationError(parsed.error.issues)
  const params = new URLSearchParams(parsed.data)
  const returnTo = `returnUrl=${encodeURIComponent(`/auth/native?${params}`)}`
  const confirm: AuthRedirect = { location: `/native/confirm?${params}`, status: 302 }
  let auth: AuthContext | null
  try {
    auth = await currentAuth()
  } catch (err) {
    switch (err instanceof ApiError ? err.code : undefined) {
      case ERROR_CODES.blocked:
        return loginError('blocked')
      case ERROR_CODES.tenantSuspended:
        // It names the suspended organisation, and offers the person's others.
        return { location: `/select-tenant?${returnTo}`, status: 302 }
      case ERROR_CODES.roleConfined:
        // The page says so, and offers another account.
        return confirm
      default:
        throw err
    }
  }
  if (!auth) return { location: `/login?${returnTo}`, status: 302 }
  if (!auth.tenantId) {
    // Single mode has nothing to choose: `/` says what a web sign-in would.
    if (deps.config.TENANCY_MODE === 'single') return { location: '/', status: 302 }
    return { location: `/select-tenant?${returnTo}`, status: 302 }
  }
  return confirm
}

interface HandedOn {
  user: User
  tenant: { id: string; name: string }
  endsBy: Date | null
  signedInAt: Date
  sso: SessionSso | null
}

/**
 * May the browser session `sessionId` be handed to `app`, for the organisation `tenantId`? Null when
 * the session is gone or over; a refusal is thrown. Read from the database, never from the request's
 * auth context, because redeeming has none.
 */
async function handedOn(
  deps: NativeSignInDeps,
  app: DeclaredNativeApp,
  { sessionId, tenantId }: { sessionId: string; tenantId: string }
): Promise<HandedOn | null> {
  const { db, config, units } = deps
  const [row] = await db
    .select({
      session: userSessions,
      user: users,
      role: tenantUsers.role,
      tenant: { id: tenants.id, name: tenants.name, status: tenants.status },
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .leftJoin(
      tenantUsers,
      and(eq(tenantUsers.userId, userSessions.userId), eq(tenantUsers.tenantId, tenantId))
    )
    .leftJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(
      and(
        eq(userSessions.id, sessionId),
        gt(userSessions.expiresAt, new Date()),
        // A visitor's session on a public site host is never the app's.
        isNull(userSessions.siteHost)
      )
    )
    .limit(1)
  if (!row) return null
  const { session, user, role, tenant } = row
  if (user.blockedAt) throw new ForbiddenError('Account is blocked', ERROR_CODES.blocked)
  if (!emailDomainAllowed(config, user.email)) {
    throw new ForbiddenError(
      'This email address is not in a domain this app accepts',
      ERROR_CODES.emailDomainNotAllowed
    )
  }
  if (!role || !tenant) {
    throw new ForbiddenError('Not a member of that organisation', ERROR_CODES.noTenant)
  }
  if (tenant.status !== 'active') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
  if (roleProperties(roleMatrixOf(units), role).platform) throw actingSession()
  refuseConfinedRole(units, role, user.isGlobalAdmin)
  if (await isUnitOff(db, tenant.id, app.unitId)) throw new DomainUnavailableError(app.unitId)

  const sso: SessionSso | null = session.ssoPluginId
    ? { pluginId: session.ssoPluginId, connectionId: session.ssoConnectionId ?? undefined }
    : null
  const decision = await deps.sso([user.email])
  if (!ssoAllows(decision, sso ?? 'core')) {
    throw new ForbiddenError(
      'This organisation requires single sign-on',
      ERROR_CODES.ssoRequired,
      decision.required && decision.method ? { method: decision.method } : undefined
    )
  }
  // A session from before `OIDC_MANAGED_TENANCY` was turned on has no bound: count from its start.
  const endsBy =
    session.maxExpiresAt ??
    (isIdpManaged(config)
      ? new Date(session.createdAt.getTime() + config.OIDC_SESSION_MAX_AGE_DAYS * DAY_MS)
      : null)
  if (endsBy && endsBy.getTime() <= Date.now()) {
    throw new ForbiddenError('Sign in again to continue', ERROR_CODES.signInAgain)
  }
  return {
    user,
    tenant: { id: tenant.id, name: tenant.name },
    endsBy,
    signedInAt: session.createdAt,
    sso,
  }
}

const actingSession = () =>
  new ForbiddenError(
    'A session acting as support or for somebody else cannot sign in to an app',
    ERROR_CODES.actingSession
  )

/** The browser's own session, checked: 401 signed out, 403 with no organisation or not one's own. */
async function browserSession(
  deps: NativeSignInDeps,
  app: DeclaredNativeApp,
  currentAuth: CurrentAuth,
  shown?: { userId: string; tenantId: string }
): Promise<HandedOn & { sessionId: string }> {
  const auth = await currentAuth()
  if (!auth) throw new UnauthorizedError('Authentication required')
  if (shown && (shown.userId !== auth.user.id || shown.tenantId !== auth.tenantId)) {
    throw new ConflictError(
      'The account or organisation in this browser has changed',
      ERROR_CODES.sessionChanged
    )
  }
  if (!auth.tenantId) {
    throw new ForbiddenError('No organisation selected', ERROR_CODES.noTenant)
  }
  const actor = actorOfAuth(auth)
  if (actor.via !== 'session' || actor.userId !== auth.user.id) throw actingSession()
  const sessionId = auth.session.id
  const from = await handedOn(deps, app, { sessionId, tenantId: auth.tenantId })
  if (!from) throw new UnauthorizedError('Authentication required')
  return { ...from, sessionId }
}

/** `GET /auth/native/request`: what the page shows. */
export async function nativeSignInDetails(
  deps: NativeSignInDeps,
  redirectUri: string,
  currentAuth: CurrentAuth
): Promise<NativeSignInDetails> {
  const app = requireApp(deps, redirectUri)
  const { user, tenant } = await browserSession(deps, app, currentAuth)
  return {
    app: { name: app.name },
    user: { id: user.id, name: user.name, email: user.email },
    tenant,
  }
}

/** `POST /auth/native/confirm`: the person's "yes", for the account and organisation they were shown. */
export async function confirmNativeSignIn(
  deps: NativeSignInDeps,
  request: { url: string; headers: Headers },
  input: NativeConfirmRequest,
  currentAuth: CurrentAuth
): Promise<NativeConfirmResponse> {
  const app = requireApp(deps, input.redirectUri)
  // The CSRF middleware skips a request with a Bearer header, and this one reads only the cookie.
  assertSameOrigin(deps.config, request.url, request.headers)
  const { sessionId, tenant } = await browserSession(deps, app, currentAuth, input)
  const code = randomToken(32)
  const row = {
    codeHash: await hashToken(code),
    challenge: input.challenge,
    redirectUri: input.redirectUri,
    sessionId,
    selectedTenantId: tenant.id,
    expiresAt: new Date(Date.now() + NATIVE_CODE_TTL_MS),
  }
  try {
    await deps.db.insert(nativeSignInCodes).values(row)
  } catch (err) {
    // A foreign key: the browser signed out, or the organisation was deleted, since the check.
    if (pgErrorCode(err) === '23503') throw new UnauthorizedError('Authentication required')
    throw err
  }
  return {
    redirectTo: `${input.redirectUri}?${new URLSearchParams({ code, state: input.state })}`,
  }
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return toBase64Url(new Uint8Array(digest))
}

/**
 * `POST /auth/native/redeem`: the code and its verifier for a session. The delete is the claim, so
 * of two attempts at once one finds the row, and a wrong verifier has used the code up. One answer
 * for every bad code, which tells a guesser nothing.
 */
export async function redeemNativeSignIn(
  deps: NativeSignInDeps,
  jar: CookieJar,
  request: { url: string; headers: Headers },
  input: NativeRedeemRequest
): Promise<void> {
  const { db, config, units } = deps
  if (nativeSignInApps(units, config).length === 0) throw new NotFoundError()
  // The CSRF middleware skips a request with no session cookie. Without this, another site could
  // sign its visitor's browser in to the attacker's account.
  assertSameOrigin(config, request.url, request.headers)

  const invalid = () => new BadRequestError('This code is not valid', ERROR_CODES.invalidCode)
  const [code] = await db
    .delete(nativeSignInCodes)
    .where(eq(nativeSignInCodes.codeHash, await hashToken(input.code)))
    .returning()
  if (!code || code.expiresAt.getTime() <= Date.now()) throw invalid()
  if (!safeEqual(await challengeOf(input.verifier), code.challenge)) throw invalid()

  const app = declaredApp(deps, code.redirectUri)
  if (!app) throw invalid()
  const tenantId = code.selectedTenantId
  const from = await handedOn(deps, app, { sessionId: code.sessionId, tenantId })
  if (!from) throw invalid()
  const { user, endsBy, signedInAt, sso } = from
  // Every session of the person may have been ended since `handedOn` read this one, too early to
  // include the new one. The lock waits for a delete that is under way.
  const stillStands = async () => {
    const [browser] = await db
      .select({ id: userSessions.id })
      .from(userSessions)
      .where(eq(userSessions.id, code.sessionId))
      .for('share')
    if (!browser) throw invalid()
  }
  await establishSession({ db, config }, jar, loginRequestMeta(request.headers), user, tenantId, {
    endsBy,
    signedInAt,
    sso,
    stillStands,
  })
  deps.logger.info({ userId: user.id, tenantId, app: app.name }, 'Signed in to a native app')
}

/** Nightly prune (`jobs/internal/scheduled.ts`): codes nobody used. Returns the count removed. */
export async function pruneNativeSignInCodes(db: KitDatabase): Promise<number> {
  const rows = await db
    .delete(nativeSignInCodes)
    .where(lt(nativeSignInCodes.expiresAt, new Date()))
    .returning({ id: nativeSignInCodes.id })
  return rows.length
}
