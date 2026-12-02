/** Global-admin view of people: list, detail, the global-admin flag and blocking. */
import type {
  AdminUserListQuery,
  BlockUserRequest,
  SetGlobalAdminRequest,
} from '@rocketflare/shared/admin'
import {
  blockUserRoute,
  getAdminUserRoute,
  listAdminUsersRoute,
  setGlobalAdminRoute,
} from '@rocketflare/shared/routes/admin'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const adminUsersResponseSchema = listAdminUsersRoute.response

export interface AdminUsersFilters {
  page?: number
  pageSize?: number
  q?: string
  filter?: AdminUserListQuery['filter']
}

export function adminUsersQueryOptions(filters: AdminUsersFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.admin.users.list(cleanFilters(filters)),
    queryFn: () => callRoute(listAdminUsersRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function adminUserQueryOptions(id: string) {
  return queryOptions({
    queryKey: queryKeys.admin.users.detail(id),
    queryFn: () => callRoute(getAdminUserRoute, { params: { id } }),
    enabled: id.length > 0,
  })
}

export function useAdminUsers(filters: AdminUsersFilters = {}) {
  return useQuery(adminUsersQueryOptions(filters))
}

export function useAdminUser(id: string) {
  return useQuery(adminUserQueryOptions(id))
}

export function useSetGlobalAdmin(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (isGlobalAdmin: boolean): Promise<unknown> =>
      callRoute(setGlobalAdminRoute, {
        params: { id },
        body: { isGlobalAdmin } satisfies SetGlobalAdminRequest,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.users.all }),
  })
}

export function useBlockUser(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (blocked: boolean): Promise<unknown> =>
      callRoute(blockUserRoute, {
        params: { id },
        body: { blocked } satisfies BlockUserRequest,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.users.all }),
  })
}
