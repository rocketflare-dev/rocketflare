/**
 * The CURRENT tenant: `/api/tenant` (read admin+/owner writes, owner-only delete with slug
 * confirmation — 404 `tenancy_mode_single` in single mode) and `/api/tenant/settings`.
 *
 * Thin: each handler validates, calls ONE service in `services/tenant-admin.ts` with the caller's
 * `auth`, and answers. The permission, the admin and owner checks, the managed-slug refusal, the
 * slug confirmation, the lock, the activity rows and the nudges are the service's.
 */

import { updateTenantSettingsRequestSchema } from '@rocketflare/shared/tenant-settings'
import { deleteTenantRequestSchema, updateTenantRequestSchema } from '@rocketflare/shared/tenants'
import { platformOf } from '../middleware/platform'
import {
  deleteCurrentTenant,
  getCurrentTenant,
  getCurrentTenantSettings,
  updateCurrentTenant,
  updateCurrentTenantSettings,
} from '../services/tenant-admin'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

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
  const { db, tenantId, cfg, auth, realtime } = withAuthAndDb(c)
  const deps = {
    db,
    cfg,
    tenantId,
    auth,
    realtime,
    jobs: platformOf(c).jobs,
    locks: platformOf(c).locks,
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
