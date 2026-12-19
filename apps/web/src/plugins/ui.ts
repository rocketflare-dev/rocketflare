/**
 * The UI plugin barrel — ONE line per installed plugin, written by
 * `pnpm plugin add|remove`, never by hand:
 *
 *     import { approvalsUi } from './approvals/ui'
 *     export const UI_PLUGINS = [approvalsUi] as const satisfies readonly AnyUiPlugin[]
 *
 * Read by `units/ui.ts` (`uiUnits`: these, then the app's domains), which the app's UI assembly
 * (`ui/kit.ts`) gates and hands to the shell — routes, nav groups, tabs — and whose query families
 * it merges into `kitUi.queryKeys`.
 *
 * A plugin's pages arrive as `load: () => import(...)` or `lazy(() => import(...))`, so importing
 * this barrel from the eager shell costs the loader and nothing else — `packages/kit-testkit/checks/config/plugins.test.ts` checks the source
 * of every plugin `ui.ts` for exactly that.
 */

import type { AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'
import { exampleFeatureUi } from './example-feature/ui'

export const UI_PLUGINS = [exampleFeatureUi] as const satisfies readonly AnyUiPlugin[]

/** The barrel as a plain list. Iterate this; `UI_PLUGINS` is for type derivation. */
export const uiPlugins: readonly AnyUiPlugin[] = UI_PLUGINS

export type { AnyUiPlugin, UiPlugin } from '@rocketflare/kit-sdk/plugin-types'
