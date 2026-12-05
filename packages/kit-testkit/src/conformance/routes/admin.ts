/**
 * The admin console's conformance suite (`route:admin`, `@rocketflare/kit-contracts/routes/admin`). Every
 * route takes a global admin's session cookie only.
 *
 * - X1 PROMISED: `listAccessRequestsRoute` parses; `decideAccessRequestRoute` answers the request
 *   decided, and an unknown one is its 404.
 * - X2 PROMISED: `listAdminTenantsRoute` and `getAdminTenantRoute` parse (an unknown organisation
 *   is the detail's 404); `suspendTenantRoute` and `setTenantExternalOrgRoute` answer a status they
 *   list (an unknown organisation is each one's 404).
 * - X3 PROMISED: `enterSupportRoute` and `leaveSupportRoute` answer the session (an unknown
 *   organisation is enter's 404).
 * - X4 PROMISED: `deleteAdminTenantRoute` answers 204; an unknown organisation is its 404.
 * - X5 PROMISED: `listAdminUsersRoute` and `getAdminUserRoute` parse (an unknown person is the
 *   detail's 404); `setGlobalAdminRoute` and `blockUserRoute` answer a status they list (an unknown
 *   person is each one's 404).
 * - X6 PROMISED: the flag routes answer what the app's flag contracts parse; an unknown flag is the
 *   update's 404; an override is set (204) and cleared (204).
 * - X7 PROMISED: a signed-in person who is not a global admin is each route's declared 403.
 * - X8 PROMISED: each refuses a request with no credentials, and an API key.
 */
import {
  blockUserRoute,
  clearTenantOverrideRoute,
  decideAccessRequestRoute,
  deleteAdminTenantRoute,
  enterSupportRoute,
  getAdminTenantRoute,
  getAdminUserRoute,
  leaveSupportRoute,
  listAccessRequestsRoute,
  listAdminTenantsRoute,
  listAdminUsersRoute,
  listFeatureFlagsRoute,
  listFlagOverridesRoute,
  setGlobalAdminRoute,
  setTenantExternalOrgRoute,
  setTenantOverrideRoute,
  suspendTenantRoute,
  updateFeatureFlagRoute,
} from '@rocketflare/kit-contracts/routes/admin'
import type { AnyRouteContract } from '@rocketflare/kit-contracts/routes/contract'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  type ContractCall,
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRefusesApiKeys,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
  required,
} from './host'

const reject = { decision: 'reject' as const }

export const describeAdminRoutes = conformance(
  'route:admin',
  (host: RouteHost) => `route:admin over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const admin = once(() => required(host.globalAdmin, 'globalAdmin')())
    const sessions = async () => required((await org()).sessions, 'organisation sessions')

    /** A flag of the app and its state, read from the list: the suite names none of its own. */
    const flag = once(async () => {
      const res = await callAs(host, listFeatureFlagsRoute, await admin())
      const list = (await expectAnswer(host, listFeatureFlagsRoute, res)) as {
        items: { key: string; state: string }[]
      }
      const first = list.items[0]
      if (!first) throw new Error('the app has no feature flag')
      return first
    })

    it('X1 access requests: listed; one decided; an unknown one is 404', async () => {
      const as = await admin()
      const res = await callAs(host, listAccessRequestsRoute, as, { query: { status: 'pending' } })
      await expectAnswer(host, listAccessRequestsRoute, res)
      const id = await required(host.seed.accessRequest, 'seed.accessRequest')()
      const decided = await callAs(host, decideAccessRequestRoute, as, {
        params: { id },
        body: reject,
      })
      expect(await expectAnswer(host, decideAccessRequestRoute, decided)).toMatchObject({
        status: 'rejected',
      })
      await expectRefusal(
        await callAs(host, decideAccessRequestRoute, as, {
          params: { id: NO_SUCH_ID },
          body: reject,
        }),
        declared(decideAccessRequestRoute, 404)
      )
    })

    it('X2 organisations: listed and read, suspended, bound; unknown is 404', async () => {
      const as = await admin()
      const o = await host.organisation()
      await expectAnswer(
        host,
        listAdminTenantsRoute,
        await callAs(host, listAdminTenantsRoute, as, { query: { page: 1 } })
      )
      for (const [route, call] of [
        [getAdminTenantRoute, {}],
        [suspendTenantRoute, { body: { suspended: false } }],
        [setTenantExternalOrgRoute, { body: { externalOrgId: null } }],
      ] as [AnyRouteContract, ContractCall][]) {
        await expectAnswer(
          host,
          route,
          await callAs(host, route, as, { ...call, params: { id: o.id } })
        )
        await expectRefusal(
          await callAs(host, route, as, { ...call, params: { id: NO_SUCH_ID } }),
          declared(route, 404)
        )
      }
    })

    it('X3 support: entered and left, each the session; an unknown organisation is 404', async () => {
      const as = await admin()
      const o = await host.organisation()
      const entered = (await expectAnswer(
        host,
        enterSupportRoute,
        await callAs(host, enterSupportRoute, as, { params: { id: o.id } })
      )) as { tenant: { id: string } | null }
      expect(entered.tenant?.id).toBe(o.id)
      await expectAnswer(
        host,
        leaveSupportRoute,
        await callAs(host, leaveSupportRoute, as, { params: { id: o.id } })
      )
      await expectRefusal(
        await callAs(host, enterSupportRoute, as, { params: { id: NO_SUCH_ID } }),
        declared(enterSupportRoute, 404)
      )
    })

    it('X4 organisations: deleted, 204; an unknown one is 404', async () => {
      const as = await admin()
      const o = await host.organisation()
      const detail = (await (
        await callAs(host, getAdminTenantRoute, as, { params: { id: o.id } })
      ).json()) as { slug?: string; tenant?: { slug: string } }
      const confirm = detail.slug ?? detail.tenant?.slug ?? ''
      await expectRefusal(
        await callAs(host, deleteAdminTenantRoute, as, {
          params: { id: NO_SUCH_ID },
          body: { confirm },
        }),
        declared(deleteAdminTenantRoute, 404)
      )
      await expectAnswer(
        host,
        deleteAdminTenantRoute,
        await callAs(host, deleteAdminTenantRoute, as, { params: { id: o.id }, body: { confirm } })
      )
    })

    it('X5 people: listed and read, the flag set, unblocked; unknown is 404', async () => {
      const as = await admin()
      const o = await host.organisation()
      const id = required(o.memberId, 'memberId')
      await expectAnswer(
        host,
        listAdminUsersRoute,
        await callAs(host, listAdminUsersRoute, as, { query: { page: 1 } })
      )
      for (const [route, call] of [
        [getAdminUserRoute, {}],
        [setGlobalAdminRoute, { body: { isGlobalAdmin: false } }],
        [blockUserRoute, { body: { blocked: false } }],
      ] as [AnyRouteContract, ContractCall][]) {
        await expectAnswer(host, route, await callAs(host, route, as, { ...call, params: { id } }))
        await expectRefusal(
          await callAs(host, route, as, { ...call, params: { id: NO_SUCH_ID } }),
          declared(route, 404)
        )
      }
    })

    it('X6 flags: listed, updated, overridden and cleared; an unknown flag is 404', async () => {
      const as = await admin()
      const o = await org()
      const { key, state } = await flag()
      await expectAnswer(
        host,
        updateFeatureFlagRoute,
        await callAs(host, updateFeatureFlagRoute, as, { params: { key }, body: { state } })
      )
      await expectRefusal(
        await callAs(host, updateFeatureFlagRoute, as, {
          params: { key: 'no-such-flag' },
          body: { state },
        }),
        declared(updateFeatureFlagRoute, 404)
      )
      const params = { key, tenantId: o.id }
      await expectAnswer(
        host,
        setTenantOverrideRoute,
        await callAs(host, setTenantOverrideRoute, as, { params, body: { enabled: true } })
      )
      await expectAnswer(
        host,
        listFlagOverridesRoute,
        await callAs(host, listFlagOverridesRoute, as, { params: { key } })
      )
      await expectAnswer(
        host,
        clearTenantOverrideRoute,
        await callAs(host, clearTenantOverrideRoute, as, { params })
      )
    })

    /** Every route, with a call that reaches it (ids no row has, where a body is required). */
    const every: [AnyRouteContract, () => ContractCall][] = [
      [listAccessRequestsRoute, () => ({})],
      [decideAccessRequestRoute, () => ({ params: { id: NO_SUCH_ID }, body: reject })],
      [listAdminTenantsRoute, () => ({})],
      [getAdminTenantRoute, () => ({ params: { id: NO_SUCH_ID } })],
      [suspendTenantRoute, () => ({ params: { id: NO_SUCH_ID }, body: { suspended: false } })],
      [deleteAdminTenantRoute, () => ({ params: { id: NO_SUCH_ID }, body: { confirm: 'x' } })],
      [
        setTenantExternalOrgRoute,
        () => ({ params: { id: NO_SUCH_ID }, body: { externalOrgId: null } }),
      ],
      [enterSupportRoute, () => ({ params: { id: NO_SUCH_ID } })],
      [leaveSupportRoute, () => ({ params: { id: NO_SUCH_ID } })],
      [listAdminUsersRoute, () => ({})],
      [getAdminUserRoute, () => ({ params: { id: NO_SUCH_ID } })],
      [setGlobalAdminRoute, () => ({ params: { id: NO_SUCH_ID }, body: { isGlobalAdmin: false } })],
      [blockUserRoute, () => ({ params: { id: NO_SUCH_ID }, body: { blocked: false } })],
      [listFeatureFlagsRoute, () => ({})],
      [updateFeatureFlagRoute, () => ({ params: { key: 'no-such-flag' }, body: { state: 'off' } })],
      [listFlagOverridesRoute, () => ({ params: { key: 'no-such-flag' } })],
      [
        setTenantOverrideRoute,
        () => ({ params: { key: 'no-such-flag', tenantId: NO_SUCH_ID }, body: { enabled: true } }),
      ],
      [clearTenantOverrideRoute, () => ({ params: { key: 'no-such-flag', tenantId: NO_SUCH_ID } })],
    ]

    it('X7 every route: a signed-in person who is not a global admin is 403', async () => {
      const { owner } = await sessions()
      for (const [route, call] of every) {
        await expectRefusal(await callAs(host, route, owner, call()), declared(route, 403))
      }
    })

    for (const [route, call] of every) {
      itRequiresSignIn(host, route, call)
      itRefusesApiKeys(host, route, async () => (await org()).owner, call)
    }
  },
  { unit: KIT_UNIT_IDS.core }
)
