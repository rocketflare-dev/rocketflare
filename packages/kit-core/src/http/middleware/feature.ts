/**
 * Mount-level gate for a feature that ships dark. Applied in `api/index.ts` beside
 * `authMiddleware` on every prefix the feature owns, so the gate is declared ONCE per surface
 * rather than remembered in each handler — the same reason auth is per-mount.
 *
 * It answers 404 `feature_disabled`, not 403: a reader probing a route on a deployment that ships
 * the feature dark should learn nothing except that there is no such route. A 403 would confirm the
 * feature exists, which is exactly what an unreleased surface must not do. That matches
 * `requireMultiTenant`'s 404 `tenancy_mode_single` for the same class of "configured away" surface.
 *
 * A session with NO organisation has no features at all (`resolveFeatures`), and every gated
 * surface is tenant-scoped, so it gets what the rest of the tenant API answers: 403 `no_tenant`
 * (or `pending_approval`). Only where this deployment ships the feature: an environment-gated
 * feature missing from `FEATURES_ENABLED` stays a 404 for it too.
 *
 * It reads `AuthContext.features` — the same array `cubesFor` and `listTemplates` read — so there is
 * exactly one answer to "is this feature on for this request", and never the CASL ability, whose
 * `manage all` would hand the dark surface to every global admin. See `features/internal/flags.ts`.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import { createMiddleware } from 'hono/factory'
import { availableInEnvironment } from '../../features/internal/features'
import { hasFeature } from '../../features/internal/flags'
import { deploymentFeatures } from '../../features/internal/resolve'
import { NotFoundError } from '../errors'
import type { AppContext, AppEnv } from '../types'
import { hostOf } from './host'
import { noTenantError } from './internal/permissions'

export function requireFeature(feature: FeatureName) {
  return createMiddleware<AppEnv>(async (c, next) => {
    // The features ARRAY, never the ability: `manage all` satisfies a `Feature:` subject and would
    // hand every global admin the dark surface. See `features/internal/flags.ts`.
    const auth = c.get('auth')
    if (auth && !auth.tenantId && shippedHere(c, feature)) throw noTenantError(auth)
    if (!hasFeature({ features: auth?.features ?? [] }, feature)) {
      throw new NotFoundError(
        `Not found: ${new URL(c.req.url).pathname}`,
        ERROR_CODES.featureDisabled
      )
    }
    await next()
  })
}

/** Does this deployment ship `feature` at all (the environment layer, before any rollout)? */
function shippedHere(c: AppContext, feature: FeatureName): boolean {
  const host = hostOf(c)
  return availableInEnvironment(
    host.contracts,
    deploymentFeatures(c.get('config'), host.units),
    feature
  )
}
