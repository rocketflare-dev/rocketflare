/**
 * The unit inventory (`GET /api/agents/inventory`, admin+): every unit's agents, tools and public
 * functions, the autonomy tier each set computes to, `maxAutonomy`, egress and the trifecta, and
 * this organisation's autonomy limits. Mostly code, which changes only with a deploy: read once
 * per visit, never refetched on focus, and refetched after a limit is changed here.
 */
import {
  type AutonomyLimitScope,
  autonomyLimitSchema,
  type MaxAutonomy,
  unitInventoryResponseSchema,
} from '@rocketflare/shared/ai/governance'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/ui/lib/api-client'
import { queryKeys } from '@/ui/lib/query-keys'

export function useUnitInventory(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agents.inventory,
    queryFn: () => api.get('/api/agents/inventory', { schema: unitInventoryResponseSchema }),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    enabled,
  })
}

const limitPath = (scope: AutonomyLimitScope, key: string) =>
  `/api/agents/autonomy-limits/${scope}/${encodeURIComponent(key)}`

/**
 * Set, replace or (with `maxAutonomy: null`) remove this organisation's autonomy limit on one
 * agent or one unit. The inventory carries the limits, so it is what is refetched.
 */
export function useSetAutonomyLimit() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      scope,
      key,
      maxAutonomy,
    }: {
      scope: AutonomyLimitScope
      key: string
      maxAutonomy: MaxAutonomy | null
    }) =>
      maxAutonomy
        ? api.put(limitPath(scope, key), { maxAutonomy }, { schema: autonomyLimitSchema })
        : api.delete(limitPath(scope, key)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.agents.inventory }),
  })
}
