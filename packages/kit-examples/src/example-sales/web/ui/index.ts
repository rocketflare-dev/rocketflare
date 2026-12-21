/**
 * `example-sales`' UI half: two lazy pages (the pipeline board at `/example-sales`, one lead at
 * `/example-sales/:id`) and their nav group, behind the domain's flag. The group shows the
 * `action` nav seam as data: `New lead`, drawn first as a quiet row like any item, opens the
 * board with its form, above the board's own entry.
 * And a section on `example-hr`'s leave requests (`sections`), which `dependsOn` allows (here and
 * in the server half), and the chat card its leads tool makes of one lead (`chatCards`).
 */
import { BriefcaseIcon, PlusIcon } from '@heroicons/react/24/outline'
import {
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_ID,
  EXAMPLE_SALES_LEAD_CARD,
  exampleSalesShared,
} from '@rocketflare/kit-examples/example-sales/shared'
import { defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { lazy } from 'react'
import { exampleSalesQueryKeys } from './query-keys'

const LeaveLeadsSection = lazy(() => import('./sections/LeaveLeadsSection'))
const LeadCard = lazy(() => import('./cards/LeadCard'))

export const EXAMPLE_SALES_GUARD: NavGuard = { feature: EXAMPLE_SALES_FLAG }

export const exampleSalesUi = defineDomainUi({
  id: EXAMPLE_SALES_ID,
  shared: exampleSalesShared,
  // The slots its sections fill: a subset of the server half's dependsOn (`createKitUi` holds it).
  dependsOn: ['example-hr'],
  routes: [
    { path: '/example-sales', load: () => import('./pages/LeadsPage'), guard: EXAMPLE_SALES_GUARD },
    {
      path: '/example-sales/:id',
      load: () => import('./pages/LeadPage'),
      guard: EXAMPLE_SALES_GUARD,
    },
  ],
  nav: [
    {
      label: 'Sales',
      action: {
        label: 'New lead',
        icon: PlusIcon,
        to: '/example-sales?new=1',
        guard: EXAMPLE_SALES_GUARD,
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
