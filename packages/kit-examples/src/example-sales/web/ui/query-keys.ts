import { EXAMPLE_SALES_LEADS_ENTITY } from '@rocketflare/kit-examples/example-sales/shared'

/**
 * Every leads query sits under one root, the realtime entity the server nudges on every change
 * (`entity.changed { entity: 'example-sales:leads' }`): a nudge refreshes the board, the funnel,
 * an open lead and its history at once, in every tab of the organisation.
 */
export const leadKeys = {
  all: [EXAMPLE_SALES_LEADS_ENTITY] as const,
  lists: () => [EXAMPLE_SALES_LEADS_ENTITY, 'list'] as const,
  list: (page: number, pageSize: number) =>
    [EXAMPLE_SALES_LEADS_ENTITY, 'list', page, pageSize] as const,
  funnel: () => [EXAMPLE_SALES_LEADS_ENTITY, 'funnel'] as const,
  detail: (id: string) => [EXAMPLE_SALES_LEADS_ENTITY, 'detail', id] as const,
  activity: (id: string) => [EXAMPLE_SALES_LEADS_ENTITY, 'activity', id] as const,
  /** The members a lead may be given to (the kit's member list, read for the owner picker). */
  owners: () => [EXAMPLE_SALES_LEADS_ENTITY, 'owners'] as const,
}

export const exampleSalesQueryKeys = { [EXAMPLE_SALES_LEADS_ENTITY]: leadKeys } as const
