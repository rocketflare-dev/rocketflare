/**
 * The unit inventory (`GET /api/agents/inventory`, admin+): every unit's agents and tools, the
 * autonomy tier each set computes to, `maxAutonomy`, egress and the trifecta. Code, not tenant
 * data, so it changes only with a deploy: read once per visit, never refetched on focus.
 */
import { unitInventoryResponseSchema } from '@rocketflare/shared/ai/governance'
import { useQuery } from '@tanstack/react-query'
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
