/**
 * The signed-in person's routes' conformance suite (`route:me`, `@rocketflare/kit-contracts/routes/me`).
 *
 * - Y1 PROMISED: `getMeRoute` answers the person, which parses.
 * - Y2 PROMISED: `updateMeRoute` answers the person renamed.
 * - Y3 PROMISED: `getPreferencesRoute` and `updatePreferencesRoute` answer the preferences, which
 *   parse.
 * - Y4 PROMISED: each refuses a request with no credentials.
 */
import {
  getMeRoute,
  getPreferencesRoute,
  updateMeRoute,
  updatePreferencesRoute,
} from '@rocketflare/kit-contracts/routes/me'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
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

    it('Y2 me.update: the person renamed', async () => {
      const res = await callAs(host, updateMeRoute, (await org()).member, {
        body: { name: 'Conformance Member' },
      })
      expect(await expectAnswer(host, updateMeRoute, res)).toMatchObject({
        name: 'Conformance Member',
      })
    })

    it('Y3 me.preferences: read and changed, each parses', async () => {
      const { member } = await org()
      await expectAnswer(host, getPreferencesRoute, await callAs(host, getPreferencesRoute, member))
      await expectAnswer(
        host,
        updatePreferencesRoute,
        await callAs(host, updatePreferencesRoute, member, { body: { preferences: {} } })
      )
    })

    itRequiresSignIn(host, getMeRoute)
    itRequiresSignIn(host, updateMeRoute, () => ({ body: { name: 'Nope' } }))
    itRequiresSignIn(host, getPreferencesRoute)
    itRequiresSignIn(host, updatePreferencesRoute, () => ({ body: { preferences: {} } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
