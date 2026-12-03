/**
 * The unit inventory (`GET /api/agents/inventory`, admin+): every unit's agents, tools and public
 * functions, the autonomy tier each set computes to, `maxAutonomy`, egress and the trifecta, and
 * this organisation's autonomy limits. Mostly code, which changes only with a deploy: read once
 * per visit, never refetched on focus, and refetched after a limit is changed here.
 */
import type { AutonomyLimitScope, MaxAutonomy } from '@rocketflare/kit-contracts/ai/governance'
import {
  agentInventoryRoute,
  removeAutonomyLimitRoute,
  setAutonomyLimitRoute,
} from '@rocketflare/kit-contracts/routes/agents'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'

export function useUnitInventory(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agents.inventory,
    queryFn: () => callRoute(agentInventoryRoute, {}),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    enabled,
  })
}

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
        ? callRoute(setAutonomyLimitRoute, { params: { scope, key }, body: { maxAutonomy } })
        : (callRoute(removeAutonomyLimitRoute, { params: { scope, key } }) as Promise<unknown>),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.agents.inventory }),
  })
}
