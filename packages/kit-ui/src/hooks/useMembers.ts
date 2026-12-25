/** Tenant members: `GET /api/members`, role change, removal. Admin-level surface. */

import type { TenantRole, UpdateMemberRoleRequest } from '@rocketflare/kit-contracts/org/tenants'
import {
  listMembersRoute,
  removeMemberRoute,
  updateMemberRoleRoute,
} from '@rocketflare/kit-contracts/routes/members'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { useContracts } from '../kit-ui'

export interface MembersFilters {
  page?: number
  pageSize?: number
  /** `staff`: without the organisation's external users, for a picker of people. */
  kind?: 'staff'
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
