/**
 * Tenant AI providers: `GET /api/ai/config` (sanitised rows — `hasCredential`, never a
 * key), `GET /providers` (the static catalog the form is built from), `GET /readiness` (what
 * chat/embeddings WOULD resolve to), `POST /` upsert on (scope, label), `POST /test` (saved row
 * or inline candidate) and `DELETE /:id`. Members hold `read AiConfig`, admins `manage`.
 *
 * Each request is built from its contract (`@rocketflare/shared/routes/ai`). The providers catalog's
 * schemas are re-exported from `@rocketflare/shared/ai/config`, where they now live.
 */
import type {
  AiConfig,
  AiProviderInfo,
  AiScope,
  TestAiConfigRequest,
  UpsertAiConfigRequest,
} from '@rocketflare/shared/ai/config'
import {
  aiReadinessRoute,
  chatReadinessRoute,
  deleteAiConfigRoute,
  listAiConfigsRoute,
  listAiProvidersRoute,
  testAiConfigRoute,
  upsertAiConfigRoute,
} from '@rocketflare/shared/routes/ai'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/ui/lib/query-keys'
import { callRoute } from '@/ui/lib/route-call'

export {
  type AiProviderInfo,
  type AiProvidersResponse,
  aiProviderInfoSchema,
  aiProvidersResponseSchema,
} from '@rocketflare/shared/ai/config'

export function aiConfigsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.ai.configs,
    queryFn: () => callRoute(listAiConfigsRoute, {}),
  })
}

export function aiProvidersQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.ai.providers,
    queryFn: () => callRoute(listAiProvidersRoute, {}),
    // The catalog is code: it changes with a deploy, not with a click.
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function aiReadinessQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.ai.readiness,
    queryFn: () => callRoute(aiReadinessRoute, {}),
  })
}

export function useAiConfigs() {
  return useQuery(aiConfigsQueryOptions())
}

export function useAiProviders() {
  return useQuery(aiProvidersQueryOptions())
}

export function useAiReadiness() {
  return useQuery(aiReadinessQueryOptions())
}

/** Whether chat can answer here: anyone who may start a conversation asks it. */
export function useChatReadiness() {
  return useQuery({
    queryKey: queryKeys.ai.chatReadiness,
    queryFn: () => callRoute(chatReadinessRoute, {}),
  })
}

/** Providers an adapter exists for in `scope` — the only ones the form may offer. */
export function providersForScope(
  providers: readonly AiProviderInfo[] | undefined,
  scope: AiScope
): AiProviderInfo[] {
  return (providers ?? []).filter(p => p.scopes.includes(scope))
}

/** Rows of one scope, default first then by label (the server orders by scope, label). */
export function configsForScope(configs: readonly AiConfig[] | undefined, scope: AiScope) {
  return (configs ?? [])
    .filter(c => c.scope === scope)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.label.localeCompare(b.label))
}

function invalidateAi(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.ai.configs }),
    queryClient.invalidateQueries({ queryKey: queryKeys.ai.readiness }),
  ])
}

/** Upsert on (scope, label). Omit `apiKey` to keep the stored credential. */
export function useUpsertAiConfig() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpsertAiConfigRequest) => callRoute(upsertAiConfigRoute, { body }),
    onSuccess: () => invalidateAi(queryClient),
  })
}

export function useDeleteAiConfig() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> =>
      callRoute(deleteAiConfigRoute, { params: { id } }),
    onSuccess: () => invalidateAi(queryClient),
  })
}

/**
 * Spend one tiny request at the provider. A saved row (`{ configId }`) or an inline candidate
 * the admin has not saved yet. The verdict (`ok`, `latencyMs`, `error`) is the response body —
 * a transport failure (403, 429 rate limit, server down) is NOT a verdict and stays a toast.
 */
export function useTestAiConfig() {
  return useMutation({
    mutationFn: (body: TestAiConfigRequest) => callRoute(testAiConfigRoute, { body }),
  })
}
