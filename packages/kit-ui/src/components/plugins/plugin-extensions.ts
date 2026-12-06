/**
 * The UI half of the cross-unit registries (`UiPlugin.extensions`), mirroring
 * `ServerPlugin.extensions` and `extensions()` in `@rocketflare/kit-sdk/units`: every unit's entries under
 * a key, in unit order (the installed plugins in barrel order, then the app's domains). `unknown`
 * on purpose — the unit that OWNS the key narrows them with its own schema and refuses what does
 * not parse; the host never learns what an entry means.
 *
 * Pure over a unit list, plus the two hooks over the mounted assembly, `useUiExtensions(key)` and
 * `useUiExtensionSources(key)`: what a unit's page reads (`@rocketflare/kit-sdk/ui-kit`).
 */
import type { KitUiUnit } from '../../kit-ui'
import { useKitUi } from '../../kit-ui'

type ExtensionUnit = Pick<KitUiUnit, 'shared' | 'extensions'>

export function uiExtensionsOf(units: readonly ExtensionUnit[], key: string): readonly unknown[] {
  return units.flatMap(p => p.extensions?.[key] ?? [])
}

/** Which units contributed under a key — for the error message when one of them does not parse. */
export function uiExtensionSourcesOf(
  units: readonly ExtensionUnit[],
  key: string
): readonly string[] {
  return units.filter(p => (p.extensions?.[key]?.length ?? 0) > 0).map(p => p.shared.id)
}

/** Every unit's entries under `key`, from the mounted assembly. */
export function useUiExtensions(key: string): readonly unknown[] {
  return uiExtensionsOf(useKitUi().units, key)
}

/** Which units contributed under `key`, from the mounted assembly. */
export function useUiExtensionSources(key: string): readonly string[] {
  return uiExtensionSourcesOf(useKitUi().units, key)
}
