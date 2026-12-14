// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/invite.ts`. Do not edit: it is written from the kit's own file.
/**
 * Public invitation routes by token: `GET /api/invite/:token` (details for the accept page —
 * no ids, no other members) and `POST /api/invite/:token/accept` (cookie session required; the
 * UI sends signed-out users to `/login?returnUrl=/invite/<token>`; the email must match). Accept
 * is transactional and answers with the session response so the UI can switch straight in.
 */

import { NotFoundError, UnauthorizedError } from '@rocketflare/kit-core/http/errors'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { requestRoles } from '@rocketflare/kit-core/http/middleware/units'
import { makeDefer } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { buildSessionResponse } from '@rocketflare/kit-core/identity/admission'
import { acceptInvitation, getInvitationDetails } from '@rocketflare/kit-core/org/invitations'

export const inviteRouter = createRouter()

inviteRouter.get('/:token', async c => {
  const details = await getInvitationDetails(c.get('db'), c.req.param('token'))
  if (!details) throw new NotFoundError('Invitation not found')
  return c.json(details)
})

inviteRouter.post('/:token/accept', async c => {
  const db = c.get('db')
  const cfg = c.get('config')
  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Sign in to accept this invitation')
  await acceptInvitation(db, {
    token: c.req.param('token'),
    user: auth.user,
    sessionId: auth.session.id,
    actor: auth.actor,
    roles: requestRoles(c),
    realtime: { defer: makeDefer(c), hub: platformOf(c).realtime },
    maxOwnedTenants: cfg.MAX_OWNED_TENANTS_PER_USER,
    emailDomains: cfg,
  })
  const refreshed = await resolveCookieAuth(c)
  if (!refreshed) throw new UnauthorizedError()
  return c.json(await buildSessionResponse(db, cfg, refreshed))
})
