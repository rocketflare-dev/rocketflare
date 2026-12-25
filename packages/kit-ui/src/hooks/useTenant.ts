/**
 * The active organisation: `GET/PATCH /api/tenant`, its settings, create (multi mode
 * only) and delete (owner, slug confirmation). Every mutation that changes what `/auth/session`
 * reports (name, slug, membership) also refreshes the session.
 *
 * Each request is its route's contract (`@rocketflare/kit-contracts/routes/tenant`): create answers
 * the new organisation, which the caller then selects; delete answers nothing, so the session is
 * refreshed and `ProtectedRoute` routes.
 */

import type { UpdateTenantSettingsRequest } from '@rocketflare/kit-contracts/org/tenant-settings'
import type {
  CreateTenantRequest,
  Tenant,
  UpdateTenantRequest,
} from '@rocketflare/kit-contracts/org/tenants'
import {
  createTenantRoute,
  deleteTenantRoute,
  getTenantRoute,
  getTenantSettingsRoute,
  updateTenantRoute,
  updateTenantSettingsRoute,
} from '@rocketflare/kit-contracts/routes/tenant'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { hardNavigate, navigateTo } from '../navigation/navigation'
import { useAuth } from './useAuth'

export function tenantQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.tenant.current,
    queryFn: () => callRoute(getTenantRoute, {}),
  })
}

export function tenantSettingsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.tenant.settings,
    queryFn: () => callRoute(getTenantSettingsRoute, {}),
  })
}

export function useTenant() {
  return useQuery(tenantQueryOptions())
}

export function useTenantSettings() {
  return useQuery(tenantSettingsQueryOptions())
}

export function useUpdateTenant() {
  const queryClient = useQueryClient()
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (body: UpdateTenantRequest) => callRoute(updateTenantRoute, { body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.tenant.all })
      await refresh()
    },
  })
}

export function useUpdateTenantSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateTenantSettingsRequest) =>
      callRoute(updateTenantSettingsRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.tenant.settings }),
  })
}

/**
 * Multi mode only: creates an org owned by the caller, switches into it and goes to `returnUrl` (a
 * path already made safe, which the server may answer) or Home.
 */
export function useCreateTenant({ returnUrl = '/' }: { returnUrl?: string } = {}) {
  const { selectTenant } = useAuth()
  return useMutation({
    mutationFn: (body: CreateTenantRequest): Promise<unknown> =>
      callRoute(createTenantRoute, { body }),
    // The contract's answer, parsed: typed `unknown` only to keep the hook's published signature.
    onSuccess: async tenant => {
      await selectTenant((tenant as Tenant).id)
      if (returnUrl === '/') navigateTo('/', { replace: true })
      else hardNavigate(returnUrl)
    },
  })
}

/** Owner only, multi mode only. `confirm` must equal the slug. */
export function useDeleteTenant() {
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (confirm: string): Promise<unknown> =>
      callRoute(deleteTenantRoute, { body: { confirm } }),
    onSuccess: async () => {
      await refresh()
      navigateTo('/', { replace: true })
    },
  })
}
