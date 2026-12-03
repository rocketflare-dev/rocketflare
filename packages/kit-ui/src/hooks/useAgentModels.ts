/**
 * Per-agent model assignment: `GET /api/ai/agent-models` lists EVERY registry prompt key
 * with its assignment (if any) and what `resolveChat` would pick right now — computed server-side
 * by the same planner the runtime uses, so this page can never disagree with a run. `PUT /:key`
 * pins a chat `ai_configs` row and/or a model; `DELETE /:key` reverts to the default (absence is
 * the default — never a sentinel). Members `read AiConfig`; `manage AiConfig` writes.
 */
import type {
  AgentModelAssignment,
  UpsertAgentModelRequest,
} from '@rocketflare/kit-contracts/ai/agent-models'
import {
  deleteAgentModelRoute,
  listAgentModelsRoute,
  upsertAgentModelRoute,
} from '@rocketflare/kit-contracts/routes/ai'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

function agentModelsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.ai.agentModels,
    queryFn: () => callRoute(listAgentModelsRoute, {}),
  })
}

export function useAgentModels() {
  return useQuery(agentModelsQueryOptions())
}

/** Send only what is set — the request schema insists on at least one of the two. */
export function useUpsertAgentModel() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      promptKey,
      ...body
    }: UpsertAgentModelRequest & { promptKey: string }): Promise<AgentModelAssignment> =>
      callRoute(upsertAgentModelRoute, { params: { promptKey }, body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.agentModels }),
  })
}

export function useDeleteAgentModel() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (promptKey: string): Promise<unknown> =>
      callRoute(deleteAgentModelRoute, { params: { promptKey } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.agentModels }),
  })
}
