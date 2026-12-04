/**
 * Does an installed plugin package fit a kit release? `kit:upgrade` asks this of every plugin the
 * app has installed, against the TARGET release, before it writes anything; a plugin that uses a
 * kit member the target removed or broke refuses `--apply` until the plugin is upgraded, ejected
 * or removed. The upgrade never touches a plugin package's bytes, so this is the only way a kit
 * upgrade can break one.
 *
 * The comparison itself reads the plugin's recorded `uses` and their signature hashes (its
 * `plugin.json`) against the target release's API table of public kit members. Until that table
 * exists, `comparePluginWithKit` answers `cannot-compare`, which the plan reports as a warning and
 * never refuses on. The function's shape is the contract: one plugin in, one verdict out.
 *
 * In the upgrader's hand-over closure: `node:` and relative imports only.
 */

/** The three verdicts, in the order the report lists them. */
export const PLUGIN_FIT = Object.freeze(['compatible', 'incompatible', 'cannot-compare'])

/**
 * @typedef {{
 *   id: string,
 *   package: string,
 *   version: string | null,
 *   uses: Record<string, unknown> | null,
 *   hashes: Record<string, string> | null,
 *   hashesFrom: string | null,
 * }} InstalledPlugin
 *   One installed plugin as its package records it: `id` (`orders`), `package` (`plugin-orders`),
 *   its version, and from its `plugin.json` the kit members it uses, their signature hashes and
 *   the kit version those hashes were taken from (null where the manifest has none).
 */

/**
 * @typedef {{
 *   status: 'compatible' | 'incompatible' | 'cannot-compare',
 *   members: { member: string, change: 'removed' | 'breaking' | 'changed' }[],
 *   reason: string | null,
 * }} PluginFit
 *   `members` names each used member the target removed (`removed`), changed incompatibly
 *   (`breaking`) or changed without a note row classing it (`changed`, a warning); `reason` says
 *   why the comparison could not be made, or summarises it.
 */

/**
 * The verdict for one installed plugin against the kit release at `kit.dir` (`kit.version`).
 * Stub: there is no API table to compare with yet, so every plugin is `cannot-compare`.
 * @param {InstalledPlugin} plugin
 * @param {{ version: string, dir: string }} kit
 * @returns {PluginFit}
 */
export function comparePluginWithKit(plugin, kit) {
  return {
    status: 'cannot-compare',
    members: [],
    reason: `release ${kit.version} carries no API table, so the kit members plugin ${plugin.id} uses cannot be compared by signature hash`,
  }
}
