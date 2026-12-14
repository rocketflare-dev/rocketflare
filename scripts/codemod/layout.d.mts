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
  layoutOrigin,
  layoutRule,
  layoutSubpath,
  STANDARD_ROOT_FILES,
} from '../lib/kit-layout.mjs'

/** The folder-prefix roots the nine packages were placed by before the layout. */
export const PREFIX_ROOTS: Readonly<Record<string, readonly (readonly [string, string])[]>>
/** The subpath a file of the nine had before the layout, or null. */
export function subpathBeforeLayout(id: string, file: string | null): string | null

export interface PlannedFile {
  pkg: string
  /** Its 0.x path; null for a module added after the move, which carries its `dest`. */
  file: string | null
  dest?: string
  tier: Tier
  lines?: number
}
export interface PlacedFile extends PlannedFile {
  dest: string
  subpath: string
  rule: { index: number; from: string | null; to: string; reason?: string }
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
/** The package a placed module was in before the layout: its own, or the one it crossed from. */
export function packageBeforeLayout(
  p: PlacedFile,
  layout?: Readonly<Record<string, PackageLayout>>
): string
export function renderTree(
  placed: readonly PlacedFile[],
  options: {
    before: (p: PlacedFile) => string | null
    beforePackage?: (p: PlacedFile) => string
    layout?: Readonly<Record<string, PackageLayout>>
  }
): string
/** The 0.x paths the packages' modules came from, repo-relative (a JSON array, committed). */
export const ORIGINS_FILE: string
/** The origins file's text for the placed modules. */
export function renderOrigins(placed: readonly PlacedFile[]): string
/** After the move: the tree's rows as the planner's files, tiers from the map. */
export function movedFiles(root: string): PlannedFile[]
/** After the move: where the tree and the folders differ. */
export function movedProblems(root: string): { file: string; error: string }[]
export function plannedFiles(
  root: string,
  options?: { edges?: boolean }
): Promise<{
  files: PlannedFile[]
  fileEdges: { from: string; to: string; how: string }[]
  problems: { file: string; error: string }[]
}>
/** What `--write` writes (`[[file, text]]`, relative to `root`), or the problems that refuse it. */
export function layoutOutputs(
  root: string
): Promise<{ outputs: [string, string][]; problems: string[] }>
