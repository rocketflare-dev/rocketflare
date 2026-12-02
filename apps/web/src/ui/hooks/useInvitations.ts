/**
 * Invitations: the tenant's outgoing list (admin), the public accept flow keyed by
 * token, and MY pending invitations across tenants (banner).
 *
 * Each request is its route's contract (`@rocketflare/shared/routes/invitations`). A pending
 * invitation may carry the accept `token` and the organisation's name; the banner degrades (no
 * link) when they are absent.
 */
import {
  acceptInvitationRoute,
  bulkInviteRoute,
  getInvitationDetailsRoute,
  inviteMemberRoute,
  listInvitationsRoute,
  listPendingInvitationsRoute,
  resendInvitationRoute,
  revokeInvitationRoute,
} from '@rocketflare/shared/routes/invitations'
import {
  type BulkInviteRequest,
  type InviteMemberRequest,
  type PendingInvitation,
  pendingInvitationSchema,
} from '@rocketflare/shared/tenants'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { cleanFilters, queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export const invitationsResponseSchema = listInvitationsRoute.response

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

export function useInviteMember() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: InviteMemberRequest) => callRoute(inviteMemberRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

export function useBulkInvite() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: BulkInviteRequest) => callRoute(bulkInviteRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

export function useResendInvitation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callRoute(resendInvitationRoute, { params: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations.all }),
  })
}

export function useRevokeInvitation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callRoute(revokeInvitationRoute, { params: { id } }),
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

/** Moved to `@rocketflare/shared/tenants`; re-exported where it always was. */
export { type PendingInvitation, pendingInvitationSchema }

export function pendingInvitationsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.pendingInvitations.all,
    queryFn: () => callRoute(listPendingInvitationsRoute, {}),
  })
}

export function usePendingInvitations() {
  return useQuery(pendingInvitationsQueryOptions())
}
