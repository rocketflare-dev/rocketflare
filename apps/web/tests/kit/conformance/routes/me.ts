/**
 * The signed-in person's conformance suite (`route:me`, `@rocketflare/shared/routes/me`).
 *
 * - Y1 PROMISED: `getMeRoute` answers the person the credentials belong to, which parses.
 * - Y2 PROMISED: it refuses a request with no credentials.
 */
import { getMeRoute } from '@rocketflare/shared/routes/me'
import { it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeMeRoutes = conformance(
  'route:me',
  (host: RouteHost) => `route:me over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('Y1 me.get: the person parses', async () => {
      await expectAnswer(host, getMeRoute, await callAs(host, getMeRoute, (await org()).member))
    })

    itRequiresSignIn(host, getMeRoute)
  }
)
