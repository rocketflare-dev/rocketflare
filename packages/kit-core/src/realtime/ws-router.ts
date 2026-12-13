/**
 * `GET /ws?tenantId=` — WebSocket upgrade. Mounted WITHOUT `authMiddleware` (a browser
 * cannot set headers on an upgrade) so the route resolves the cookie itself with the same helper
 * the middleware uses: cookie → session → `resolveCookieAuth` (blocked / suspended → 403), then a
 * `tenant_users` membership check for the REQUESTED tenant (`?tenantId`, else the session's) — a
 * client-sent tenant id is never trusted without a matching row. Only then is the upgrade handed
 * to the platform's hub, `platform.realtime.accept(request, member)`, with the identity this route
 * resolved; nothing else of the client's request reaches the hub.
 *
 * A non-upgrade GET gets a JSON 426 envelope. The handshake is a GET, so the CSRF middleware does
 * not look at it, and CORS does not apply to upgrades: this route checks `Origin` itself, against the
 * same allowlist, before anything else (a client with no `Origin` header is not a browser).
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { and, eq } from 'drizzle-orm'
import { ApiError, ForbiddenError, UnauthorizedError } from '../http/errors'
import { refuseConfinedRole, resolveCookieAuth } from '../http/middleware/auth'
import { allowedOrigins } from '../http/middleware/cors'
import { isAllowedOrigin } from '../http/middleware/csrf'
import { platformOf } from '../http/middleware/platform'
import { unitsOf } from '../http/middleware/units'
import { createRouter } from '../http/router'
import { tenants, tenantUsers } from '../schema'

export const wsRouter = createRouter()

export const UPGRADE_REQUIRED_CODE = 'upgrade_required'

wsRouter.get('/', async c => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    throw new ApiError(426, 'Expected a WebSocket upgrade', UPGRADE_REQUIRED_CODE)
  }

  const origin = c.req.header('Origin')
  if (origin && !isAllowedOrigin(origin, allowedOrigins(c.get('config'), c.req.url))) {
    throw new ForbiddenError('Invalid request origin', ERROR_CODES.csrf)
  }

  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Authentication required')

  const requested = c.req.query('tenantId') || auth.tenantId
  if (!requested) throw new ForbiddenError('No organisation selected', ERROR_CODES.noTenant)

  const db = c.get('db')
  const [membership] = await db
    .select({ tenantId: tenantUsers.tenantId, status: tenants.status, role: tenantUsers.role })
    .from(tenantUsers)
    .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(and(eq(tenantUsers.userId, auth.user.id), eq(tenantUsers.tenantId, requested)))
    .limit(1)
  if (!membership) throw new ForbiddenError('Not a member of this organisation')
  // `resolveCookieAuth` judged the session's own organisation; the socket is for the REQUESTED
  // one, whose tenant-wide nudges a confined role there must not hear, whatever it is elsewhere.
  refuseConfinedRole(unitsOf(c), membership.role, auth.isGlobalAdmin)
  if (membership.status === 'suspended') {
    throw new ForbiddenError('Organisation is suspended', ERROR_CODES.tenantSuspended)
  }

  const hub = platformOf(c).realtime
  // A deployment without the hub binding has no socket to give: a 500, as it always was.
  if (!hub) throw new Error('Realtime is not configured: the platform has no hub')
  return hub.accept(c.req.raw, {
    tenantId: membership.tenantId,
    userId: auth.user.id,
    sessionId: auth.session.id,
  })
})
