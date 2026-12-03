/**
 * The fixture registry's ONE unit: a fake `orders` plugin declaring one of everything the kit's
 * builders read. Like any unit's contract literal, it mentions no type derived from the registry —
 * the tuple would refer to itself.
 */
import { z } from 'zod'
import { defineRoles } from '../../src/registry/roles'
import type { ContractUnit } from '../../src/registry/units'

/** The fixture app's added role, declared as an app declares one. */
export const FIXTURE_ROLES = defineRoles({
  auditor: { label: 'Auditor', rank: 150, like: 'member' },
})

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
