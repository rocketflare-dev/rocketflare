/**
 * The organisation's conformance suite (`route:tenant`, `@rocketflare/shared/routes/tenant`).
 *
 * - O1 PROMISED: `getTenantRoute` answers any member the organisation the credentials act in,
 *   which parses.
 * - O2 PROMISED: it refuses a request with no credentials.
 */
import { getTenantRoute } from '@rocketflare/shared/routes/tenant'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, once, type RouteHost } from './host'

export const describeTenantRoutes = conformance(
  'route:tenant',
  (host: RouteHost) => `route:tenant over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('O1 tenant.get: the organisation parses', async () => {
      const o = await org()
      const res = await callAs(host, getTenantRoute, o.member)
      expect(await expectAnswer(host, getTenantRoute, res)).toMatchObject({ id: o.id })
    })

    itRequiresSignIn(host, getTenantRoute)
  }
)
