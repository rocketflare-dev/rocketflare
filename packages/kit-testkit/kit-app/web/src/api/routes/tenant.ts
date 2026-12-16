// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/tenant.ts`. Do not edit: it is written from the kit's own file.
/**
 * The CURRENT tenant: `/api/tenant` (read admin+/owner writes, owner-only delete with slug
 * confirmation — 404 `tenancy_mode_single` in single mode) and `/api/tenant/settings`.
 *
 * Thin: each handler validates, calls ONE service in `services/tenant-admin.ts` with the caller's
 * `auth`, and answers. The permission, the admin and owner checks, the managed-slug refusal, the
 * slug confirmation, the lock, the activity rows and the nudges are the service's.
 */

import { updateTenantSettingsRequestSchema } from '@rocketflare/kit-contracts/org/tenant-settings'
import {
  deleteTenantRequestSchema,
  updateTenantRequestSchema,
} from '@rocketflare/kit-contracts/org/tenants'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import {
  deleteCurrentTenant,
  getCurrentTenant,
  getCurrentTenantSettings,
  updateCurrentTenant,
  updateCurrentTenantSettings,
} from '@rocketflare/kit-core/org/tenant-admin'

export const tenantRouter = createRouter()

tenantRouter.get('/', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getCurrentTenant({ db, tenantId, auth }))
})

tenantRouter.patch('/', validate('json', updateTenantRequestSchema), async c => {
  const { db, cfg, tenantId, auth, defer, realtime } = withAuthAndDb(c)
  const deps = { db, cfg, tenantId, auth, defer, realtime }
  return c.json(await updateCurrentTenant(deps, c.req.valid('json')))
})

tenantRouter.delete('/', validate('json', deleteTenantRequestSchema), async c => {
  const { db, tenantId, cfg, auth, logger, realtime } = withAuthAndDb(c)
  const deps = {
    db,
    cfg,
    tenantId,
    auth,
    realtime,
    logger,
    jobs: platformOf(c).jobs,
    locks: platformOf(c).locks,
    units: unitsOf(c),
    env: c.env,
  }
  await deleteCurrentTenant(deps, c.req.valid('json').confirm)
  return c.body(null, 204)
})

tenantRouter.get('/settings', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getCurrentTenantSettings({ db, tenantId, auth }))
})

tenantRouter.patch('/settings', validate('json', updateTenantSettingsRequestSchema), async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(
    await updateCurrentTenantSettings({ db, tenantId, auth, defer }, c.req.valid('json'))
  )
})
