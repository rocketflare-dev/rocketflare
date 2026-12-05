/**
 * Does an installed plugin package fit a kit release? `kit:upgrade` asks this of every plugin the
 * app has installed, against the TARGET release, before it writes anything; a plugin that uses a
 * kit member the target removed or broke is an item in the upgrade's report until the plugin is
 * upgraded, fixed or removed. The upgrade never touches a plugin package's bytes, so this is the only way a kit
 * upgrade can break one.
 *
 * The comparison itself reads the plugin's recorded `uses` and their signature hashes (its
 * `plugin.json`) against the target release's API table of public kit members
 * (`packages/kit-tools/api.json` in that release). Where it cannot be made, `comparePluginWithKit`
 * answers `cannot-compare`, which the plan reports as a warning and never refuses on. The
 * function's shape is the contract: one plugin in, one verdict out.
 *
 * In the upgrader's hand-over closure: `node:` and relative imports only.
 */

import { compareWithApiTable, readApiTableState } from '../plugins/internal/api-table.mjs'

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
 * The verdict for one installed plugin against the kit release at `kit.dir` (`kit.version`): the
 * plugin's recorded uses and hashes compared with THAT release's API table. A member the release
 * removed or does not have is `removed`; one whose own signature differs from the recorded hash is
 * `breaking`; both make the plugin `incompatible`. A change only in a type a member reaches is not
 * listed: the plugin's own typecheck judges it once the plugin is upgraded. With no table in the
 * release, or no hashes recorded and nothing removed, the answer is `cannot-compare` and says why.
 * @param {InstalledPlugin} plugin
 * @param {{ version: string, dir: string }} kit
 * @returns {PluginFit}
 */
export function comparePluginWithKit(plugin, kit) {
  const { table, reason } = readApiTableState(kit.dir)
  if (!table) {
    return {
      status: 'cannot-compare',
      members: [],
      reason: `release ${kit.version}: ${reason}, so the kit members plugin ${plugin.id} uses cannot be compared`,
    }
  }
  const found = compareWithApiTable({ uses: plugin.uses, hashes: plugin.hashes }, table)
  const members = [
    ...found.removed.map(f => ({ member: f.key, change: /** @type {const} */ ('removed') })),
    ...found.changed.map(f => ({ member: f.key, change: /** @type {const} */ ('breaking') })),
  ]
  if (found.status === 'incompatible') {
    return {
      status: 'incompatible',
      members,
      reason: `${members.length} kit member(s) plugin ${plugin.id} uses are removed or changed in release ${kit.version}`,
    }
  }
  if (found.status === 'compatible') return { status: 'compatible', members: [], reason: null }
  return {
    status: 'cannot-compare',
    members: [],
    reason: `plugin ${plugin.id}: ${found.reason ?? 'its uses could not be compared'} (no member it names is missing from release ${kit.version}); \`pnpm plugin export ${plugin.id}\` records hashes`,
  }
}
