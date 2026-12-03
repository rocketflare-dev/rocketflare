/**
 * Hand-written types for `layout.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `apps/web/tests/kit-only/codemod-layout.test.ts` typechecks against this.
 */

export type Tier = 'public' | 'kit-internal' | 'private'

/** `[from, to, reason?]`: a repo path (a file, or a folder ending in `/`) → a path under `src/`. */
export type LayoutRule = readonly [string, string] | readonly [string, string, string]

export interface PackageLayout {
  purpose: string
  folders: Readonly<Record<string, string>>
  rules: readonly LayoutRule[]
  large: Readonly<Record<string, string>>
  single: Readonly<Record<string, string>>
}

export const LAYOUT_PACKAGES: readonly string[]
export const STANDARD_ROOT_FILES: Readonly<Record<string, string>>
export const FOLDER_LIMIT: number
export const LAYOUT: Readonly<Record<string, PackageLayout>>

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

export function layoutRule(
  id: string,
  file: string,
  layout?: Readonly<Record<string, PackageLayout>>
): { index: number; from: string; to: string; reason?: string } | null
export function layoutDestination(
  id: string,
  file: string,
  tier: 'public' | 'kit-internal' | null,
  layout?: Readonly<Record<string, PackageLayout>>
): string | null
export function layoutSubpath(dest: string): string
/** The layout as the map's `movedPathOf` table: the nine by the layout, the rest by `PACKAGE_ROOTS`. */
export function layoutRoots(
  layout?: Readonly<Record<string, PackageLayout>>
): (id: string, oldPath: string) => string | null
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
export function plannedFiles(
  root: string,
  options?: { edges?: boolean }
): Promise<{
  files: PlannedFile[]
  fileEdges: { from: string; to: string; how: string }[]
  problems: { file: string; error: string }[]
}>
