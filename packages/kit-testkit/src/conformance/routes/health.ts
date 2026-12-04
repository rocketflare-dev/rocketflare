/**
 * The health route's conformance suite (`route:health`, `@rocketflare/kit-contracts/routes/health`).
 *
 * - H1 PROMISED: `getHealthRoute` answers anyone, signed in or not, `status` and what else the
 *   deployment says, which parses with `healthResponseSchema` (the contract's own).
 */
import { getHealthRoute, healthResponseSchema } from '@rocketflare/kit-contracts/routes/health'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import { callAs, expectAnswer, type RouteHost } from './host'

export const describeHealthRoutes = conformance(
  'route:health',
  (host: RouteHost) => `route:health over ${host.name}`,
  host => {
    it('H1 health.get: public, and the answer parses', async () => {
      expect(getHealthRoute.auth).toBe('public')
      expect(getHealthRoute.response).toBe(healthResponseSchema)
      const res = await callAs(host, getHealthRoute, undefined)
      expect(await expectAnswer(host, getHealthRoute, res)).toMatchObject({ status: 'ok' })
    })
  },
  { unit: KIT_UNIT_IDS.core }
)
