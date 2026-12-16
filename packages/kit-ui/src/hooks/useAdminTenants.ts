/**
 * Global-admin view of organisations: list, detail, suspend, and "enter as support"
 * (a real `support` membership the org's owners can see). Entering answers the new session, which
 * is applied; leaving refreshes it.
 */
import type {
  SetTenantExternalOrgRequest,
  SuspendTenantRequest,
} from '@rocketflare/kit-contracts/admin'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { AdminDeleteTenantRequest, TenantStatus } from '@rocketflare/kit-contracts/org/tenants'
import {
  deleteAdminTenantRoute,
  enterSupportRoute,
  getAdminTenantRoute,
  leaveSupportRoute,
  listAdminTenantsRoute,
  setTenantExternalOrgRoute,
  suspendTenantRoute,
} from '@rocketflare/kit-contracts/routes/admin'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useRef } from 'react'
import { ApiError } from '../api/api-client'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { navigateTo } from '../navigation/navigation'
import { useAuth } from './useAuth'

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
    mutationFn: (suspended: boolean): Promise<unknown> =>
      callRoute(suspendTenantRoute, {
        params: { id },
        body: { suspended } satisfies SuspendTenantRequest,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all }),
  })
}

/**
 * Delete the organisation, its slug typed back. When the last attempt failed because a unit's
 * `onTenantDeleting` threw or timed out (409 `tenant_deletion_hook_failed`), `hookFailure` is that
 * error and the next `mutate` sends `force: true`, skipping the failed units; a refusal
 * (`tenant_deletion_refused`) is never forced. `reset()` clears it.
 */
export function useAdminDeleteTenant(id: string) {
  const queryClient = useQueryClient()
  const force = useRef(false)
  const mutation = useMutation({
    mutationFn: (confirm: string): Promise<unknown> =>
      callRoute(
        deleteAdminTenantRoute,
        {
          params: { id },
          body: {
            confirm,
            ...(force.current && { force: true }),
          } satisfies AdminDeleteTenantRequest,
        },
        { showErrorToast: true }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all })
      navigateTo('/admin/tenants', { replace: true })
    },
  })
  const hookFailure =
    mutation.error instanceof ApiError &&
    mutation.error.code === ERROR_CODES.tenantDeletionHookFailed
      ? mutation.error
      : null
  force.current = hookFailure !== null
  return { ...mutation, hookFailure }
}

export function useSetTenantExternalOrg(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (externalOrgId: string | null): Promise<unknown> =>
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
    mutationFn: (): Promise<unknown> => callRoute(enterSupportRoute, { params: { id } }),
    // The contract's answer, parsed: typed `unknown` only to keep the hook's published signature.
    onSuccess: session => {
      applySession(session as SessionResponse)
      navigateTo('/', { replace: true })
    },
  })
}

export function useLeaveSupport(id: string) {
  const queryClient = useQueryClient()
  const { refresh } = useAuth()
  return useMutation({
    mutationFn: (): Promise<unknown> => callRoute(leaveSupportRoute, { params: { id } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.tenants.all })
      await refresh()
    },
  })
}
