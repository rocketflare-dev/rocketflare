/**
 * The organisation routes' conformance suite (`route:tenant`, `@rocketflare/kit-contracts/routes/tenant`).
 *
 * - O1 PROMISED: `getTenantRoute` answers any member the organisation, which parses.
 * - O2 PROMISED: `updateTenantRoute` answers the organisation renamed; a member gets its 403.
 * - O3 PROMISED: `getTenantSettingsRoute` answers any member the settings, which parse.
 * - O4 PROMISED: `updateTenantSettingsRoute` answers the settings; a member gets its 403.
 * - O5 PROMISED: `createTenantRoute` answers a session 201 with an organisation the caller owns;
 *   an API key is its declared 403 `insufficient_scope`.
 * - O6 PROMISED: `deleteTenantRoute` answers the owner 204; a member gets its 403.
 * - O7 PROMISED: each refuses a request with no credentials.
 *
 * In a `TENANCY_MODE=single` app, create and delete answer their declared 404
 * `tenancy_mode_single` instead, to the session and the owner as to anyone (`closedHere`).
 */
import {
  createTenantRoute,
  deleteTenantRoute,
  getTenantRoute,
  getTenantSettingsRoute,
  updateTenantRoute,
  updateTenantSettingsRoute,
} from '@rocketflare/kit-contracts/routes/tenant'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  closedHere,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  once,
  type RouteHost,
  required,
} from './host'

const slug = () => `conformance-${crypto.randomUUID().slice(0, 8)}`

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

    it('O2 tenant.update: the organisation renamed; a member is 403', async () => {
      const { owner, member } = await org()
      const res = await callAs(host, updateTenantRoute, owner, { body: { name: 'Renamed' } })
      expect(await expectAnswer(host, updateTenantRoute, res)).toMatchObject({ name: 'Renamed' })
      await expectRefusal(
        await callAs(host, updateTenantRoute, member, { body: { name: 'Nope' } }),
        declared(updateTenantRoute, 403)
      )
    })

    it('O3 tenant.settings: the settings parse', async () => {
      const res = await callAs(host, getTenantSettingsRoute, (await org()).member)
      await expectAnswer(host, getTenantSettingsRoute, res)
    })

    it('O4 tenant.update-settings: the settings; a member is 403', async () => {
      const { owner, member } = await org()
      const body = { notificationsEnabled: true }
      await expectAnswer(
        host,
        updateTenantSettingsRoute,
        await callAs(host, updateTenantSettingsRoute, owner, { body })
      )
      await expectRefusal(
        await callAs(host, updateTenantSettingsRoute, member, { body }),
        declared(updateTenantSettingsRoute, 403)
      )
    })

    it('O5 tenant.create: 201 with the new organisation (single mode: 404)', async () => {
      const body = { name: 'Conformance Two', slug: slug() }
      const o = await org()
      const { member } = required(o.sessions, 'organisation sessions')
      const res = await callAs(host, createTenantRoute, member, { body })
      const closed = await closedHere(host, createTenantRoute)
      if (closed) await expectRefusal(res, closed)
      else
        expect(await expectAnswer(host, createTenantRoute, res)).toMatchObject({ slug: body.slug })
      await expectRefusal(
        await callAs(host, createTenantRoute, o.member, { body: { ...body, slug: slug() } }),
        declared(createTenantRoute, 403, 'insufficient_scope')
      )
    })

    it('O6 tenant.delete: the owner deletes it, 204; a member is 403 (single mode: 404)', async () => {
      const o = await host.organisation()
      const { slug: confirm } = (await (await callAs(host, getTenantRoute, o.owner)).json()) as {
        slug: string
      }
      const closed = await closedHere(host, deleteTenantRoute)
      await expectRefusal(
        await callAs(host, deleteTenantRoute, o.member, { body: { confirm } }),
        closed ?? declared(deleteTenantRoute, 403)
      )
      const res = await callAs(host, deleteTenantRoute, o.owner, { body: { confirm } })
      if (closed) await expectRefusal(res, closed)
      else await expectAnswer(host, deleteTenantRoute, res)
    })

    itRequiresSignIn(host, getTenantRoute)
    itRequiresSignIn(host, updateTenantRoute, () => ({ body: { name: 'Nope' } }))
    itRequiresSignIn(host, getTenantSettingsRoute)
    itRequiresSignIn(host, updateTenantSettingsRoute, () => ({
      body: { notificationsEnabled: true },
    }))
    itRequiresSignIn(host, createTenantRoute, () => ({ body: { name: 'Nope', slug: slug() } }))
    itRequiresSignIn(host, deleteTenantRoute, () => ({ body: { confirm: 'nope' } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
