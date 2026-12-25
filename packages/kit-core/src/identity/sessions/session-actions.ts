/**
 * What the session routes do beyond reading the session: the sign-in methods the login page may
 * offer (`GET /auth/methods`), switching the session's organisation (`POST /auth/select-tenant`)
 * and signing out, of this session (`POST /auth/logout`) or of all (`POST /auth/logout/everywhere`).
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { AuthMethods } from '@rocketflare/kit-contracts/identity/auth'
import { and, eq } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import { hasOidc, isOidcOnly } from '../../config'
import type { KitDatabase } from '../../db/client'
import { ForbiddenError } from '../../http/errors'
import type { AuthContext } from '../../http/types'
import type { Logger } from '../../observability/logger'
import { unitsOff } from '../../org/internal/domain-switch'
import { tenantUsers } from '../../org/internal/tables/tenant-users'
import { getSingleTenant } from '../../org/internal/tenant-creation'
import { tenants } from '../../org/tables/tenants'
import {
  closeSessionSockets,
  closeUserSockets,
  type Realtime,
} from '../../realtime/internal/realtime'
import { configuredProviders } from '../providers'
import { oidcEndSessionUrl } from '../providers/oidc'
import {
  type LoginMethodSource,
  pluginLoginMethods,
} from '../sign-in/internal/plugin-login-methods'
import { type CookieJar, clearSessionCookie, readSessionToken } from './cookies'
import {
  deleteSessionByToken,
  deleteUserSessions,
  updateSelectedTenant,
  userTenantIds,
} from './internal/sessions'

/**
 * A plugin's methods, less those of a plugin turned off for THE tenant under `TENANCY_MODE=single`
 * — the one case where the organisation is known before anybody signs in. Under `multi` the page
 * cannot know whose sign-in it is, so every installed plugin's method shows and the plugin's
 * `identityFor().signIn` refuses where it is off.
 */
async function offeredPluginMethods(
  deps: { db: KitDatabase; config: CoreConfig; logger: Pick<Logger, 'warn'> },
  units: readonly LoginMethodSource[]
) {
  const { db, config: cfg } = deps
  const methods = pluginLoginMethods(units, cfg, deps.logger)
  if (methods.length === 0 || cfg.TENANCY_MODE !== 'single') return methods
  const tenant = await getSingleTenant(db)
  if (!tenant) return methods
  const off = await unitsOff(db, tenant.id)
  return off.size === 0 ? methods : methods.filter(m => !off.has(m.id.split(':')[0] ?? ''))
}

/** `GET /auth/methods` for the app's unit list (`serverUnits`, passed by the route). */
export async function authMethods(
  deps: { db: KitDatabase; config: CoreConfig; logger: Pick<Logger, 'warn'> },
  units: readonly LoginMethodSource[]
): Promise<AuthMethods> {
  const cfg = deps.config
  const methods: AuthMethods = {
    magicLink: !isOidcOnly(cfg),
    providers: configuredProviders(cfg),
    devLogin: cfg.APP_ENV === 'development',
  }
  // Only when an issuer is configured, so a deployment without OIDC answers exactly as before.
  if (hasOidc(cfg)) {
    methods.oidc = { label: cfg.OIDC_LABEL }
    methods.oidcOnly = isOidcOnly(cfg)
  }
  // Only when a plugin contributes one; shown under `oidcOnly` too — they are SSO as well.
  const pluginMethods = await offeredPluginMethods(deps, units)
  if (pluginMethods.length > 0) methods.pluginMethods = pluginMethods
  // The domain fence, named so the page can ask for an address in it (the server enforces it).
  if (cfg.ALLOWED_EMAIL_DOMAINS.length > 0) methods.allowedEmailDomains = cfg.ALLOWED_EMAIL_DOMAINS
  return methods
}

/**
 * Point the session at `tenantId`, which must be one of the person's memberships (403 otherwise)
 * and not suspended (403 `tenant_suspended`, the selection left as it was: a suspended selection
 * would refuse every later request). The caller re-resolves the session afterwards for the
 * response.
 */
export async function selectSessionTenant(
  db: KitDatabase,
  /** The caller (`auth`): their session is moved, to one of their own memberships. */
  auth: Pick<AuthContext, 'actor'> & { session: { id: string }; user: { id: string } },
  tenantId: string
): Promise<void> {
  const [membership] = await db
    .select({ status: tenants.status })
    .from(tenantUsers)
    .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, auth.user.id)))
    .limit(1)
  if (!membership) throw new ForbiddenError('You are not a member of that organisation')
  if (membership.status === 'suspended') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }
  await updateSelectedTenant(db, auth.session.id, tenantId)
}

interface SignOutDeps {
  db: KitDatabase
  config: CoreConfig
  logger: Pick<Logger, 'info' | 'warn'>
  realtime: Realtime
}

/**
 * `POST /auth/logout`: end the session the cookie names (and close its sockets in every tenant),
 * clear the cookie whether or not there was one, and answer the issuer's `end_session_endpoint`
 * when an OIDC issuer is configured and advertises one — so the browser ends the issuer's session
 * too (otherwise an OIDC-only login page would sign the person straight back in). A discovery
 * failure is logged and answers null: the local sign-out stands either way.
 *
 * The session is found by the cookie's token alone, never through the full auth context: a
 * blocked person (or a suspended organisation) refuses that context, and the row must still go,
 * or unblocking the person before it expires would revive a token they had signed out.
 */
export async function signOut(
  deps: SignOutDeps,
  jar: CookieJar
): Promise<{ endSessionUrl: string | null }> {
  const { db } = deps
  const token = readSessionToken(jar)
  const ended = token ? await deleteSessionByToken(db, token) : null
  if (ended) closeSessionSockets(deps.realtime, await userTenantIds(db, ended.userId), ended.id)
  clearSessionCookie(jar)
  return { endSessionUrl: await issuerSignOutUrl(deps) }
}

/**
 * `POST /auth/logout/everywhere`: end every session of the signed-in person, this one, their native
 * apps' and those on public site hosts included, for somebody who lost a device. Only ever the
 * caller's own. What is not a session stays: an API key, a connected AI client.
 */
export async function signOutOfEverySession(
  deps: SignOutDeps,
  jar: CookieJar,
  auth: Pick<AuthContext, 'actor'> & { user: { id: string } }
): Promise<{ endSessionUrl: string | null }> {
  const { db } = deps
  const userId = auth.user.id
  // Read first: once the sessions are gone, a failure could not be tried again to close the sockets.
  const tenantIds = await userTenantIds(db, userId)
  const ended = await deleteUserSessions(db, userId)
  closeUserSockets(deps.realtime, tenantIds, userId)
  deps.logger.info({ userId, ended }, 'Signed out everywhere')
  clearSessionCookie(jar)
  return { endSessionUrl: await issuerSignOutUrl(deps) }
}

/** Where the browser ends the OIDC issuer's own session; null without one, or when it cannot say. */
async function issuerSignOutUrl({
  config,
  logger,
}: Pick<SignOutDeps, 'config' | 'logger'>): Promise<string | null> {
  if (!hasOidc(config)) return null
  return oidcEndSessionUrl(config).catch(err => {
    logger.warn({ err }, 'OIDC discovery failed during logout; local logout only')
    return null
  })
}
