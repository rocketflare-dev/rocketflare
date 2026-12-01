/**
 * The fixture registry's ONE unit: a fake `orders` plugin declaring one of everything the kit's
 * builders read. Like any unit's contract literal, it mentions no type derived from the registry —
 * the tuple would refer to itself.
 */
import { z } from 'zod'
import type { ContractUnit } from '../../src/kit/units'

export const ordersUnit = {
  id: 'orders',
  agentKeys: ['orders-reconcile'],
  jobs: [
    z.object({
      type: z.literal('orders.sync'),
      payload: z.object({ tenantId: z.string().uuid(), orderId: z.string() }),
    }),
  ],
  subjects: ['Order'],
  features: {
    'orders-beta': {
      label: 'Orders beta',
      description: 'The fixture flag.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    },
  },
  realtimeRoots: ['orders'],
} as const satisfies ContractUnit

export const FIXTURE_UNITS = [ordersUnit] as const
