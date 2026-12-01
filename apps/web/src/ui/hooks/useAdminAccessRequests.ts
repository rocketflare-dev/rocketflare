/** Global-admin review queue: list + the one `decide` endpoint (approve/reject). */
import {
  type AccessRequest,
  type AccessRequestStatus,
  accessRequestSchema,
  type DecideAccessRequest,
  decideAccessRequestSchema,
} from '@rocketflare/shared/access-requests'
import { paginatedResponse } from '@rocketflare/shared/pagination'
import { slugify, type TenantRole } from '@rocketflare/shared/tenants'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useAdminTenants } from '@/ui/hooks/useAdminTenants'
import { useAuth } from '@/ui/hooks/useAuth'
import { api } from '@/ui/lib/api-client'
import { cleanFilters, queryKeys, toSearchParams } from '@/ui/lib/query-keys'

export const accessRequestsResponseSchema = paginatedResponse(accessRequestSchema)

export interface AccessRequestsFilters {
  page?: number
  pageSize?: number
  status?: AccessRequestStatus
  q?: string
}

export function adminAccessRequestsQueryOptions(filters: AccessRequestsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.admin.accessRequests.list(cleanFilters(filters)),
    queryFn: () =>
      api.get(`/api/admin/access-requests${toSearchParams(filters)}`, {
        schema: accessRequestsResponseSchema,
      }),
    placeholderData: keepPreviousData,
  })
}

export function useAdminAccessRequests(filters: AccessRequestsFilters = {}) {
  return useQuery(adminAccessRequestsQueryOptions(filters))
}

export function useDecideAccessRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: DecideAccessRequest }) =>
      api.post<unknown>(`/api/admin/access-requests/${id}/decide`, decision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.all }),
  })
}

/**
 * The approve form of an access request: join an existing organisation (the one the request named,
 * else the first active one, as a member unless changed) or — multi-tenant only — a new one named
 * after the requester. Validated with `decideAccessRequestSchema`; `onDone` once it is decided.
 */
export function useApproveAccessRequest(request: AccessRequest, onDone: () => void) {
  const { tenancyMode } = useAuth()
  const decide = useDecideAccessRequest()
  const { data: orgs } = useAdminTenants({ pageSize: 200, status: 'active' })
  const organisations = orgs?.items ?? []
  const allowNewOrg = tenancyMode === 'multi'

  const [mode, setMode] = useState<'join' | 'new_org'>('join')
  const [tenantId, setTenantId] = useState(request.requestedTenantId ?? '')
  const [role, setRole] = useState<TenantRole>('member')
  const [name, setName] = useState(`${request.email.split('@')[0]}'s organisation`)
  const [issues, setIssues] = useState<{ path: PropertyKey[]; message: string }[] | undefined>()

  const effectiveTenantId = tenantId || organisations[0]?.id || ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const approve =
      mode === 'join'
        ? { mode: 'join' as const, tenantId: effectiveTenantId, role }
        : { mode: 'new_org' as const, name, slug: slugify(name) }
    const parsed = decideAccessRequestSchema.safeParse({ decision: 'approve', approve })
    if (!parsed.success) return setIssues(parsed.error.issues)
    setIssues(undefined)
    decide.mutate({ id: request.id, decision: parsed.data }, { onSuccess: onDone })
  }

  const approveIssue = (field: string) =>
    issues?.find(i => i.path[0] === 'approve' && i.path[1] === field)?.message

  return {
    decide,
    organisations,
    allowNewOrg,
    mode,
    setMode,
    effectiveTenantId,
    setTenantId,
    role,
    setRole,
    name,
    setName,
    submit,
    issues,
    approveIssue,
  }
}
