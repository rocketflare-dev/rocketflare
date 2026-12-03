/**
 * `/api/admin/*` behind `globalAdminMiddleware` — the only cross-tenant surface.
 * Thin: every operation lives in services/admin.ts. `GET /tenants` (the list) is 404
 * `tenancy_mode_single` in single mode; detail, suspend and support enter/leave still work.
 */
import {
  accessRequestListQuerySchema,
  decideAccessRequestSchema,
} from '@rocketflare/shared/access-requests'
import {
  adminTenantListQuerySchema,
  adminUserListQuerySchema,
  blockUserRequestSchema,
  setGlobalAdminRequestSchema,
  setTenantExternalOrgRequestSchema,
  suspendTenantRequestSchema,
} from '@rocketflare/shared/admin'
import {
  isFeatureName,
  setTenantOverrideRequestSchema,
  updateFeatureFlagRequestSchema,
} from '@rocketflare/shared/features'
import type { FeatureName } from '@rocketflare/shared/permissions'
import { adminDeleteTenantRequestSchema } from '@rocketflare/shared/tenants'
import { resolveCookieAuth } from '../middleware/auth'
import { operationLock } from '../middleware/rate-limit'
import {
  decideAccessRequest,
  enterSupport,
  getAdminTenant,
  getAdminUser,
  leaveSupport,
  listAccessRequests,
  listAdminTenants,
  listAdminUsers,
  setGlobalAdmin,
  setTenantExternalOrg,
  setTenantSuspended,
  setUserBlocked,
} from '../services/admin'
import { buildSessionResponse } from '../services/auth'
import {
  clearTenantOverride,
  listFeatureFlags,
  listFlagOverrides,
  setTenantOverride,
  updateFeatureFlag,
} from '../services/features'
import { nudge, realtimeEvent } from '../services/realtime'
import { deleteTenant, getTenant } from '../services/tenants'
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../utils/core/errors'
import { paginated } from '../utils/routes/pagination'
import { requireMultiTenant, uuidParam, withAuth } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const adminRouter = createRouter()

// ---- Access requests ------------------------------------------------------------------------

adminRouter.get('/access-requests', validate('query', accessRequestListQuerySchema), async c => {
  const { db } = withAuth(c)
  const query = c.req.valid('query')
  const { items, total } = await listAccessRequests(db, query)
  return c.json(paginated(items, total, query))
})

adminRouter.post(
  '/access-requests/:id/decide',
  validate('json', decideAccessRequestSchema),
  async c => {
    const { db, cfg, logger, user } = withAuth(c)
    const decision = c.req.valid('json')
    if (decision.decision === 'approve' && decision.approve.mode === 'new_org')
      requireMultiTenant(cfg)
    const result = await decideAccessRequest(db, cfg, logger, c.env.JOBS_QUEUE, {
      id: uuidParam(c, 'id'),
      decision,
      admin: user,
    })
    return c.json(result)
  }
)

// ---- Tenants --------------------------------------------------------------------------------

adminRouter.get('/tenants', validate('query', adminTenantListQuerySchema), async c => {
  const { db, cfg } = withAuth(c)
  requireMultiTenant(cfg)
  const query = c.req.valid('query')
  const { items, total } = await listAdminTenants(db, query)
  return c.json(paginated(items, total, query))
})

adminRouter.get('/tenants/:id', async c => {
  const { db, cfg, user } = withAuth(c)
  return c.json(await getAdminTenant(db, cfg, uuidParam(c, 'id'), user.id))
})

adminRouter.put(
  '/tenants/:id/external-org',
  validate('json', setTenantExternalOrgRequestSchema),
  async c => {
    const { db, cfg, user } = withAuth(c)
    // The issuer-org link only means something under IdP-managed tenancy, which needs multi mode.
    requireMultiTenant(cfg)
    const { externalOrgId } = c.req.valid('json')
    const row = await setTenantExternalOrg(db, uuidParam(c, 'id'), externalOrgId, user)
    return c.json({ id: row.id, externalOrgId: row.externalOrgId })
  }
)

/**
 * Delete an organisation, as its owner could (`DELETE /api/tenant`: the cascade, then
 * `tenant.purge`), typing its slug to confirm. For a tenant no owner can reach — one IdP-managed
 * tenancy created, which never has an owner — this is the only way to remove it. Its activity log
 * goes with it, so the deletion is logged here.
 */
adminRouter.delete('/tenants/:id', validate('json', adminDeleteTenantRequestSchema), async c => {
  const { db, cfg, logger, user, realtime } = withAuth(c)
  requireMultiTenant(cfg)
  const tenantId = uuidParam(c, 'id')
  const tenant = await getTenant(db, tenantId)
  const { confirm, force } = c.req.valid('json')
  if (confirm !== tenant.slug) {
    throw new BadRequestError(
      'Type the organisation slug to confirm deletion',
      'confirmation_mismatch'
    )
  }
  if (force) {
    logger.warn(
      { tenantId, tenantSlug: tenant.slug, adminUserId: user.id },
      'organisation deletion forced by a global admin'
    )
  }
  const { skippedUnits } = await operationLock(
    c.env.RATE_LIMIT_KV,
    `tenant:delete:${tenantId}`,
    () =>
      deleteTenant(db, tenantId, { jobs: c.env.JOBS_QUEUE, env: c.env, logger, realtime, force })
  )
  logger.info(
    {
      tenantId,
      tenantSlug: tenant.slug,
      adminUserId: user.id,
      forced: force === true,
      skippedUnits,
    },
    'organisation deleted by a global admin'
  )
  return c.body(null, 204)
})

adminRouter.post('/tenants/:id/suspend', validate('json', suspendTenantRequestSchema), async c => {
  const { db, user, logger, realtime } = withAuth(c)
  const row = await setTenantSuspended(db, {
    tenantId: uuidParam(c, 'id'),
    suspended: c.req.valid('json').suspended,
    admin: user,
    env: c.env,
    logger,
    realtime,
  })
  return c.json({ id: row.id, status: row.status })
})

adminRouter.post('/tenants/:id/support/enter', async c => {
  const { db, cfg, user, auth } = withAuth(c)
  await enterSupport(db, uuidParam(c, 'id'), user, auth.session.id)
  const refreshed = await resolveCookieAuth(c)
  if (!refreshed) throw new UnauthorizedError()
  return c.json(await buildSessionResponse(db, cfg, refreshed))
})

adminRouter.post('/tenants/:id/support/leave', async c => {
  const { db, cfg, user, auth, realtime } = withAuth(c)
  await leaveSupport(db, uuidParam(c, 'id'), user, auth.session.id, realtime)
  const refreshed = await resolveCookieAuth(c)
  if (!refreshed) throw new UnauthorizedError()
  return c.json(await buildSessionResponse(db, cfg, refreshed))
})

// ---- Users ----------------------------------------------------------------------------------

adminRouter.get('/users', validate('query', adminUserListQuerySchema), async c => {
  const { db } = withAuth(c)
  const query = c.req.valid('query')
  const { items, total } = await listAdminUsers(db, query)
  return c.json(paginated(items, total, query))
})

adminRouter.get('/users/:id', async c => {
  const { db } = withAuth(c)
  return c.json(await getAdminUser(db, uuidParam(c, 'id')))
})

adminRouter.post(
  '/users/:id/global-admin',
  validate('json', setGlobalAdminRequestSchema),
  async c => {
    const { db, user, realtime } = withAuth(c)
    const updated = await setGlobalAdmin(db, {
      userId: uuidParam(c, 'id'),
      isGlobalAdmin: c.req.valid('json').isGlobalAdmin,
      actor: user,
      realtime,
    })
    return c.json({ id: updated.id, isGlobalAdmin: updated.isGlobalAdmin })
  }
)

adminRouter.post('/users/:id/block', validate('json', blockUserRequestSchema), async c => {
  const { db, user, realtime } = withAuth(c)
  const id = uuidParam(c, 'id')
  if (id === user.id) throw new ForbiddenError('You cannot block yourself')
  const updated = await setUserBlocked(db, {
    userId: id,
    blocked: c.req.valid('json').blocked,
    realtime,
  })
  return c.json({ id: updated.id, blockedAt: updated.blockedAt })
})

// ---- Feature flags ----------------------------------------------------------------------

/**
 * Keys come from the shared registry, never from the request: a flag that no code reads does
 * nothing, so there is no "create" here and an unknown key is simply not found.
 */
function featureParam(c: Parameters<typeof withAuth>[0]): FeatureName {
  const key = c.req.param('key')
  if (!key || !isFeatureName(key)) throw new NotFoundError(`Not found: ${key ?? 'feature'}`)
  return key
}

adminRouter.get('/feature-flags', async c => {
  const { db, cfg } = withAuth(c)
  return c.json({ items: await listFeatureFlags(db, cfg) })
})

adminRouter.patch(
  '/feature-flags/:key',
  validate('json', updateFeatureFlagRequestSchema),
  async c => {
    const { db, cfg, user } = withAuth(c)
    const key = featureParam(c)
    const patch = c.req.valid('json')
    // A percentage over ONE organisation is all-or-nothing decided by an opaque hash, which reads
    // as a bug rather than a rollout. Fail loud instead of degrading quietly.
    if (cfg.TENANCY_MODE === 'single') {
      const unit = patch.rolloutUnit
      if (patch.state === 'rollout' && unit !== 'user') {
        throw new ValidationError(
          { rolloutUnit: 'Must be "user" in single-tenant mode.' },
          'There is only one organisation, so a rollout counted in organisations is all-or-nothing. Count people instead.'
        )
      }
    }
    return c.json(await updateFeatureFlag(db, cfg, key, patch, user.id))
  }
)

adminRouter.get('/feature-flags/:key/overrides', async c => {
  const { db, cfg } = withAuth(c)
  // One organisation means the platform state already IS that organisation's answer.
  requireMultiTenant(cfg)
  return c.json({ items: await listFlagOverrides(db, featureParam(c)) })
})

adminRouter.put(
  '/feature-flags/:key/overrides/:tenantId',
  validate('json', setTenantOverrideRequestSchema),
  async c => {
    const { db, cfg, user, realtime } = withAuth(c)
    requireMultiTenant(cfg)
    const key = featureParam(c)
    const tenantId = uuidParam(c, 'tenantId')
    await setTenantOverride(db, key, tenantId, c.req.valid('json').enabled, user.id)
    // What EXISTS for this organisation just moved, and features ride the session — so the nudge
    // has to invalidate auth, not just a list. Only the affected tenant is touched: a platform
    // change would mean one RPC per tenant, which is why it is left to the next session fetch.
    nudge(realtime, realtimeEvent('features.changed', tenantId))
    return c.body(null, 204)
  }
)

adminRouter.delete('/feature-flags/:key/overrides/:tenantId', async c => {
  const { db, cfg, realtime } = withAuth(c)
  requireMultiTenant(cfg)
  const key = featureParam(c)
  const tenantId = uuidParam(c, 'tenantId')
  await clearTenantOverride(db, key, tenantId)
  nudge(realtime, realtimeEvent('features.changed', tenantId))
  return c.body(null, 204)
})
