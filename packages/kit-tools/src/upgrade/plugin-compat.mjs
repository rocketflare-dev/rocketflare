/**
 * Does an installed plugin package fit a kit release? `kit:upgrade` asks this of every plugin the
 * app has installed, against the TARGET release, before it writes anything. Nothing here refuses
 * (decision 11 of the 1.0 plan): a plugin whose `kit` range does not admit the target, or that
 * imports a name the target's public API lacks, is an item in the upgrade's report until the
 * plugin is upgraded, fixed or removed, and the gate's typecheck is the proof. The upgrade never
 * touches a plugin package's bytes, so this is the only way a kit upgrade can break one.
 *
 * By name only, over the target release's ledger (`packages/kit-tools/ledger/` in that release,
 * `docs/ledger/` before 1.6.0): a plugin
 * records no signature hashes (decision 10). The function's shape is the contract: one plugin in,
 * one verdict out. In the upgrader's hand-over closure: `node:` and relative imports only.
 */

import { missingKitNames, readKitNames } from '../plugins/internal/kit-names.mjs'
import { kitRangeAdmits, kitRangeProblem } from '../plugins/internal/plugin-lib.mjs'

/** The three verdicts, in the order the report lists them. */
export const PLUGIN_FIT = Object.freeze(['compatible', 'incompatible', 'cannot-compare'])

/**
 * @typedef {{
 *   id: string,
 *   package: string,
 *   version: string | null,
 *   uses: Record<string, unknown> | null,
 *   kit: string | null,
 * }} InstalledPlugin
 *   One installed plugin as its package records it: `id` (`orders`), `package` (`plugin-orders`),
 *   its version, and from its `plugin.json` the kit names it uses and the kit range it declares
 *   (null where the manifest has none).
 */

/**
 * @typedef {{
 *   status: 'compatible' | 'incompatible' | 'cannot-compare',
 *   members: { member: string, change: 'removed' | 'outside-range' }[],
 *   reason: string | null,
 * }} PluginFit
 *   `members` names each used name the target does not have (`removed`), and the plugin's range
 *   when the target is outside it (`outside-range`); `reason` says why the comparison could not be
 *   made, or summarises it.
 */

/**
 * The verdict for one installed plugin against the kit release at `kit.dir` (`kit.version`).
 * @param {InstalledPlugin} plugin
 * @param {{ version: string, dir: string }} kit
 * @returns {PluginFit}
 */
export function comparePluginWithKit(plugin, kit) {
  const members = []
  const reasons = []
  if (
    plugin.kit &&
    kitRangeProblem(plugin.kit) === null &&
    !kitRangeAdmits(plugin.kit, kit.version)
  ) {
    members.push({ member: `kit ${plugin.kit}`, change: /** @type {const} */ ('outside-range') })
    reasons.push(`release ${kit.version} is outside plugin ${plugin.id}'s range ${plugin.kit}`)
  }
  const names = readKitNames(kit.dir)
  if (!names) {
    if (members.length > 0) return { status: 'incompatible', members, reason: reasons.join('; ') }
    return {
      status: 'cannot-compare',
      members: [],
      reason: `release ${kit.version} ships no ledger, so the kit names plugin ${plugin.id} uses cannot be compared`,
    }
  }
  const missing = missingKitNames(
    /** @type {Record<string, string[]> | null} */ (plugin.uses),
    names
  )
  for (const m of missing) {
    members.push({ member: `${m.entry}#${m.symbol}`, change: /** @type {const} */ ('removed') })
  }
  if (missing.length > 0)
    reasons.push(
      `${missing.length} kit name(s) plugin ${plugin.id} uses are not in release ${kit.version}'s public API`
    )
  if (members.length > 0) return { status: 'incompatible', members, reason: reasons.join('; ') }
  if (!plugin.kit) {
    return {
      status: 'cannot-compare',
      members: [],
      reason: `plugin ${plugin.id} declares no "kit" range (every name it uses is in release ${kit.version})`,
    }
  }
  return { status: 'compatible', members: [], reason: null }
}
