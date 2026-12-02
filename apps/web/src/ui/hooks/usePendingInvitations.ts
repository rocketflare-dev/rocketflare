/**
 * The invitation hooks the app's first page calls: MY pending invitations across organisations
 * (the shell's banner) and inviting one address (Home's team area). Apart from `useInvitations`,
 * which re-exports all three names, so the first page carries none of the organisation's other
 * invitation hooks.
 */
import {
  inviteMemberRoute,
  listPendingInvitationsRoute,
} from '@rocketflare/shared/routes/pending-invitations'
import type { InviteMemberRequest } from '@rocketflare/shared/tenants'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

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
  return useMutation({
    mutationFn: (body: InviteMemberRequest) => callRoute(inviteMemberRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}
