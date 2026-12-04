/**
 * `example-feature` — the reference plugin's ENGINE, UI half: what the plugin is in the browser
 * apart from its pages (its query-key families; a plugin with them also its agent forms, its
 * header items that render an engine component, its UI extensions).
 *
 * **It ships in the MAIN bundle**, because the scaffold's `../ui.ts` (the UI assembly, which the
 * UI barrel imports) imports it statically, for every reader — including the ones who never open
 * the plugin. So it wires things up and nothing else, and the only host module it may import is
 * `@rocketflare/kit-sdk/ui-wiring` (or its old path, `@/plugins/api/ui-wiring`) — the WIRING half
 * of the UI kit, which is types, two helpers and one hook. The COMPONENTS half is for a lazy PAGE,
 * which ships in its own chunk. `tests/config/plugins.test.ts` reads this file's SOURCE (and the
 * assembly's) and enforces both rules.
 *
 * It names no page and no nav item: those are scaffold, attached by `../ui.ts` with `withPages`.
 * It is named `engine.ts` rather than `index.ts` while the engine and the scaffold share this
 * folder, because `./ui` must name one file: the assembly.
 */
import { exampleFeatureShared } from '@rocketflare/shared/plugins/example-feature/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { exampleFeatureQueryKeys } from './query-keys'

export const exampleFeatureUiEngine = {
  shared: exampleFeatureShared,
  queryKeys: exampleFeatureQueryKeys,
} satisfies Omit<UiPlugin<typeof exampleFeatureShared>, 'routes'>
