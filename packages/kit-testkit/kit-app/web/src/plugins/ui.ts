// The test kit's fixture app: a snapshot of the kit's `apps/web/src/plugins/ui.ts`. Do not edit: it is written from the kit's own file.
import type { AnyUiPlugin } from '@rocketflare/kit-sdk/plugin-types'

/** The fixture app installs no plugin. */
export const UI_PLUGINS = [] as const satisfies readonly AnyUiPlugin[]

export const uiPlugins: readonly AnyUiPlugin[] = UI_PLUGINS

export type { AnyUiPlugin, UiPlugin } from '@rocketflare/kit-sdk/plugin-types'
