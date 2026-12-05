/**
 * Invitations: the tenant's outgoing list (admin), the public accept flow keyed by
 * token, and MY pending invitations across tenants (banner).
 *
 * Each request is its route's contract (`@rocketflare/kit-contracts/routes/invitations`). A pending
 * invitation may carry the accept `token` and the organisation's name; the banner degrades (no
 * link) when they are absent.
 */

import type { BulkInviteRequest } from '@rocketflare/kit-contracts/org/tenants'
import {
  acceptInvitationRoute,
  bulkInviteRoute,
  getInvitationDetailsRoute,
  listInvitationsRoute,
  resendInvitationRoute,
  revokeInvitationRoute,
} from '@rocketflare/kit-contracts/routes/invitations'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export interface InvitationsFilters {
  page?: number
  pageSize?: number
}

export function invitationsQueryOptions(filters: InvitationsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.invitations.list(cleanFilters(filters)),
    queryFn: () => callRoute(listInvitationsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function useInvitations(filters: InvitationsFilters = {}) {
  return useQuery(invitationsQueryOptions(filters))
}

export function useBulkInvite() {
  const queryClient = useQueryClient()
  const contracts = useContracts()
  return useMutation({
    mutationFn: (body: BulkInviteRequest): Promise<unknown> =>
      callRoute(bulkInviteRoute, { body, contracts }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

export function useResendInvitation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> =>
      callRoute(resendInvitationRoute, { params: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

export function useRevokeInvitation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> =>
      callRoute(revokeInvitationRoute, { params: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

// ---- Public accept flow ---------------------------------------------------------------------

export function invitationDetailsQueryOptions(token: string) {
  return queryOptions({
    queryKey: queryKeys.invitations.details(token),
    queryFn: () => callRoute(getInvitationDetailsRoute, { params: { token } }),
    enabled: token.length > 0,
    retry: false,
  })
}

/** `GET /api/invite/:token`: the public invitation, before or after signing in. */
export function useInvitationDetails(token: string) {
  return useQuery(invitationDetailsQueryOptions(token))
}

/** `POST /api/invite/:token/accept` → the NEW session (member of the inviting tenant). */
export function useAcceptInvitation() {
  return useMutation({
    mutationFn: (token: string) =>
      callRoute(acceptInvitationRoute, { params: { token } }, { showErrorToast: false }),
  })
}

// ---- My pending invitations --------------------------------------------------------------

export { useInviteMember } from './usePendingInvitations'

import { useContracts } from '../kit-ui'
