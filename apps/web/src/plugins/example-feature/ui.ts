/**
 * `example-feature` — the reference plugin's UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`):
 * the page's route and the nav item, attached to the engine's UI half (`@rocketflare/plugin-example-feature/ui`) with
 * `withPages`. The UI barrel imports this file, not the engine. It is scaffold — the example an
 * app rewrites — and the engine never imports it back.
 *
 * **It ships in the MAIN bundle**, so the same rule holds here as for the engine's half: wiring
 * only, the page arrives as `load: () => import(...)`, and the only host module it may import is
 * `@rocketflare/kit-sdk/ui-wiring`.
 *
 * The route's guard and the nav item's guard are the SAME object, so a link can never point at a
 * page its reader cannot open. It is `{ feature }`, never `{ action: 'access', subject:
 * 'Feature:example-feature' }`: a global admin's `manage all` satisfies the CASL form, which would
 * show them a nav item whose routes the server 404s.
 */
import { SparklesIcon } from '@heroicons/react/24/outline'
import { type NavGuard, withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { EXAMPLE_FEATURE_FLAG } from '@rocketflare/plugin-example-feature/contracts'
import { exampleFeatureUiEngine } from '@rocketflare/plugin-example-feature/ui'

/** One const for the nav item, the route and (in a real feature) any settings tab. */
export const EXAMPLE_FEATURE_GUARD: NavGuard = { feature: EXAMPLE_FEATURE_FLAG }

export const exampleFeatureUi = withPages(exampleFeatureUiEngine, {
  routes: [
    {
      path: '/example-feature',
      // A loader, not a `lazy()`: the host preloads the page on a deep link and on the nav link's hover.
      load: () => import('./ui/pages/ExampleFeaturePage'),
      guard: EXAMPLE_FEATURE_GUARD,
    },
  ],
  // No `before`, so it lands above the core "Organisation" group — where an app's own features go.
  nav: [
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
  ],
})
