/**
 * `/api/keys`: tenant API keys. Admin+ throughout; the plaintext appears exactly once, in the
 * `POST` response. Revoke is soft (`revokedAt`), never a delete.
 *
 * Thin: each handler validates, calls ONE service in `services/api-keys.ts` with the caller's
 * `auth` and the raw path id, and answers. `manage ApiKey`, the tenant and the redaction (the
 * prefix only, after creation) are the service's.
 */
import { createApiKeyRequestSchema } from '@rocketflare/shared/api-keys'
import { paginationQuerySchema } from '@rocketflare/shared/pagination'
import { createApiKeyAs, listApiKeys, revokeApiKeyAs } from '../services/api-keys'
import { paginated } from '../utils/routes/pagination'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const keysRouter = createRouter()

keysRouter.get('/', validate('query', paginationQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listApiKeys({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})

keysRouter.post('/', validate('json', createApiKeyRequestSchema), async c => {
  const { db, cfg, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(await createApiKeyAs({ db, cfg, tenantId, auth, defer }, c.req.valid('json')), 201)
})

keysRouter.delete('/:id', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  await revokeApiKeyAs({ db, tenantId, auth, defer }, c.req.param('id'))
  return c.body(null, 204)
})
