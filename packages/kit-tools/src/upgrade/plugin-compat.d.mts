/** Hand-written types for `plugin-compat.mjs` (the workspace has no `allowJs`). */

export const PLUGIN_FIT: readonly ['compatible', 'incompatible', 'cannot-compare']

/** One installed plugin as its package records it. */
export interface InstalledPlugin {
  /** `orders` */
  id: string
  /** `plugin-orders` */
  package: string
  version: string | null
  /** `plugin.json` `uses`: the kit names it imports, keyed by package subpath. */
  uses: Record<string, unknown> | null
  /** `plugin.json` `kit`: the kit releases it builds on, an npm range (`>=1.0.0 <2`). */
  kit: string | null
}

export interface PluginFit {
  status: 'compatible' | 'incompatible' | 'cannot-compare'
  members: { member: string; change: 'removed' | 'outside-range' }[]
  reason: string | null
}

export function comparePluginWithKit(
  plugin: InstalledPlugin,
  kit: { version: string; dir: string }
): PluginFit
