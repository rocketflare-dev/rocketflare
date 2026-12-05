/**
 * The access request route's conformance suite (`route:access`, `@rocketflare/kit-contracts/routes/access`).
 *
 * - Q1 PROMISED: `createAccessRequestRoute` answers a signed-in person with no organisation 201
 *   with the request, which parses.
 * - Q2 PROMISED: it refuses a request with no credentials.
 */
import { createAccessRequestRoute } from '@rocketflare/kit-contracts/routes/access'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, itRequiresSignIn, type RouteHost, required } from './host'

export const describeAccessRoutes = conformance(
  'route:access',
  (host: RouteHost) => `route:access over ${host.name}`,
  host => {
    it('Q1 access.create: 201 with the pending request', async () => {
      const person = await required(host.person, 'person')()
      const res = await callAs(host, createAccessRequestRoute, person.session, {
        body: { email: person.email, message: 'Please let me in' },
      })
      expect(await expectAnswer(host, createAccessRequestRoute, res)).toMatchObject({
        email: person.email,
      })
    })

    itRequiresSignIn(host, createAccessRequestRoute, () => ({
      body: { email: 'nobody@example.test' },
    }))
  },
  { unit: KIT_UNIT_IDS.core }
)
