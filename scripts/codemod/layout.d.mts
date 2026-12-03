/**
 * Hand-written types for `layout.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/codemod-layout.test.ts` typechecks against this.
 */

import type { PackageLayout, Tier } from '../lib/kit-layout.mjs'

export type { LayoutRule, PackageLayout, Tier } from '../lib/kit-layout.mjs'
export {
  FOLDER_LIMIT,
  LAYOUT,
  LAYOUT_PACKAGES,
  layoutDestination,
  layoutRule,
  layoutSubpath,
  STANDARD_ROOT_FILES,
} from '../lib/kit-layout.mjs'

/** The folder-prefix roots the nine packages were placed by before the layout. */
export const PREFIX_ROOTS: Readonly<Record<string, readonly (readonly [string, string])[]>>
/** The subpath a file of the nine had before the layout, or null. */
export function subpathBeforeLayout(id: string, file: string): string | null

export interface PlannedFile {
  pkg: string
  file: string
  tier: Tier
  lines?: number
}
export interface PlacedFile extends PlannedFile {
  dest: string
  subpath: string
  rule: { index: number; from: string; to: string; reason?: string }
}

export function folderOf(dest: string): string
export function areaOf(dest: string): string
export function placeAll(
  files: readonly PlannedFile[],
  layout?: Readonly<Record<string, PackageLayout>>
): { placed: PlacedFile[]; problems: string[] }
export function folderSizes(placed: readonly PlacedFile[]): Map<string, Map<string, number>>
export function folderMeasures(
  placed: readonly PlacedFile[]
): Map<string, Map<string, { level: number; subtree: number }>>
export function unexplainedSizes(
  placed: readonly PlacedFile[],
  layout?: Readonly<Record<string, PackageLayout>>
): string[]
export function areaGraph(
  placed: readonly PlacedFile[],
  fileEdges: readonly { from: string; to: string }[]
): Map<string, Map<string, number>>
export function renderTree(
  placed: readonly PlacedFile[],
  options: { before: (p: PlacedFile) => string | null; layout?: Readonly<Record<string, PackageLayout>> }
): string
/** The in-place table `kit-files.mjs` reads, from the placements. */
export function inPlaceTable(placed: readonly PlacedFile[]): {
  generatedBy: string
  packages: Record<string, Record<string, string>>
}
export function plannedFiles(
  root: string,
  options?: { edges?: boolean }
): Promise<{
  files: PlannedFile[]
  fileEdges: { from: string; to: string; how: string }[]
  problems: { file: string; error: string }[]
}>
