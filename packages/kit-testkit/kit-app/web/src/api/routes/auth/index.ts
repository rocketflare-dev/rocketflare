// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/auth/index.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/auth` mount: static routes first, the generic `/:provider` router LAST so
 * `/auth/session` is never mistaken for a provider. Rate limits (`authRateLimit`, 10/min/IP) sit
 * here on the login-shaped routes — never inside a handler.
 */
import { authRateLimit, rateLimit } from '@rocketflare/kit-core/http/middleware/rate-limit'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { cliAuthRouter } from './cli'
import { devLoginRouter } from './dev-login'
import { magicLinkRouter } from './magic-link'
import { nativeAuthRouter } from './native'
import { oauthRouter } from './oauth'
import { providerManagementRouter } from './providers'
import { sessionRouter } from './session'

export const authRouter = createRouter()

authRouter.use('/magic-link/request', authRateLimit)
authRouter.use('/dev-login', authRateLimit)
// A bucket of its own, and a wide one: a phone network puts many people behind one address.
const nativeRateLimit = rateLimit({ name: 'auth-native', max: 60, windowSeconds: 60 })
authRouter.use('/native/confirm', nativeRateLimit)
authRouter.use('/native/redeem', nativeRateLimit)

authRouter.route('/', sessionRouter)
authRouter.route('/magic-link', magicLinkRouter)
authRouter.route('/', devLoginRouter)
authRouter.route('/', providerManagementRouter)
authRouter.route('/', cliAuthRouter)
authRouter.route('/', nativeAuthRouter)

// OAuth start is rate-limited; the callback is not (the provider drives it).
authRouter.use('/:provider', async (c, next) => {
  if (c.req.method === 'GET') return authRateLimit(c, next)
  return next()
})
authRouter.route('/', oauthRouter)
