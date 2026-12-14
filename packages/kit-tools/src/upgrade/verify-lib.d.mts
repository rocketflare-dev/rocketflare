/** Hand-written types for `verify-lib.mjs` (the workspace has no `allowJs`). */
import type { ReleaseManifest } from './release-manifest.d.mts'

export const REPORT_FORMAT: number
export const EXIT: { readonly clean: 0; readonly differences: 1; readonly cannotVerify: 2 }

export function appOverrides(root: string): { pnpm: Set<string> }

export type DifferenceKind =
  /** A file the release has, with other bytes here: the app's edit. */
  | 'edited'
  /** A file the release has and this tree does not. */
  | 'removed'
  /** A file this tree has and the release does not. */
  | 'added'
  | 'line-endings'
  | 'package-missing'
  | 'unknown-package'
  /** An installed plugin's release manifest: gone, of another version than its package, or unreadable. */
  | 'manifest-missing'
  | 'manifest-changed'
  | 'manifest-unreadable'
  /** A file still holding the conflict markers an upgrade wrote: fails the run, in an app too. */
  | 'conflict-markers'

export interface Difference {
  path: string
  kind: DifferenceKind
  detail?: string
}

export interface PackageReport {
  id: string
  /** `kit`: held to the kit's manifest; `plugin`: an installed plugin's, held to its own. */
  kind?: 'kit' | 'plugin' | null
  /** A plugin package: its id and the version its manifest names. */
  plugin?: { id: string; version: string | null }
  /** `app-owned`: a plugin package the app wrote itself, never checked. */
  state: 'sealed' | 'missing' | 'unknown' | 'app-owned'
  files: number
  differences: Difference[]
}

export interface DependencyDifference {
  package: string | null
  name: string | null
  expected: string | null
  actual: string | null
  /** Drift, reported and never a difference. `version`: not the release's. */
  kind: 'version' | 'lockfile-missing'
  group?: 'dependencies' | 'devDependencies'
}

export interface VerifyReport {
  format: number
  mode: 'app' | 'kit'
  /** What was found. `differences` is not a failure unless `strict`. */
  status: 'clean' | 'differences' | 'cannot-verify'
  /** Run with `--strict`: differences exit 1 (the kit repository's gate). */
  strict?: boolean
  exitCode: 0 | 1 | 2
  notes: string[]
  error?: string
  release?: { name: string | null; version: string | null }
  lister?: 'git' | 'walk'
  checked?: { packages: number; files: number }
  packages?: PackageReport[]
  /** Always empty: no file is held any more (kept for readers of report format 2). */
  held?: never[]
  /** Files holding a conflict marker an upgrade wrote (`conflict-markers`): each fails the run. */
  conflictMarkers?: { path: string; line: number }[]
  /** The plugin packages of `packages`, in short. */
  plugins?: { id: string; package: string; version: string | null; state: PackageReport['state'] }[]
  dependencies?: DependencyDifference[]
  /** Always null: the lock's hash of the manifest is retired (kept for readers of report format 2). */
  manifest?: null
  ms?: number
  /** Not enumerable: what was read, for a caller that needs it. */
  readonly manifestText?: string
  readonly releaseManifest?: ReleaseManifest
}

export function verifyTree(
  root: string,
  options?: { lister?: 'git' | 'walk'; strict?: boolean }
): VerifyReport
export function renderReport(report: VerifyReport): string
/** The 1-based line of the first whole conflict block (`<<<<<<<`, `=======`, `>>>>>>>`), or null. */
export function markerLine(text: string): number | null
/** The packages a report lists an edit to (a Markdown file aside), sorted: the app's gate runs their tests. */
export function editedPackageIds(report: VerifyReport): string[]
