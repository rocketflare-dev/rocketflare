/**
 * Every unit's UI half — the installed plugins, then the app's own domains — as ONE list, handed to
 * the UI assembly (`ui/kit.ts`), which gates each unit's doors with its domain and merges each
 * unit's query families; everything that renders a unit reads the assembly's list. The UI twin of
 * `units/server.ts`; it imports UI halves only, so it is safe in the main bundle exactly as the
 * plugin UI barrel is.
 */

import type { AnyUiPlugin, UiUnit } from '@rocketflare/kit-sdk/plugin-types'
import { APP_DOMAIN_UIS } from '../app-ui'
import { type UI_PLUGINS, uiPlugins } from '../plugins/ui'
import { liveList } from './live-list'

export type { UiUnit } from '@rocketflare/kit-sdk/plugin-types'

/**
 * A unit as the app installed it: every slot typed as `UiUnit` types it, and `queryKeys` exactly as
 * the unit declared it (or absent), so the assembly's merged `queryKeys` carries each family's own
 * type and nothing else — a `Record` here would let every root, declared or not, typecheck.
 */
type InstalledUiUnit<P> = P extends unknown
  ? Omit<UiUnit, 'queryKeys'> &
      (P extends { readonly queryKeys: infer Q }
        ? { readonly queryKeys: Q }
        : { readonly queryKeys?: undefined })
  : never

type InstalledUi = (typeof UI_PLUGINS)[number] | (typeof APP_DOMAIN_UIS)[number]

/**
 * Any one of this app's units, as installed. With no plugin and no domain installed the union is
 * `never`, and a list of `never` has no `routes` to read: the plain `UiUnit` stands in for it.
 */
export type AppUiUnit = [InstalledUi] extends [never] ? UiUnit : InstalledUiUnit<InstalledUi>

const wrapped = new WeakMap<AnyUiPlugin, UiUnit>()

/** A plugin as a unit: its id and kind beside its slots, one object per plugin. */
export function pluginUiUnit(plugin: AnyUiPlugin): UiUnit {
  let unit = wrapped.get(plugin)
  if (!unit) {
    unit = { ...plugin, id: plugin.shared.id, kind: 'plugin' }
    wrapped.set(plugin, unit)
  }
  return unit
}

/** Joined on every read, like `serverUnits` (`live-list.ts` says why). */
export const uiUnits = liveList(() => {
  const appDomainUis: readonly UiUnit[] = APP_DOMAIN_UIS
  return [...uiPlugins.map(pluginUiUnit), ...appDomainUis]
}) as readonly AppUiUnit[]
