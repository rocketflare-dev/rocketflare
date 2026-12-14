// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/features.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/features` — what this tenant actually has.
 *
 *   GET /    any member
 *
 * The read-only companion to `/api/admin/feature-flags`. It exists for two callers: the CLI, which
 * authenticates with a tenant API key and so cannot reach `/api/admin/*` at all
 * (`globalAdminMiddleware` resolves the cookie only), and anyone debugging "is this on for us?"
 * without a browser.
 *
 * It answers from `auth.features`, already resolved by the auth middleware, so it costs no query
 * and cannot disagree with the gate on any other route.
 */

import { withAuth } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { FEATURE_FLAGS, FEATURE_KEYS } from '../../../../shared/features'

export const featuresRouter = createRouter()

featuresRouter.get('/', c => {
  const { auth } = withAuth(c)
  const features = auth.features
  return c.json({
    features,
    items: FEATURE_KEYS.map(key => ({
      key,
      label: FEATURE_FLAGS[key].label,
      enabled: features.includes(key),
    })),
  })
})
