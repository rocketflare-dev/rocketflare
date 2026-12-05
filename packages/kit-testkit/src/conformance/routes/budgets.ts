/**
 * The budget overrides routes' conformance suite (`route:budgets`,
 * `@rocketflare/kit-contracts/routes/budgets`).
 *
 * - G1 PROMISED: `getBudgetOverviewRoute` answers an admin every target, which parses; a member
 *   gets its 403.
 * - G2 PROMISED: `setBudgetOverrideRoute` answers the override; a member gets its 403; a key the
 *   app has no agent or unit for is its 404.
 * - G3 PROMISED: `removeBudgetOverrideRoute` answers 204; a member gets its 403.
 * - G4 PROMISED: each refuses a request with no credentials.
 */
import {
  getBudgetOverviewRoute,
  removeBudgetOverrideRoute,
  setBudgetOverrideRoute,
} from '@rocketflare/kit-contracts/routes/budgets'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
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

const body = { dailyCostUsd: 1 }
const unknown = { scope: 'agent' as const, key: 'no-such-agent' }

export const describeBudgetsRoutes = conformance(
  'route:budgets',
  (host: RouteHost) => `route:budgets over ${host.name}`,
  host => {
    const org = once(() => host.organisation())

    /** A target of the app, read from the overview: the suite names none of its own. */
    const target = once(async () => {
      const res = await callAs(host, getBudgetOverviewRoute, (await org()).owner)
      const overview = (await expectAnswer(host, getBudgetOverviewRoute, res)) as {
        targets: { scope: 'agent' | 'domain'; key: string }[]
      }
      const first = overview.targets[0]
      if (!first) throw new Error('the app has no budget target')
      return { scope: first.scope, key: first.key }
    })

    it('G1 budgets.overview: the targets parse; a member is refused, 403', async () => {
      expect(await target()).toBeTruthy()
      const res = await callAs(host, getBudgetOverviewRoute, (await org()).member)
      await expectRefusal(res, declared(getBudgetOverviewRoute, 403))
    })

    it('G2 budgets.set: the override; 403 for a member; 404 for an unknown key', async () => {
      const { owner, member } = await org()
      const params = await target()
      const res = await callAs(host, setBudgetOverrideRoute, owner, { params, body })
      expect(await expectAnswer(host, setBudgetOverrideRoute, res)).toMatchObject(params)
      await expectRefusal(
        await callAs(host, setBudgetOverrideRoute, member, { params, body }),
        declared(setBudgetOverrideRoute, 403)
      )
      await expectRefusal(
        await callAs(host, setBudgetOverrideRoute, owner, { params: unknown, body }),
        declared(setBudgetOverrideRoute, 404, 'budget_target_not_found')
      )
    })

    it('G3 budgets.remove: 204; a member is 403', async () => {
      const { owner, member } = await org()
      const params = await target()
      await callAs(host, setBudgetOverrideRoute, owner, { params, body })
      await expectRefusal(
        await callAs(host, removeBudgetOverrideRoute, member, { params }),
        declared(removeBudgetOverrideRoute, 403)
      )
      await expectAnswer(
        host,
        removeBudgetOverrideRoute,
        await callAs(host, removeBudgetOverrideRoute, owner, { params })
      )
    })

    itRequiresSignIn(host, getBudgetOverviewRoute)
    itRequiresSignIn(host, setBudgetOverrideRoute, () => ({ params: unknown, body }))
    itRequiresSignIn(host, removeBudgetOverrideRoute, () => ({ params: unknown }))
  },
  { unit: KIT_UNIT_IDS.agents }
)
