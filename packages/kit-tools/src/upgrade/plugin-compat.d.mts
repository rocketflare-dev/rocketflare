/** Hand-written types for `plugin-compat.mjs` (the workspace has no `allowJs`). */

export const PLUGIN_FIT: readonly ['compatible', 'incompatible', 'cannot-compare']

/** One installed plugin as its package records it. */
export interface InstalledPlugin {
  /** `orders` */
  id: string
  /** `plugin-orders` */
  package: string
  version: string | null
  /** `plugin.json` `uses`: the kit members it imports, keyed by package subpath and name. */
  uses: Record<string, unknown> | null
  /** `plugin.json` `hashes`: the same keys with their signature hashes. */
  hashes: Record<string, string> | null
  /** `plugin.json` `hashesFrom`: the kit version the hashes were taken from. */
  hashesFrom: string | null
}

export interface PluginFit {
  status: 'compatible' | 'incompatible' | 'cannot-compare'
  members: { member: string; change: 'removed' | 'breaking' | 'changed' }[]
  reason: string | null
}

export function comparePluginWithKit(
  plugin: InstalledPlugin,
  kit: { version: string; dir: string }
): PluginFit
