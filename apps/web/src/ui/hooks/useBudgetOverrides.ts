/**
 * Budgets: each unit's and agent's caps — the ceiling from code, the organisation's override (which
 * only lowers it), the cap in force and today's spend. `manage AiConfig` (admin+) throughout.
 */
import {
  type BudgetOverride,
  type BudgetOverrideScope,
  budgetOverrideSchema,
  budgetOverviewSchema,
  type SetBudgetOverrideRequest,
} from '@rocketflare/shared/budgets'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/ui/lib/api-client'
import { queryKeys } from '@/ui/lib/query-keys'

const overridePath = (scope: BudgetOverrideScope, key: string) =>
  `/api/budget-overrides/${scope}/${encodeURIComponent(key)}`

export function useBudgetOverview() {
  return useQuery({
    queryKey: queryKeys.ai.budgets,
    queryFn: () => api.get('/api/budget-overrides', { schema: budgetOverviewSchema }),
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
    }) =>
      api.put<BudgetOverride>(overridePath(scope, key), values, { schema: budgetOverrideSchema }),
    onSuccess: invalidate,
  })
}

export function useRemoveBudgetOverride() {
  const invalidate = useBudgetsInvalidation()
  return useMutation({
    mutationFn: ({ scope, key }: { scope: BudgetOverrideScope; key: string }) =>
      api.delete(overridePath(scope, key)),
    onSuccess: invalidate,
  })
}
