/**
 * The traces routes' conformance suite (`route:traces`, `@rocketflare/kit-contracts/routes/traces`).
 *
 * - T1 PROMISED: `listTracesRoute` answers an admin a page of traces, which parses; a member gets
 *   its 403.
 * - T2 PROMISED: `getTraceRoute` answers one trace, which parses; an id the organisation has no
 *   trace with is its declared 404; a member gets its 403.
 * - T3 PROMISED: both refuse a request with no credentials.
 */
import { getTraceRoute, listTracesRoute } from '@rocketflare/kit-contracts/routes/traces'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

export const describeTracesRoutes = conformance(
  'route:traces',
  (host: RouteHost) => `route:traces over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const trace = once(async () => host.seed.trace(await org()))

    it('T1 traces.list: a page of traces parses; a member is refused, 403', async () => {
      const { owner, member } = await org()
      await trace()
      const res = await callAs(host, listTracesRoute, owner, { query: { page: 1, pageSize: 5 } })
      const page = (await expectAnswer(host, listTracesRoute, res)) as { items: unknown[] }
      expect(page.items.length).toBeGreaterThan(0)
      await expectRefusal(
        await callAs(host, listTracesRoute, member),
        declared(listTracesRoute, 403)
      )
    })

    it('T2 traces.get: a trace parses; an unknown one is 404; a member is refused, 403', async () => {
      const { owner, member } = await org()
      const id = await trace()
      await expectAnswer(
        host,
        getTraceRoute,
        await callAs(host, getTraceRoute, owner, { params: { id } })
      )
      await expectRefusal(
        await callAs(host, getTraceRoute, owner, { params: { id: NO_SUCH_ID } }),
        declared(getTraceRoute, 404)
      )
      await expectRefusal(
        await callAs(host, getTraceRoute, member, { params: { id } }),
        declared(getTraceRoute, 403)
      )
    })

    itRequiresSignIn(host, listTracesRoute)
    itRequiresSignIn(host, getTraceRoute, () => ({ params: { id: NO_SUCH_ID } }))
  },
  { unit: KIT_UNIT_IDS.agents }
)
