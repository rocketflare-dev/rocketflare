/**
 * Budgets: each unit's and agent's caps — the ceiling from code, the organisation's override (which
 * only lowers it), the cap in force and today's spend. `manage AiConfig` (admin+) throughout.
 */
import type {
  BudgetOverrideScope,
  SetBudgetOverrideRequest,
} from '@rocketflare/kit-contracts/budgets'
import {
  getBudgetOverviewRoute,
  removeBudgetOverrideRoute,
  setBudgetOverrideRoute,
} from '@rocketflare/kit-contracts/routes/budgets'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function useBudgetOverview() {
  return useQuery({
    queryKey: queryKeys.ai.budgets,
    queryFn: () => callRoute(getBudgetOverviewRoute, {}),
  })
}

function useBudgetsInvalidation() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.budgets })
}

/** Set (or replace) one override; an axis left null has none. */
export function useSetBudgetOverride() {
  const invalidate = useBudgetsInvalidation()
  return useMutation({
    mutationFn: ({
      scope,
      key,
      values,
    }: {
      scope: BudgetOverrideScope
      key: string
      values: SetBudgetOverrideRequest
    }) => callRoute(setBudgetOverrideRoute, { params: { scope, key }, body: values }),
    onSuccess: invalidate,
  })
}

export function useRemoveBudgetOverride() {
  const invalidate = useBudgetsInvalidation()
  return useMutation({
    mutationFn: ({ scope, key }: { scope: BudgetOverrideScope; key: string }): Promise<unknown> =>
      callRoute(removeBudgetOverrideRoute, { params: { scope, key } }),
    onSuccess: invalidate,
  })
}
