/**
 * The invitation hooks the app's first page calls: MY pending invitations across organisations
 * (the shell's banner) and inviting one address (Home's team area). Apart from `useInvitations`
 * (which re-exports `useInviteMember`), so the first page carries none of the organisation's
 * other invitation hooks.
 */

import type { InviteMemberRequest } from '@rocketflare/kit-contracts/org/tenants'
import {
  inviteMemberRoute,
  listPendingInvitationsRoute,
} from '@rocketflare/kit-contracts/routes/pending-invitations'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { useContracts } from '../kit-ui'

export function pendingInvitationsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.pendingInvitations.all,
    queryFn: () => callRoute(listPendingInvitationsRoute, {}),
  })
}

export function usePendingInvitations() {
  return useQuery(pendingInvitationsQueryOptions())
}

export function useInviteMember() {
  const queryClient = useQueryClient()
  const contracts = useContracts()
  return useMutation({
    mutationFn: (body: InviteMemberRequest) => callRoute(inviteMemberRoute, { body, contracts }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}
