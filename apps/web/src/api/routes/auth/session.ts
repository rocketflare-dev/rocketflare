/**
 * `/auth/methods`, `/auth/session`, `/auth/select-tenant`, `/auth/logout`. NOT behind
 * `authMiddleware`: `/auth/session` must answer 200 for a valid cookie with NO tenant so the UI can
 * route to /select-tenant or /pending. Cookie only — Bearer keys are an `/api/*` credential. The
 * membership check, sign-out and the methods offered are `api/auth/session-actions.ts`.
 */
import type { LogoutResponse } from '@rocketflare/shared/auth'
import { selectTenantRequestSchema } from '@rocketflare/shared/auth'
import { serverUnits } from '../../../units/server'
import { cookieJar } from '../../auth/cookies'
import { authMethods, selectSessionTenant, signOut } from '../../auth/session-actions'
import { resolveCookieAuth, resolveCookieAuthAllowingSuspended } from '../../middleware/auth'
import { platformOf } from '../../middleware/platform'
import { buildSessionResponse } from '../../services/auth'
import type { AppContext } from '../../types'
import { UnauthorizedError } from '../../utils/core/errors'
import { makeDefer, requireMultiTenant } from '../../utils/routes/route-helpers'
import { createRouter } from '../../utils/routes/router'
import { validate } from '../../utils/routes/validate'

export const sessionRouter = createRouter()

sessionRouter.get('/methods', async c => {
  const deps = { db: c.get('db'), config: c.get('config'), logger: c.get('logger') }
  return c.json(await authMethods(deps, serverUnits))
})

/**
 * The session, read so that a SUSPENDED selected organisation does not refuse it: the answer then
 * has no organisation and `suspendedTenant` names it. Only these two routes read it this way.
 */
async function requireCookieSession(c: AppContext) {
  const resolved = await resolveCookieAuthAllowingSuspended(c)
  if (!resolved) throw new UnauthorizedError('Not signed in')
  return resolved
}

sessionRouter.get('/session', async c => {
  const { auth, suspendedTenant } = await requireCookieSession(c)
  return c.json(
    await buildSessionResponse(c.get('db'), c.get('config'), auth, {
      suspendedTenantId: suspendedTenant?.id ?? null,
    })
  )
})

/** Reachable from a suspended selection too: switching away is how the person gets out of it. */
sessionRouter.post('/select-tenant', validate('json', selectTenantRequestSchema), async c => {
  const cfg = c.get('config')
  requireMultiTenant(cfg)
  const { auth } = await requireCookieSession(c)
  const db = c.get('db')
  const { tenantId } = c.req.valid('json')
  await selectSessionTenant(db, { sessionId: auth.session.id, userId: auth.user.id }, tenantId)
  const refreshed = await resolveCookieAuth(c)
  if (!refreshed) throw new UnauthorizedError('Not signed in')
  return c.json(await buildSessionResponse(db, cfg, refreshed))
})

/** 204, or 200 `{ endSessionUrl }` when the OIDC issuer advertises an `end_session_endpoint`. */
sessionRouter.post('/logout', async c => {
  const { endSessionUrl } = await signOut(
    {
      db: c.get('db'),
      config: c.get('config'),
      logger: c.get('logger'),
      realtime: { defer: makeDefer(c), hub: platformOf(c).realtime },
    },
    cookieJar(c)
  )
  if (endSessionUrl) return c.json({ endSessionUrl } satisfies LogoutResponse)
  return c.body(null, 204)
})
