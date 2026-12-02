/**
 * The sign-in routes' conformance suite (`route:auth`, `@rocketflare/shared/routes/auth`).
 *
 * - U1 PROMISED: `cliSignInRoute` answers a signed-out browser with a redirect (to sign in).
 * - U2 PROMISED: a `redirect_uri` that is not a loopback `/callback` is refused with its declared
 *   400.
 */
import { cliSignInRoute } from '@rocketflare/shared/routes/auth'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, declared, expectAnswer, expectRefusal, type RouteHost } from './host'

const STATE = 'conformance-state-0123456789'

export const describeAuthRoutes = conformance(
  'route:auth',
  (host: RouteHost) => `route:auth over ${host.name}`,
  host => {
    it('U1 auth.cli: a signed-out browser is redirected', async () => {
      const res = await callAs(host, cliSignInRoute, undefined, {
        query: { redirect_uri: 'http://127.0.0.1:8765/callback', state: STATE },
      })
      await expectAnswer(host, cliSignInRoute, res)
    })

    it('U2 auth.cli: a redirect_uri that is not a loopback callback is 400', async () => {
      const res = await callAs(host, cliSignInRoute, undefined, {
        query: { redirect_uri: 'https://example.com/callback', state: STATE },
      })
      await expectRefusal(res, declared(cliSignInRoute, 400))
    })
  }
)
