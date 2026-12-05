/**
 * The domain grants routes' conformance suite (`route:domain-grants`,
 * `@rocketflare/kit-contracts/routes/domain-grants`).
 *
 * - R1 PROMISED: `listDomainGrantsRoute` answers an admin the units, grants and settings, which
 *   parse; a member gets its 403.
 * - R2 PROMISED: `setDomainGrantRoute` answers the grant; a member gets its 403; a unit or group the
 *   organisation does not have is its 404.
 * - R3 PROMISED: `removeDomainGrantRoute` answers 204; a member gets its 403.
 * - R4 PROMISED: `updateDomainSettingsRoute` answers the unit's settings; a member gets its 403; a
 *   unit the app does not have is its 404.
 * - R5 PROMISED: each refuses a request with no credentials.
 */
import {
  listDomainGrantsRoute,
  removeDomainGrantRoute,
  setDomainGrantRoute,
  updateDomainSettingsRoute,
} from '@rocketflare/kit-contracts/routes/domain-grants'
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

const NO_SUCH_UNIT = 'no-such-unit'

export const describeDomainGrantsRoutes = conformance(
  'route:domain-grants',
  (host: RouteHost) => `route:domain-grants over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    /** A unit of the app, read from the list: the suite names none of its own. */
    const unit = once(async () => {
      const res = await callAs(host, listDomainGrantsRoute, (await org()).owner)
      const list = (await expectAnswer(host, listDomainGrantsRoute, res)) as {
        units: { id: string }[]
      }
      const first = list.units[0]
      if (!first) throw new Error('the app has no unit a grant may name')
      return first.id
    })

    it('R1 domain-grants.list: the grants parse; a member is refused, 403', async () => {
      expect(await unit()).toBeTruthy()
      const res = await callAs(host, listDomainGrantsRoute, (await org()).member)
      await expectRefusal(res, declared(listDomainGrantsRoute, 403))
    })

    it('R2 domain-grants.set: the grant; 403 for a member; 404 for an unknown unit', async () => {
      const o = await org()
      const params = { domain: await unit(), groupId: await host.seed.group(o) }
      const res = await callAs(host, setDomainGrantRoute, o.owner, {
        params,
        body: { role: 'member' },
      })
      expect(await expectAnswer(host, setDomainGrantRoute, res)).toMatchObject({
        groupId: params.groupId,
      })
      await expectRefusal(
        await callAs(host, setDomainGrantRoute, o.member, { params, body: { role: 'member' } }),
        declared(setDomainGrantRoute, 403)
      )
      await expectRefusal(
        await callAs(host, setDomainGrantRoute, o.owner, {
          params: { ...params, domain: NO_SUCH_UNIT },
          body: { role: 'member' },
        }),
        declared(setDomainGrantRoute, 404)
      )
    })

    it('R3 domain-grants.remove: 204; a member is 403', async () => {
      const o = await org()
      const params = { domain: await unit(), groupId: await host.seed.group(o) }
      await callAs(host, setDomainGrantRoute, o.owner, { params, body: { role: 'member' } })
      await expectRefusal(
        await callAs(host, removeDomainGrantRoute, o.member, { params }),
        declared(removeDomainGrantRoute, 403)
      )
      await expectAnswer(
        host,
        removeDomainGrantRoute,
        await callAs(host, removeDomainGrantRoute, o.owner, { params })
      )
    })

    it('R4 domain-grants.update-settings: the settings; 403 for a member; 404 unknown', async () => {
      const o = await org()
      const domain = await unit()
      const body = { enabled: true }
      const res = await callAs(host, updateDomainSettingsRoute, o.owner, {
        params: { domain },
        body,
      })
      expect(await expectAnswer(host, updateDomainSettingsRoute, res)).toMatchObject({ domain })
      await expectRefusal(
        await callAs(host, updateDomainSettingsRoute, o.member, { params: { domain }, body }),
        declared(updateDomainSettingsRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateDomainSettingsRoute, o.owner, {
          params: { domain: NO_SUCH_UNIT },
          body,
        }),
        declared(updateDomainSettingsRoute, 404)
      )
    })

    const grant = () => ({ params: { domain: NO_SUCH_UNIT, groupId: NO_SUCH_ID } })
    itRequiresSignIn(host, listDomainGrantsRoute)
    itRequiresSignIn(host, setDomainGrantRoute, () => ({ ...grant(), body: { role: 'member' } }))
    itRequiresSignIn(host, removeDomainGrantRoute, grant)
    itRequiresSignIn(host, updateDomainSettingsRoute, () => ({
      params: { domain: NO_SUCH_UNIT },
      body: { enabled: true },
    }))
  },
  { unit: KIT_UNIT_IDS.agents }
)
