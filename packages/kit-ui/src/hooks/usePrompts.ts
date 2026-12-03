/**
 * Prompt registry + tenant overrides: `GET /api/ai/prompts` lists every registry entry with
 * its override and effective text; `PUT /:key` sets an override, `DELETE /:key` reverts to the
 * default. Both mutations answer with the refreshed `PromptWithResolved`. Members `read Prompt`,
 * admins `manage`.
 */
import type { UpdatePromptRequest } from '@rocketflare/kit-contracts/ai/prompts'
import {
  clearPromptRoute,
  listPromptsRoute,
  updatePromptRoute,
} from '@rocketflare/kit-contracts/routes/ai'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

function promptsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.ai.prompts,
    queryFn: () => callRoute(listPromptsRoute, {}),
  })
}

export function usePrompts() {
  return useQuery(promptsQueryOptions())
}

export function useUpdatePrompt() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, ...body }: UpdatePromptRequest & { key: string }) =>
      callRoute(updatePromptRoute, { params: { key }, body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.prompts }),
  })
}

export function useClearPrompt() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (key: string) => callRoute(clearPromptRoute, { params: { key } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ai.prompts }),
  })
}
