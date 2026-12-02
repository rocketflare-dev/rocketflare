/**
 * The UI half's MOUNT (`plugin.json` `scaffold.mounts.ui`): the page's route and the nav item, the
 * one file through which the plugin's engine (`./index.ts`, the `UiPlugin`) reaches its page. The
 * page is scaffold — the example an app rewrites — so the boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically),
 * so the same rule holds here: wiring only, the page arrives as `lazy(() => import(...))`, and the
 * only host module it may import is `@/plugins/api/ui-wiring`.
 *
 * The route's guard and the nav item's guard are the SAME object, so a link can never point at a
 * page its reader cannot open. It is `{ feature }`, never `{ action: 'access', subject:
 * 'Feature:example-feature' }`: a global admin's `manage all` satisfies the CASL form, which would
 * show them a nav item whose routes the server 404s.
 */
import { SparklesIcon } from '@heroicons/react/24/outline'
import { EXAMPLE_FEATURE_FLAG } from '@rocketflare/shared/plugins/example-feature/index'
import { lazy } from 'react'
import type { NavGuard } from '@/plugins/api/ui-wiring'

const ExampleFeaturePage = lazy(() => import('./pages/ExampleFeaturePage'))

/** One const for the nav item, the route and (in a real feature) any settings tab. */
export const EXAMPLE_FEATURE_GUARD: NavGuard = { feature: EXAMPLE_FEATURE_FLAG }

export const exampleFeatureRoutes = [
  { path: '/example-feature', Component: ExampleFeaturePage, guard: EXAMPLE_FEATURE_GUARD },
]

// No `before`, so it lands above the core "Organisation" group — where an app's own features go.
export const exampleFeatureNav = [
  {
    items: [
      {
        to: '/example-feature',
        label: 'Example feature',
        icon: SparklesIcon,
        guard: EXAMPLE_FEATURE_GUARD,
      },
    ],
  },
]
