/**
 * The leads resource: every server call the sales pages make, and its cache. Reads are query
 * options under the domain's one root (`leadKeys`), so the server's `entity.changed` nudge for
 * `example-sales:leads` refreshes them all; writes invalidate that root once they settle.
 *
 * A stage move is optimistic: the board, the funnel and an open lead show the new stage at once,
 * and a failed save puts the cache back as it was (the error toast is the api client's own).
 */

import { listMembersRoute } from '@rocketflare/kit-contracts/routes/members'
import {
  type AssignLead,
  type createLeadSchema,
  LEAD_STAGE_LABELS,
  type LeadDetail,
  type LeadFunnel,
  type LeadListItem,
  type LeadListResponse,
  type LeadStage,
  leadActivityListSchema,
  leadDetailSchema,
  leadFunnelSchema,
  leadListResponseSchema,
  leadSchema,
  qualifyLeadStartedSchema,
  type UpdateLead,
} from '@rocketflare/kit-examples/example-sales/shared'
import { api } from '@rocketflare/kit-sdk/ui-kit'
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import type { z } from 'zod'
import { funnelWithMove, withLeadMoved } from '../board'
import { leadKeys } from '../query-keys'

const BASE = '/api/example-sales/leads'

/** The board reads one page of the largest size: an example's pipeline fits it. */
export const BOARD_PAGE_SIZE = 200

export function leadListQueryOptions(page = 1, pageSize = BOARD_PAGE_SIZE) {
  return queryOptions({
    queryKey: leadKeys.list(page, pageSize),
    queryFn: () =>
      api.get(`${BASE}?page=${page}&pageSize=${pageSize}`, { schema: leadListResponseSchema }),
  })
}

export function leadFunnelQueryOptions() {
  return queryOptions({
    queryKey: leadKeys.funnel(),
    queryFn: () => api.get(`${BASE}/funnel`, { schema: leadFunnelSchema }),
  })
}

export function leadQueryOptions(id: string) {
  return queryOptions({
    queryKey: leadKeys.detail(id),
    queryFn: () => api.get(`${BASE}/${id}`, { schema: leadDetailSchema }),
  })
}

export function leadActivityQueryOptions(id: string) {
  return queryOptions({
    queryKey: leadKeys.activity(id),
    queryFn: () => api.get(`${BASE}/${id}/activity`, { schema: leadActivityListSchema }),
  })
}

export const useLeadList = (page = 1, pageSize = BOARD_PAGE_SIZE) =>
  useQuery(leadListQueryOptions(page, pageSize))
export const useLeadFunnel = () => useQuery(leadFunnelQueryOptions())
export const useLead = (id: string) => useQuery(leadQueryOptions(id))
export const useLeadActivity = (id: string) => useQuery(leadActivityQueryOptions(id))

/**
 * The people a lead may be given to: the organisation's own members (`kind=staff`: never an outside
 * person with an `external` role), read from the kit's member list. A role that may not list members gets none, and the page offers "Assign to me" alone.
 */
export function useLeadOwners(enabled = true) {
  return useQuery({
    queryKey: leadKeys.owners(),
    queryFn: () =>
      api.get(`${listMembersRoute.path}?pageSize=200&kind=staff`, {
        schema: listMembersRoute.response,
      }),
    enabled,
    retry: false,
  })
}

const invalidateLeads = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: leadKeys.all })

export function useCreateLead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: z.input<typeof createLeadSchema>) =>
      api.post(BASE, body, { schema: leadSchema }),
    onSuccess: () => invalidateLeads(queryClient),
  })
}

/** What a move put aside, to put back if the save fails. */
interface MoveSnapshot {
  lists: [readonly unknown[], LeadListResponse | undefined][]
  funnel: LeadFunnel | undefined
  detail: LeadDetail | undefined
}

/**
 * The one write behind the board's drag, its "Move to…" menu and the lead page's form:
 * `PATCH /leads/:id`. A stage in the body moves the lead in the cache before the server answers.
 */
export function useUpdateLead() {
  const queryClient = useQueryClient()
  return useMutation<
    z.infer<typeof leadSchema>,
    Error,
    { id: string; changes: UpdateLead; from?: LeadStage },
    MoveSnapshot | undefined
  >({
    mutationFn: ({ id, changes }) => api.patch(`${BASE}/${id}`, changes, { schema: leadSchema }),
    onMutate: async ({ id, changes, from }) => {
      const to = changes.stage
      if (to === undefined) return undefined
      await queryClient.cancelQueries({ queryKey: leadKeys.all })
      const snapshot: MoveSnapshot = {
        lists: queryClient.getQueriesData<LeadListResponse>({ queryKey: leadKeys.lists() }),
        funnel: queryClient.getQueryData<LeadFunnel>(leadKeys.funnel()),
        detail: queryClient.getQueryData<LeadDetail>(leadKeys.detail(id)),
      }
      const before =
        from ??
        snapshot.detail?.stage ??
        snapshot.lists.flatMap(([, data]) => data?.items ?? []).find(l => l.id === id)?.stage
      queryClient.setQueriesData<LeadListResponse>({ queryKey: leadKeys.lists() }, data =>
        data ? { ...data, items: withLeadMoved(data.items, id, to) } : data
      )
      if (snapshot.funnel && before) {
        queryClient.setQueryData(leadKeys.funnel(), funnelWithMove(snapshot.funnel, before, to))
      }
      if (snapshot.detail) {
        queryClient.setQueryData(leadKeys.detail(id), { ...snapshot.detail, stage: to })
      }
      return snapshot
    },
    onError: (_error, { id }, snapshot) => {
      if (!snapshot) return
      for (const [key, data] of snapshot.lists) queryClient.setQueryData(key, data)
      queryClient.setQueryData(leadKeys.funnel(), snapshot.funnel)
      queryClient.setQueryData(leadKeys.detail(id), snapshot.detail)
    },
    onSettled: () => invalidateLeads(queryClient),
  })
}

/**
 * A move on the board, by drag or menu: the PATCH above with the lead's current stage, and the
 * sentence a screen reader hears once it is saved (a `role="status"` line, never a toast).
 */
export function useMoveLead() {
  const update = useUpdateLead()
  const [announcement, setAnnouncement] = useState('')
  const move = (lead: Pick<LeadListItem, 'id' | 'name' | 'stage'>, stage: LeadStage) => {
    setAnnouncement('')
    update.mutate(
      { id: lead.id, changes: { stage }, from: lead.stage },
      { onSuccess: () => setAnnouncement(`Moved ${lead.name} to ${LEAD_STAGE_LABELS[stage]}.`) }
    )
  }
  return { move, announcement }
}

export function useAssignLead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: AssignLead & { id: string }) =>
      api.post(`${BASE}/${id}/assign`, body, { schema: leadSchema }),
    onSettled: () => invalidateLeads(queryClient),
  })
}

export function useDeleteLead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`${BASE}/${id}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: leadKeys.detail(id) })
      return invalidateLeads(queryClient)
    },
  })
}

/** Start the qualify agent about one lead: the answer is the run to watch. */
export function useQualifyLead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`${BASE}/${id}/qualify`, {}, { schema: qualifyLeadStartedSchema }),
    onSuccess: (_data, id) => queryClient.invalidateQueries({ queryKey: leadKeys.activity(id) }),
  })
}
