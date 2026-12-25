// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/admin.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/admin/*` behind `globalAdminMiddleware` — the only cross-tenant surface. In single mode the
 * list, detail, suspend and support enter/leave work; the issuer-org link, organisation delete,
 * approving an access request as a new organisation and the per-organisation flag overrides are
 * 404 `tenancy_mode_single`.
 *
 * Thin: each handler validates, calls ONE service in `services/admin-console.ts` with the caller's
 * `auth` and the raw path ids, and answers. Every service asserts the global-admin flag itself,
 * so remounting this router without the middleware exposes nothing; the tenancy mode, the feature
 * key, the ids' shape, the self-block and single-mode rollout refusals, the slug confirmation, the
 * lock and the nudges are the service's too.
 */

import {
  adminTenantListQuerySchema,
  adminUserListQuerySchema,
  blockUserRequestSchema,
  setGlobalAdminRequestSchema,
  setTenantExternalOrgRequestSchema,
  suspendTenantRequestSchema,
} from '@rocketflare/kit-contracts/admin'
import {
  accessRequestListQuerySchema,
  decideAccessRequestSchemaFor,
} from '@rocketflare/kit-contracts/identity/access-requests'
import {
  adminDeleteTenantRequestSchema,
  type TenantRole,
} from '@rocketflare/kit-contracts/org/tenants'
import {
  clearTenantOverrideAs,
  decideAccessRequestAs,
  deleteTenantAsAdmin,
  enterSupportAs,
  getAdminTenantAs,
  getAdminUserAs,
  leaveSupportAs,
  listAccessRequestsAs,
  listAdminTenantsAs,
  listAdminUsersAs,
  listFeatureFlagsAs,
  listFlagOverridesAs,
  setGlobalAdminAs,
  setTenantExternalOrgAs,
  setTenantOverrideAs,
  setTenantSuspendedAs,
  setUserBlockedAs,
  updateFeatureFlagAs,
} from '@rocketflare/kit-core/admin/admin-console'
import { resolveCookieAuth } from '@rocketflare/kit-core/http/middleware/auth'
import { contractsOf } from '@rocketflare/kit-core/http/middleware/contracts'
import { hostOf } from '@rocketflare/kit-core/http/middleware/host'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { requestRoleContracts, unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuth } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate, validateFor } from '@rocketflare/kit-core/http/validate'
import { adminIntegrationCountsAs } from '@rocketflare/kit-integrations/admin'
import type { IntegrationUnit } from '@rocketflare/kit-integrations/registry'
import type { z } from 'zod'
import {
  setTenantOverrideRequestSchema,
  updateFeatureFlagRequestSchema,
} from '../../../../shared/features'

export const adminRouter = createRouter()

// ---- Access requests ------------------------------------------------------------------------

adminRouter.get('/access-requests', validate('query', accessRequestListQuerySchema), async c => {
  const { db, auth } = withAuth(c)
  const query = c.req.valid('query')
  const { items, total } = await listAccessRequestsAs({ db, auth }, query)
  return c.json(paginated(items, total, query))
})

adminRouter.post(
  '/access-requests/:id/decide',
  validateFor('json', c =>
    decideAccessRequestSchemaFor(
      requestRoleContracts(c).assignableRoleSchema as z.ZodType<TenantRole>
    )
  ),
  async c => {
    const { db, cfg, logger, auth, realtime } = withAuth(c)
    const deps = {
      db,
      cfg,
      logger,
      auth,
      realtime,
      jobs: platformOf(c).jobs,
      ...hostOf(c),
    }
    return c.json(await decideAccessRequestAs(deps, c.req.param('id'), c.req.valid('json')))
  }
)

// ---- Tenants --------------------------------------------------------------------------------

adminRouter.get('/tenants', validate('query', adminTenantListQuerySchema), async c => {
  const { db, cfg, auth } = withAuth(c)
  const query = c.req.valid('query')
  const { items, total } = await listAdminTenantsAs({ db, cfg, auth }, query)
  return c.json(paginated(items, total, query))
})

adminRouter.get('/tenants/:id', async c => {
  const { db, cfg, auth } = withAuth(c)
  return c.json(await getAdminTenantAs({ db, cfg, auth }, c.req.param('id')))
})

adminRouter.put(
  '/tenants/:id/external-org',
  validate('json', setTenantExternalOrgRequestSchema),
  async c => {
    const { db, cfg, auth } = withAuth(c)
    const { externalOrgId } = c.req.valid('json')
    return c.json(await setTenantExternalOrgAs({ db, cfg, auth }, c.req.param('id'), externalOrgId))
  }
)

adminRouter.delete('/tenants/:id', validate('json', adminDeleteTenantRequestSchema), async c => {
  const { db, cfg, logger, auth, realtime } = withAuth(c)
  const { jobs, locks } = platformOf(c)
  const deps = { db, cfg, logger, auth, realtime, jobs, locks, units: unitsOf(c), env: c.env }
  const { confirm, force } = c.req.valid('json')
  await deleteTenantAsAdmin(deps, c.req.param('id'), confirm, force)
  return c.body(null, 204)
})

adminRouter.post('/tenants/:id/suspend', validate('json', suspendTenantRequestSchema), async c => {
  const { db, cfg, auth, logger, realtime } = withAuth(c)
  const deps = {
    db,
    cfg,
    auth,
    logger,
    realtime,
    env: c.env,
    platform: platformOf(c),
    units: unitsOf(c),
  }
  return c.json(await setTenantSuspendedAs(deps, c.req.param('id'), c.req.valid('json').suspended))
})

adminRouter.post('/tenants/:id/support/enter', async c => {
  const { db, cfg, auth } = withAuth(c)
  return c.json(
    await enterSupportAs({ db, cfg, auth }, c.req.param('id'), () => resolveCookieAuth(c))
  )
})

adminRouter.post('/tenants/:id/support/leave', async c => {
  const { db, cfg, auth, logger, realtime } = withAuth(c)
  const after = { platform: platformOf(c), config: cfg, logger }
  return c.json(
    await leaveSupportAs(
      { db, cfg, auth, realtime, units: unitsOf(c), after },
      c.req.param('id'),
      () => resolveCookieAuth(c)
    )
  )
})

// ---- Users ----------------------------------------------------------------------------------

adminRouter.get('/users', validate('query', adminUserListQuerySchema), async c => {
  const { db, auth } = withAuth(c)
  const query = c.req.valid('query')
  const { items, total } = await listAdminUsersAs({ db, auth }, query)
  return c.json(paginated(items, total, query))
})

adminRouter.get('/users/:id', async c => {
  const { db, auth } = withAuth(c)
  return c.json(await getAdminUserAs({ db, auth }, c.req.param('id')))
})

adminRouter.post(
  '/users/:id/global-admin',
  validate('json', setGlobalAdminRequestSchema),
  async c => {
    const { db, cfg, auth, logger, realtime } = withAuth(c)
    const { isGlobalAdmin } = c.req.valid('json')
    const after = { platform: platformOf(c), config: cfg, logger }
    const deps = { db, auth, realtime, units: unitsOf(c), after }
    return c.json(await setGlobalAdminAs(deps, c.req.param('id'), isGlobalAdmin))
  }
)

adminRouter.post('/users/:id/block', validate('json', blockUserRequestSchema), async c => {
  const { db, cfg, auth, logger, realtime } = withAuth(c)
  const { blocked } = c.req.valid('json')
  const after = { platform: platformOf(c), config: cfg, logger }
  const deps = { db, auth, realtime, units: unitsOf(c), after }
  return c.json(await setUserBlockedAs(deps, c.req.param('id'), blocked))
})

// ---- Integrations -----------------------------------------------------------------------

// Counts of connections by state for each integration, across organisations: counts and ids only.
adminRouter.get('/integrations', async c => {
  const { db, auth } = withAuth(c)
  return c.json(
    await adminIntegrationCountsAs({ db, auth, units: unitsOf(c) as readonly IntegrationUnit[] })
  )
})

// ---- Feature flags ----------------------------------------------------------------------

adminRouter.get('/feature-flags', async c => {
  const { db, cfg, auth } = withAuth(c)
  const { items } = await listFeatureFlagsAs({
    db,
    cfg,
    auth,
    ...hostOf(c),
  })
  return c.json({ items })
})

adminRouter.patch(
  '/feature-flags/:key',
  validate('json', updateFeatureFlagRequestSchema),
  async c => {
    const { db, cfg, auth } = withAuth(c)
    return c.json(
      await updateFeatureFlagAs(
        { db, cfg, auth, ...hostOf(c) },
        c.req.param('key'),
        c.req.valid('json')
      )
    )
  }
)

adminRouter.get('/feature-flags/:key/overrides', async c => {
  const { db, cfg, auth } = withAuth(c)
  const { items } = await listFlagOverridesAs(
    { db, cfg, auth, contracts: contractsOf(c) },
    c.req.param('key')
  )
  return c.json({ items })
})

adminRouter.put(
  '/feature-flags/:key/overrides/:tenantId',
  validate('json', setTenantOverrideRequestSchema),
  async c => {
    const { db, cfg, auth, realtime } = withAuth(c)
    const { enabled } = c.req.valid('json')
    const deps = { db, cfg, auth, realtime, contracts: contractsOf(c) }
    await setTenantOverrideAs(deps, c.req.param('key'), c.req.param('tenantId'), enabled)
    return c.body(null, 204)
  }
)

adminRouter.delete('/feature-flags/:key/overrides/:tenantId', async c => {
  const { db, cfg, auth, realtime } = withAuth(c)
  const deps = { db, cfg, auth, realtime, contracts: contractsOf(c) }
  await clearTenantOverrideAs(deps, c.req.param('key'), c.req.param('tenantId'))
  return c.body(null, 204)
})
