// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/tenants.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/tenants`: `GET` = the caller's tenant summaries (the org switcher), `POST` =
 * create an organisation with the caller as owner and select it — 404 `tenancy_mode_single` in
 * single mode. Tenant-free: a user with no membership must be able to create their first org,
 * unless their access request is pending or rejected. Under IdP-managed tenancy the issuer decides
 * which organisations exist, so self-service creation answers 409 `idp_managed`. A person's owned
 * organisations stop at `MAX_OWNED_TENANTS_PER_USER`; `TENANT_CREATION=admin_only` → 403
 * `tenant_creation_admin_only` for all but a global admin. An API key lists only its own
 * organisation and cannot create one (403 `insufficient_scope`): a key acts within the
 * organisation it belongs to.
 *
 * Thin: every rule above is `services/tenant-admin.ts` (`listMyTenants`, `createTenantAs`).
 */

import { createTenantRequestSchema } from '@rocketflare/kit-contracts/org/tenants'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { withAccountAuth, withAuth } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { createTenantAs, listMyTenants } from '@rocketflare/kit-core/org/tenant-admin'

export const tenantsRouter = createRouter()

tenantsRouter.get('/', async c => {
  const { db, auth } = withAuth(c)
  const { items } = await listMyTenants({ db, auth })
  return c.json(items)
})

tenantsRouter.post('/', validate('json', createTenantRequestSchema), async c => {
  const { db, cfg, auth } = withAccountAuth(c)
  const deps = {
    db,
    cfg,
    auth,
    locks: platformOf(c).locks,
    ...hostOf(c),
  }
  return c.json(await createTenantAs(deps, c.req.valid('json')), 201)
})
