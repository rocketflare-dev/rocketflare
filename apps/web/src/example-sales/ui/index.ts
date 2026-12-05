/**
 * `example-sales`' UI half: one lazy page and its nav group, behind the domain's flag. The group
 * shows two nav seams as data: a primary action (`New lead`) and rows from data (the latest
 * leads, one nav item each, refreshed by the leads nudge, with an empty line and a "more" link).
 * And a section on `example-hr`'s leave requests (`sections`), which `dependsOn` allows (here and
 * in the server half), and the
 * chat card its leads tool makes of one lead (`chatCards`).
 */
import { BriefcaseIcon, PlusIcon, UserIcon } from '@heroicons/react/24/outline'
import { defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import {
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_ID,
  EXAMPLE_SALES_LEAD_CARD,
  EXAMPLE_SALES_LEADS_ENTITY,
  exampleSalesShared,
  leadListResponseSchema,
} from '@rocketflare/shared/example-sales/index'
import { lazy } from 'react'
import { exampleSalesQueryKeys } from './query-keys'

const LeadsPage = lazy(() => import('./pages/LeadsPage'))
const LeaveLeadsSection = lazy(() => import('./sections/LeaveLeadsSection'))
const LeadCard = lazy(() => import('./cards/LeadCard'))

export const EXAMPLE_SALES_GUARD: NavGuard = { feature: EXAMPLE_SALES_FLAG }

export const exampleSalesUi = defineDomainUi({
  id: EXAMPLE_SALES_ID,
  shared: exampleSalesShared,
  // The slots its sections fill: a subset of the server half's dependsOn (`createKitUi` holds it).
  dependsOn: ['example-hr'],
  routes: [{ path: '/example-sales', Component: LeadsPage, guard: EXAMPLE_SALES_GUARD }],
  nav: [
    {
      label: 'Sales',
      action: {
        label: 'New lead',
        icon: PlusIcon,
        to: '/example-sales?new=1',
        guard: EXAMPLE_SALES_GUARD,
      },
      rows: {
        queryKey: [EXAMPLE_SALES_LEADS_ENTITY, 'nav'],
        path: '/api/example-sales/leads?page=1&pageSize=6',
        select: body =>
          leadListResponseSchema
            .parse(body)
            .items.map(lead => ({ to: `/example-sales?lead=${lead.id}`, label: lead.name })),
        icon: UserIcon,
        guard: EXAMPLE_SALES_GUARD,
        max: 5,
        empty: 'No leads yet',
        more: { to: '/example-sales', label: 'All leads' },
      },
      items: [
        { to: '/example-sales', label: 'Leads', icon: BriefcaseIcon, guard: EXAMPLE_SALES_GUARD },
      ],
    },
  ],
  // A section on example-hr's leave requests: a slot of a domain this one depends on.
  sections: [
    {
      id: 'leave-leads',
      slot: 'example-hr.leave-request',
      Component: LeaveLeadsSection,
      guard: EXAMPLE_SALES_GUARD,
    },
  ],
  // The chat card its leads tool makes of one lead (`Tool.cards`), by the card's name.
  chatCards: { [EXAMPLE_SALES_LEAD_CARD]: LeadCard },
  queryKeys: exampleSalesQueryKeys,
})
