/**
 * `/api/budget-overrides` — each unit's and agent's spend caps: the ceiling from code, the
 * organisation's override (which only lowers it), the cap in force and today's spend
 * (`route:budgets`). Admin+ (`manage AiConfig`).
 */
import {
  budgetOverrideParamsSchema,
  budgetOverrideSchema,
  budgetOverviewSchema,
  setBudgetOverrideRequestSchema,
} from '../budgets'
import { defineRoute } from './contract'

const ADMIN_ONLY = { status: 403, code: 'forbidden', when: 'the caller is a member, not an admin' }

/** `GET /api/budget-overrides`: every target with its ceiling, override, cap and spend. */
export const getBudgetOverviewRoute = defineRoute({
  id: 'budgets.overview',
  method: 'GET',
  path: '/api/budget-overrides',
  response: budgetOverviewSchema,
  errors: [ADMIN_ONLY],
})

/** `PUT /api/budget-overrides/:scope/:key`: set or replace one override. */
export const setBudgetOverrideRoute = defineRoute({
  id: 'budgets.set',
  method: 'PUT',
  path: '/api/budget-overrides/:scope/:key',
  params: budgetOverrideParamsSchema,
  body: setBudgetOverrideRequestSchema,
  response: budgetOverrideSchema,
  errors: [
    ADMIN_ONLY,
    {
      status: 404,
      code: 'budget_target_not_found',
      when: 'no agent or unit of the app has the key',
    },
  ],
})

/** `DELETE /api/budget-overrides/:scope/:key` → 204: back to the ceiling from code. */
export const removeBudgetOverrideRoute = defineRoute({
  id: 'budgets.remove',
  method: 'DELETE',
  path: '/api/budget-overrides/:scope/:key',
  params: budgetOverrideParamsSchema,
  response: null,
  status: [204],
  errors: [ADMIN_ONLY],
})
