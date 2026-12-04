/**
 * `example-hr`'s UI half: one lazy page and its nav item, behind the domain's flag. Listed in
 * `apps/web/src/app-ui.ts`. Like a plugin's UI entry it ships in the main bundle, so it imports
 * only the wiring half of the UI kit and its page arrives as `lazy(...)`.
 *
 * It also shows three nav seams as data: a section heading over both example domains' groups, a
 * live count on its own item (`navBadges`: the kit fetches it, the leave nudge refreshes it), and
 * a link in the account menu (`userMenu`).
 */
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import { defineDomainUi, type NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import {
  EXAMPLE_HR_FLAG,
  EXAMPLE_HR_ID,
  EXAMPLE_HR_LEAVE_ENTITY,
  exampleHrShared,
} from '@rocketflare/shared/example-hr/index'
import { lazy } from 'react'
import { exampleHrQueryKeys } from './query-keys'

const LeavePage = lazy(() => import('./pages/LeavePage'))

export const EXAMPLE_HR_GUARD: NavGuard = { feature: EXAMPLE_HR_FLAG }

/** The nav badge key: the unit's id, then its own name. */
const PENDING_BADGE = 'example-hr:pending-leave'

export const exampleHrUi = defineDomainUi({
  id: EXAMPLE_HR_ID,
  shared: exampleHrShared,
  routes: [{ path: '/example-hr', Component: LeavePage, guard: EXAMPLE_HR_GUARD }],
  nav: [
    {
      section: 'Examples',
      items: [
        {
          to: '/example-hr',
          label: 'Leave',
          icon: CalendarDaysIcon,
          guard: EXAMPLE_HR_GUARD,
          badgeKey: PENDING_BADGE,
          badgeTone: 'accent',
        },
      ],
    },
  ],
  navBadges: {
    // Requests waiting for a decision: one row asked for, `pagination.total` read.
    [PENDING_BADGE]: {
      queryKey: [EXAMPLE_HR_LEAVE_ENTITY, 'pending-count'],
      path: '/api/example-hr/leave-requests?status=pending&pageSize=1',
      guard: EXAMPLE_HR_GUARD,
    },
  },
  userMenu: [
    { to: '/example-hr', label: 'My leave', icon: CalendarDaysIcon, guard: EXAMPLE_HR_GUARD },
  ],
  queryKeys: exampleHrQueryKeys,
})
