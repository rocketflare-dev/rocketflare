/**
 * `example-feature` — the reference plugin's UI entry.
 *
 * **This file ships in the MAIN bundle**, because `App.tsx` and `SideNav` import the barrel that
 * imports it, for every reader — including the ones who never open the plugin. So it wires things
 * up and nothing else: its page and nav come from `./routes.ts` (the UI half's mount, scaffold —
 * the page arrives there as `lazy(() => import(...))`), and the only host module it may import is
 * `@/plugins/api/ui-wiring` — the WIRING half of the UI kit, which is types, one helper and one
 * hook. The COMPONENTS half (`@/plugins/api/ui`) is deliberately unreachable from here; that is for
 * a lazy PAGE, which ships in its own chunk. `tests/config/plugins.test.ts` reads this file's
 * SOURCE (and the mount's) and enforces both rules — a statically imported page is the mistake it
 * exists to catch.
 */
import { exampleFeatureShared } from '@rocketflare/shared/plugins/example-feature/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { exampleFeatureQueryKeys } from './query-keys'
import { EXAMPLE_FEATURE_GUARD, exampleFeatureNav, exampleFeatureRoutes } from './routes'

/** The guard the route and the nav item share, for a settings tab or a test. */
export { EXAMPLE_FEATURE_GUARD }

export const exampleFeatureUi = {
  shared: exampleFeatureShared,
  routes: exampleFeatureRoutes,
  nav: exampleFeatureNav,
  queryKeys: exampleFeatureQueryKeys,
} satisfies UiPlugin<typeof exampleFeatureShared>
