/**
 * `/api/features` — the feature flags in effect for the caller's organisation (`route:features`).
 * The keys are the app's (every unit's flags), so the answer is built from its contracts slice.
 */
import type { KitContractsSlice } from '../registry/contracts'
import { defineRoute } from './contract'

/** `GET /api/features`: every flag the app declares, and whether it is on here. Any member. */
export const listFeaturesRoute = defineRoute({
  id: 'features.list',
  method: 'GET',
  path: '/api/features',
  response: ({ features }: KitContractsSlice<'features'>) =>
    features.effectiveFeaturesResponseSchema,
})
