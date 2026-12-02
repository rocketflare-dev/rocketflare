/** Tenant members: `GET /api/members`, role change, removal. Admin-level surface. */
import {
  listMembersRoute,
  removeMemberRoute,
  updateMemberRoleRoute,
} from '@rocketflare/shared/routes/members'
import type { TenantRole, UpdateMemberRoleRequest } from '@rocketflare/shared/tenants'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useContracts } from '@/ui/lib/kit-ui'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const membersResponseSchema = listMembersRoute.response

export interface MembersFilters {
  page?: number
  pageSize?: number
}

export function membersQueryOptions(filters: MembersFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.members.list(cleanFilters(filters)),
    queryFn: () => callRoute(listMembersRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function useMembers(filters: MembersFilters = {}) {
  return useQuery(membersQueryOptions(filters))
}

export function useUpdateMemberRole() {
  const queryClient = useQueryClient()
  const contracts = useContracts()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: TenantRole }) =>
      callRoute(updateMemberRoleRoute, {
        params: { userId },
        body: { role } satisfies UpdateMemberRoleRequest,
        contracts,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
  })
}

export function useRemoveMember() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string): Promise<unknown> =>
      callRoute(removeMemberRoute, { params: { userId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
  })
}
