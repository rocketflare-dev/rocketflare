// The test kit's fixture app: a snapshot of the kit's `apps/web/src/plugins/server.ts`. Do not edit: it is written from the kit's own file.
import type { AnyServerPlugin } from '@rocketflare/kit-sdk/plugin-types'

/** The fixture app installs no plugin: a test installs its fixtures (`withServerPlugins`). */
export const SERVER_PLUGINS = [] as const satisfies readonly AnyServerPlugin[]

export const serverPlugins: readonly AnyServerPlugin[] = SERVER_PLUGINS

export type { AnyServerPlugin, ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
