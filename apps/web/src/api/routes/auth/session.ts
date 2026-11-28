/**
 * `/auth/methods`, `/auth/session`, `/auth/select-tenant`, `/auth/logout`. NOT behind
 * `authMiddleware`: `/auth/session` must answer 200 for a valid cookie with NO tenant so the UI can
 * route to /select-tenant or /pending. Cookie only — Bearer keys are an `/api/*` credential.
 */
import type { AuthMethods, LogoutResponse } from '@rocketflare/shared/auth'
import { selectTenantRequestSchema } from '@rocketflare/shared/auth'
import { and, eq } from 'drizzle-orm'
import { hasOidc, isOidcOnly } from '../../../config'
import { tenantUsers } from '../../../db/schema'
import { serverUnits } from '../../../units/server'
import { clearSessionCookie } from '../../auth/cookies'
import { pluginLoginMethods } from '../../auth/plugin-login-methods'
import { configuredProviders, oidcEndSessionUrl } from '../../auth/providers'
import { deleteSession, updateSelectedTenant, userTenantIds } from '../../auth/sessions'
import { resolveCookieAuth } from '../../middleware/auth'
import { buildSessionResponse } from '../../services/auth'
import { unitsOff } from '../../services/domain-switch'
import { closeSessionSockets } from '../../services/realtime'
import type { AppContext } from '../../types'
import { ForbiddenError, UnauthorizedError } from '../../utils/core/errors'
import { getSingleTenant } from '../../utils/db/tenant-helpers'
import { makeDefer, requireMultiTenant } from '../../utils/routes/route-helpers'
import { createRouter } from '../../utils/routes/router'
import { validate } from '../../utils/routes/validate'

export const sessionRouter = createRouter()

/**
 * A plugin's methods, less those of a plugin turned off for THE tenant under `TENANCY_MODE=single`
 * — the one case where the organisation is known before anybody signs in. Under `multi` the page
 * cannot know whose sign-in it is, so every installed plugin's method shows and the plugin's
 * `identityFor().signIn` refuses where it is off.
 */
async function offeredPluginMethods(c: AppContext) {
  const cfg = c.get('config')
  const methods = pluginLoginMethods(serverUnits, cfg, c.get('logger'))
  if (methods.length === 0 || cfg.TENANCY_MODE !== 'single') return methods
  const db = c.get('db')
  const tenant = await getSingleTenant(db)
  if (!tenant) return methods
  const off = await unitsOff(db, tenant.id)
  return off.size === 0 ? methods : methods.filter(m => !off.has(m.id.split(':')[0] ?? ''))
}

sessionRouter.get('/methods', async c => {
  const cfg = c.get('config')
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
  const pluginMethods = await offeredPluginMethods(c)
  if (pluginMethods.length > 0) methods.pluginMethods = pluginMethods
  return c.json(methods)
})

async function requireCookieAuth(c: AppContext) {
  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Not signed in')
  return auth
}

sessionRouter.get('/session', async c => {
  const auth = await requireCookieAuth(c)
  return c.json(await buildSessionResponse(c.get('db'), c.get('config'), auth))
})

sessionRouter.post('/select-tenant', validate('json', selectTenantRequestSchema), async c => {
  const cfg = c.get('config')
  requireMultiTenant(cfg)
  const auth = await requireCookieAuth(c)
  const db = c.get('db')
  const { tenantId } = c.req.valid('json')
  const membership = await db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, auth.user.id)),
  })
  if (!membership) throw new ForbiddenError('You are not a member of that organisation')
  await updateSelectedTenant(db, auth.session.id, tenantId)
  const refreshed = await resolveCookieAuth(c)
  if (!refreshed) throw new UnauthorizedError('Not signed in')
  return c.json(await buildSessionResponse(db, cfg, refreshed))
})

/**
 * 204, or — when an OIDC issuer is configured and advertises an `end_session_endpoint` — 200
 * `{ endSessionUrl }` so the browser ends the issuer's session too (otherwise an OIDC-only login
 * page would sign the user straight back in). The local session is gone either way.
 */
sessionRouter.post('/logout', async c => {
  const cfg = c.get('config')
  const auth = await resolveCookieAuth(c).catch(() => null)
  if (auth) {
    const db = c.get('db')
    await deleteSession(db, auth.session.id)
    closeSessionSockets(
      { defer: makeDefer(c), env: c.env },
      await userTenantIds(db, auth.user.id),
      auth.session.id
    )
  }
  clearSessionCookie(c)
  if (hasOidc(cfg)) {
    const endSessionUrl = await oidcEndSessionUrl(cfg).catch(err => {
      c.get('logger').warn({ err }, 'OIDC discovery failed during logout; local logout only')
      return null
    })
    if (endSessionUrl) return c.json({ endSessionUrl } satisfies LogoutResponse)
  }
  return c.body(null, 204)
})
