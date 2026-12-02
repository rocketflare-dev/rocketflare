/**
 * Global-admin view of organisations: list, detail, suspend, and "enter as support"
 * (a real `support` membership the org's owners can see). Entering answers the new session, which
 * is applied; leaving refreshes it.
 */
import type { SetTenantExternalOrgRequest, SuspendTenantRequest } from '@rocketflare/shared/admin'
import {
  deleteAdminTenantRoute,
  enterSupportRoute,
  getAdminTenantRoute,
  leaveSupportRoute,
  listAdminTenantsRoute,
  setTenantExternalOrgRoute,
  suspendTenantRoute,
} from '@rocketflare/shared/routes/admin'
import type { TenantStatus } from '@rocketflare/shared/tenants'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useAuth } from '@/ui/hooks/useAuth'
import { navigateTo } from '@/ui/lib/navigation'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const adminTenantsResponseSchema = listAdminTenantsRoute.response

export interface AdminTenantsFilters {
  page?: number
  pageSize?: number
  q?: string
  status?: TenantStatus
}

export function adminTenantsQueryOptions(filters: AdminTenantsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.admin.tenants.list(cleanFilters(filters)),
    queryFn: () => callRoute(listAdminTenantsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function adminTenantQueryOptions(id: string) {
  return queryOptions({
    queryKey: queryKeys.admin.tenants.detail(id),
    queryFn: () => callRoute(getAdminTenantRoute, { params: { id } }),
    enabled: id.length > 0,
  })
}

export function useAdminTenants(
  filters: AdminTenantsFilters = {},
  options: { enabled?: boolean } = {}
) {
  return useQuery({ ...adminTenantsQueryOptions(filters), ...options })
}

export function useAdminTenant(id: string) {
  return useQuery(adminTenantQueryOptions(id))
}

export function useSuspendTenant(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (suspended: boolean) =>
      callRoute(suspendTenantRoute, {
        params: { id },
        body: { suspended } satisfies SuspendTenantRequest,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all }),
  })
}

export function useAdminDeleteTenant(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (confirm: string) =>
      callRoute(
        deleteAdminTenantRoute,
        { params: { id }, body: { confirm } },
        { showErrorToast: true }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all })
      navigateTo('/admin/tenants', { replace: true })
    },
  })
}

export function useSetTenantExternalOrg(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (externalOrgId: string | null) =>
      callRoute(
        setTenantExternalOrgRoute,
        { params: { id }, body: { externalOrgId } satisfies SetTenantExternalOrgRequest },
        { showErrorToast: true }
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all }),
  })
}

export function useEnterSupport(id: string) {
  const { applySession } = useAuth()
  return useMutation({
    mutationFn: () => callRoute(enterSupportRoute, { params: { id } }),
    onSuccess: session => {
      applySession(session)
      navigateTo('/', { replace: true })
    },
  })
}

export function useLeaveSupport(id: string) {
  const queryClient = useQueryClient()
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: () => callRoute(leaveSupportRoute, { params: { id } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all })
      await refresh()
    },
  })
}
