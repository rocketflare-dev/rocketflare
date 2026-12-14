// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/providers.ts`. Do not edit: it is written from the kit's own file.
/**
 * Linked OAuth identities for the signed-in user: `GET /auth/providers`,
 * `DELETE /auth/providers/:provider`. Cookie session required. Linking happens through
 * `GET /auth/:provider?link=1` (oauth.ts).
 */

import { NotFoundError, UnauthorizedError } from '@rocketflare/kit-core/http/errors'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { getProvider } from '@rocketflare/kit-core/identity/providers'
import {
  listProviderLinks,
  unlinkProvider,
} from '@rocketflare/kit-core/identity/providers/oauth-providers'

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
