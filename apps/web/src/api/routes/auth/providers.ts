/**
 * Linked OAuth identities for the signed-in user: `GET /auth/providers`,
 * `DELETE /auth/providers/:provider`. Cookie session required. Linking happens through
 * `GET /auth/:provider?link=1` (oauth.ts).
 */

import { listProviderLinks, unlinkProvider } from '@rocketflare/kit-core/identity/providers/oauth-providers'
import { getProvider } from '@rocketflare/kit-core/identity/providers'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { NotFoundError, UnauthorizedError } from '@rocketflare/kit-core/http/errors'
import { createRouter } from '@rocketflare/kit-core/http/router'

export const providerManagementRouter = createRouter()

providerManagementRouter.get('/providers', async c => {
  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Not signed in')
  return c.json({ providers: await listProviderLinks(c.get('db'), auth.user.id) })
})

providerManagementRouter.delete('/providers/:provider', async c => {
  const auth = await resolveCookieAuth(c)
  if (!auth) throw new UnauthorizedError('Not signed in')
  const def = getProvider(c.req.param('provider'))
  if (!def) throw new NotFoundError('Unknown provider')
  const removed = await unlinkProvider(c.get('db'), auth.user.id, def.id)
  if (!removed) throw new NotFoundError('Provider is not linked')
  return c.body(null, 204)
})
