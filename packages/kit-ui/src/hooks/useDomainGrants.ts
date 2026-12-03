/**
 * Domain grants: which groups hold which role inside one unit (an app domain or a plugin).
 * `manage Group` (admin+) throughout, like the rest of group administration.
 *
 * The key sits under the `groups` root, so a group change (and `access.changed`) refreshes the
 * grants too, with no socket code here.
 */
import type {
  DomainGrantRole,
  UpdateDomainSettingsRequest,
} from '@rocketflare/kit-contracts/org/domain-grants'
import {
  listDomainGrantsRoute,
  removeDomainGrantRoute,
  setDomainGrantRoute,
  updateDomainSettingsRoute,
} from '@rocketflare/kit-contracts/routes/domain-grants'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function domainGrantsQueryOptions() {
  return {
    queryKey: queryKeys.groups.domainGrants,
    queryFn: () => callRoute(listDomainGrantsRoute, {}),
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
    }) => callRoute(setDomainGrantRoute, { params: { domain, groupId }, body: { role } }),
    onSuccess: invalidate,
  })
}

export function useRemoveDomainGrant() {
  const invalidate = useGrantsInvalidation()
  return useMutation({
    mutationFn: ({ domain, groupId }: { domain: string; groupId: string }): Promise<unknown> =>
      callRoute(removeDomainGrantRoute, { params: { domain, groupId } }),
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
      callRoute(updateDomainSettingsRoute, { params: { domain }, body: change }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.groups.domainGrants }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.session }),
      ]),
  })
}
