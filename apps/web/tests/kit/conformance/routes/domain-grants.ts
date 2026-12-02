/**
 * The domain grants routes' conformance suite (`route:domain-grants`,
 * `@rocketflare/shared/routes/domain-grants`).
 *
 * - R1 PROMISED: `listDomainGrantsRoute` answers an admin the grants, which parse.
 * - R2 PROMISED: a plain member is refused with its declared 403.
 * - R3 PROMISED: it refuses a request with no credentials.
 */
import { listDomainGrantsRoute } from '@rocketflare/shared/routes/domain-grants'
import { it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  once,
  type RouteHost,
} from './host'

export const describeDomainGrantsRoutes = conformance(
  'route:domain-grants',
  (host: RouteHost) => `route:domain-grants over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    it('R1 domain-grants.list: the grants parse', async () => {
      const res = await callAs(host, listDomainGrantsRoute, (await org()).owner)
      await expectAnswer(host, listDomainGrantsRoute, res)
    })

    it('R2 domain-grants.list: a member is refused, 403', async () => {
      const res = await callAs(host, listDomainGrantsRoute, (await org()).member)
      await expectRefusal(res, declared(listDomainGrantsRoute, 403))
    })

    itRequiresSignIn(host, listDomainGrantsRoute)
  }
)
