// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/keys.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/keys`: tenant API keys. Admin+ throughout; the plaintext appears exactly once, in the
 * `POST` response. Revoke is soft (`revokedAt`), never a delete.
 *
 * Thin: each handler validates, calls ONE service in `services/api-keys.ts` with the caller's
 * `auth` and the raw path id, and answers. `manage ApiKey`, the tenant and the redaction (the
 * prefix only, after creation) are the service's.
 */
import { createApiKeyRequestSchema } from '@rocketflare/kit-contracts/identity/api-keys'
import { paginationQuerySchema } from '@rocketflare/kit-contracts/pagination'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  createApiKeyAs,
  listApiKeys,
  revokeApiKeyAs,
} from '@rocketflare/kit-core/identity/api-keys/api-key-admin'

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
