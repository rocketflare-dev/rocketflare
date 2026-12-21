/** Global-admin review queue: list + the one `decide` endpoint (approve/reject). */
import {
  type AccessRequest,
  type AccessRequestStatus,
  type DecideAccessRequest,
  decideAccessRequestSchemaFor,
} from '@rocketflare/kit-contracts/identity/access-requests'
import { slugify, type TenantRole } from '@rocketflare/kit-contracts/org/tenants'
import {
  decideAccessRequestRoute,
  listAccessRequestsRoute,
} from '@rocketflare/kit-contracts/routes/admin'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import type { z } from 'zod'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { useContracts, useOrgWords } from '../kit-ui'
import { useAdminTenants } from './useAdminTenants'
import { useAuth } from './useAuth'

export interface AccessRequestsFilters {
  page?: number
  pageSize?: number
  status?: AccessRequestStatus
  q?: string
}

export function adminAccessRequestsQueryOptions(filters: AccessRequestsFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.admin.accessRequests.list(cleanFilters(filters)),
    queryFn: () => callRoute(listAccessRequestsRoute, { query: filters }),
    placeholderData: keepPreviousData,
  })
}

export function useAdminAccessRequests(filters: AccessRequestsFilters = {}) {
  return useQuery(adminAccessRequestsQueryOptions(filters))
}

export function useDecideAccessRequest() {
  const queryClient = useQueryClient()
  const contracts = useContracts()
  return useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string
      decision: DecideAccessRequest
    }): Promise<unknown> =>
      callRoute(decideAccessRequestRoute, { params: { id }, body: decision, contracts }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.all }),
  })
}

/**
 * The approve form of an access request: join an existing organisation (the one the request named,
 * else the first active one, as a member unless changed) or — multi-tenant only — a new one named
 * after the requester. Validated with `decideAccessRequestSchemaFor` over the app's roles (its added
 * ones included); `onDone` once it is decided.
 */
export function useApproveAccessRequest(request: AccessRequest, onDone: () => void) {
  const { tenancyMode } = useAuth()
  const decide = useDecideAccessRequest()
  const { data: orgs } = useAdminTenants({ pageSize: 200, status: 'active' })
  const organisations = orgs?.items ?? []
  const allowNewOrg = tenancyMode === 'multi'
  const assignable = useContracts().roles.assignableRoleSchema as z.ZodType<TenantRole>
  const words = useOrgWords()

  const [mode, setMode] = useState<'join' | 'new_org'>('join')
  const [tenantId, setTenantId] = useState(request.requestedTenantId ?? '')
  const [role, setRole] = useState<TenantRole>('member')
  const [name, setName] = useState(`${request.email.split('@')[0]}'s ${words.organisation}`)
  const [issues, setIssues] = useState<{ path: PropertyKey[]; message: string }[] | undefined>()

  const effectiveTenantId = tenantId || organisations[0]?.id || ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const approve =
      mode === 'join'
        ? { mode: 'join' as const, tenantId: effectiveTenantId, role }
        : { mode: 'new_org' as const, name, slug: slugify(name) }
    const parsed = decideAccessRequestSchemaFor(assignable).safeParse({
      decision: 'approve',
      approve,
    })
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
