/**
 * Hand-written types for `kit-layout.mjs` (the workspace has no `allowJs`). Keep in step with the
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
  /** Modules made after the move, with no 0.x path: their path under `src/` → why they exist. */
  added?: Readonly<Record<string, string>>
  /** Modules moved in from another package after the move: their path under `src/` → that package. */
  crossed?: Readonly<Record<string, string>>
  /** Files placed beside `src/` (kit-tools' commands): a repo path → a path under the package. */
  beside?: Readonly<Record<string, string>>
}

export const LAYOUT_PACKAGES: readonly string[]
export const STANDARD_ROOT_FILES: Readonly<Record<string, string>>
export const FOLDER_LIMIT: number
export const LAYOUT: Readonly<Record<string, PackageLayout>>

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
export function besideDestination(
  id: string,
  file: string,
  layout?: Readonly<Record<string, PackageLayout>>
): string | null
export function layoutOrigin(
  id: string,
  dest: string,
  known: ReadonlySet<string>,
  layout?: Readonly<Record<string, PackageLayout>>
): string | null
