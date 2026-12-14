/**
 * Hand-written types for `kit-names.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */

export const LEDGER_DIR: string
export const OLD_LEDGER_DIR: string
/** The ledger folder of the tree at `root` (the current one, or a pre-1.6 tree's), or null. */
export function ledgerDirOf(root: string): string | null

export interface KitNames {
  /** Every public name of the kit, by entry (`@rocketflare/<package>/<subpath>`). */
  names: Map<string, Set<string>>
  /** The deprecated ones, keyed `<entry>#<name>`. */
  deprecated: Map<string, { use?: string | null }>
}

export function readKitNames(repoRoot: string): KitNames | null
export function entryOfLedgerKey(key: string): { specifier: string } | null
export function isKitEntry(entry: string): boolean
export function missingKitNames(
  uses: Record<string, readonly string[]> | null | undefined,
  kit: KitNames | null
): { entry: string; symbol: string }[]
export function deprecatedKitNames(
  uses: Record<string, readonly string[]> | null | undefined,
  kit: KitNames | null
): { entry: string; symbol: string; use: string | null }[]
export function missingLine(m: { entry: string; symbol: string }): string
export function deprecatedLine(d: { entry: string; symbol: string; use: string | null }): string
