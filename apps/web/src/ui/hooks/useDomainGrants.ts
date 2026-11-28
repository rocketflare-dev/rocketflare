/**
 * Domain grants: which groups hold which role inside one unit (an app domain or a plugin).
 * `manage Group` (admin+) throughout, like the rest of group administration.
 *
 * The key sits under the `groups` root, so a group change (and `access.changed`) refreshes the
 * grants too, with no socket code here.
 */
import {
  type DomainGrant,
  type DomainGrantRole,
  domainGrantListResponseSchema,
  domainGrantSchema,
  domainSettingsSchema,
  type UpdateDomainSettingsRequest,
} from '@rocketflare/shared/domain-grants'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/ui/lib/api-client'
import { queryKeys } from '@/ui/lib/query-keys'

const grantPath = (domain: string, groupId: string) =>
  `/api/domain-grants/${encodeURIComponent(domain)}/${encodeURIComponent(groupId)}`

export function domainGrantsQueryOptions() {
  return {
    queryKey: queryKeys.groups.domainGrants,
    queryFn: () => api.get('/api/domain-grants', { schema: domainGrantListResponseSchema }),
  }
}

export function useDomainGrants() {
  return useQuery(domainGrantsQueryOptions())
}

function useGrantsInvalidation() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.groups.domainGrants })
}

/** Create a grant or change its role: the PUT is an upsert on (unit, group). */
export function useSetDomainGrant() {
  const invalidate = useGrantsInvalidation()
  return useMutation({
    mutationFn: ({
      domain,
      groupId,
      role,
    }: {
      domain: string
      groupId: string
      role: DomainGrantRole
    }) => api.put<DomainGrant>(grantPath(domain, groupId), { role }, { schema: domainGrantSchema }),
    onSuccess: invalidate,
  })
}

export function useRemoveDomainGrant() {
  const invalidate = useGrantsInvalidation()
  return useMutation({
    mutationFn: ({ domain, groupId }: { domain: string; groupId: string }) =>
      api.delete(grantPath(domain, groupId)),
    onSuccess: invalidate,
  })
}

/**
 * Who may open a unit, or its kill switch. The admin's own session is refetched too: what they
 * may open moved with it (`session.domains`), and so did everyone else's, whose tabs the server's
 * `access.changed` nudge refetches.
 */
export function useUpdateDomainSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ domain, ...change }: { domain: string } & UpdateDomainSettingsRequest) =>
      api.patch(`/api/domain-grants/${encodeURIComponent(domain)}`, change, {
        schema: domainSettingsSchema,
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.groups.domainGrants }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.session }),
      ]),
  })
}
