/**
 * Feature flags for the global-admin area.
 *
 * Two layers are visible here and the page has to keep them apart: `availableInEnvironment` is
 * config (a redeploy moves it), everything else is rollout state (a click moves it). A flag that is
 * environment-disabled is off for everyone whatever its state says, so the page must show that
 * rather than a percentage nobody is receiving.
 *
 * Overrides are multi-tenant only: with one organisation the platform state already IS that
 * organisation's answer, and the routes answer 404 `tenancy_mode_single`.
 *
 * Responses are parsed with the app's flag contracts (`useContracts()`): a flag no unit declares
 * fails the parse.
 */
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import type {
  FeatureName,
  SetTenantOverrideRequest,
  UpdateFeatureFlagRequest,
} from '@rocketflare/kit-contracts/registry/features'
import {
  clearTenantOverrideRoute,
  listFeatureFlagsRoute,
  listFlagOverridesRoute,
  setTenantOverrideRoute,
  updateFeatureFlagRoute,
} from '@rocketflare/kit-contracts/routes/admin'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useContracts } from '../kit-ui'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

/** What these hooks parse with: the app's flag contracts (every unit's flag keys). */
type FeatureContracts = KitContractsSlice<'features'>

export function featureFlagsQueryOptions(contracts: FeatureContracts) {
  return queryOptions({
    queryKey: queryKeys.admin.featureFlags.all,
    queryFn: () => callRoute(listFeatureFlagsRoute, { contracts }),
  })
}

export function useFeatureFlags() {
  const contracts = useContracts()
  return useQuery(featureFlagsQueryOptions(contracts))
}

export function useFlagOverrides(key: FeatureName, enabled: boolean) {
  const contracts = useContracts()
  return useQuery({
    queryKey: queryKeys.admin.featureFlags.overrides(key),
    queryFn: () => callRoute(listFlagOverridesRoute, { params: { key }, contracts }),
    enabled,
  })
}

export function useUpdateFeatureFlag(key: FeatureName) {
  const queryClient = useQueryClient()
  const contracts = useContracts()
  return useMutation({
    mutationFn: (body: UpdateFeatureFlagRequest): Promise<unknown> =>
      callRoute(updateFeatureFlagRoute, { params: { key }, body, contracts }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.featureFlags.all })
    },
  })
}

export function useSetTenantOverride(key: FeatureName) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      tenantId,
      ...body
    }: SetTenantOverrideRequest & { tenantId: string }): Promise<unknown> =>
      callRoute(setTenantOverrideRoute, { params: { key, tenantId }, body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.featureFlags.all })
    },
  })
}

export function useClearTenantOverride(key: FeatureName) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (tenantId: string): Promise<unknown> =>
      callRoute(clearTenantOverrideRoute, { params: { key, tenantId } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.featureFlags.all })
    },
  })
}
