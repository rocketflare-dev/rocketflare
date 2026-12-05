/** Hand-written types for `verify-lib.mjs` (the workspace has no `allowJs`). */
import type { ReleaseManifest } from './release-manifest.d.mts'

export const REPORT_FORMAT: number
export const EXIT: { readonly clean: 0; readonly differences: 1; readonly cannotVerify: 2 }
export const OWNERSHIP_MODES: readonly ['copy-out', 'patch', 'eject']

export function appOverrides(
  root: string,
  overrides: Record<string, { version: string }> | null | undefined
): { recorded: Record<string, string>; pnpm: Set<string> }

export type DifferenceKind =
  /** A file the release has, with other bytes here: the app's edit. */
  | 'edited'
  /** A file the release has and this tree does not. */
  | 'removed'
  /** A file this tree has and the release does not. */
  | 'added'
  /** An edited (or removed) file the lock lists under `held`: an upgrade's merge of it conflicted. */
  | 'held'
  | 'line-endings'
  | 'package-missing'
  | 'unknown-package'
  | 'patch-unreadable'
  /** A plugin folder with a release manifest and no lock row. */
  | 'unknown-plugin'
  /** An installed plugin's release manifest: gone, not hashing as the lock records, or unreadable. */
  | 'manifest-missing'
  | 'manifest-changed'
  | 'manifest-unreadable'

export interface Difference {
  path: string
  kind: DifferenceKind
  detail?: string
  /** A held file: the release its next merge starts from. */
  base?: string | null
  /** A held file: why the app's version was kept. */
  reason?: string | null
}

export interface HeldFile {
  path: string
  package: string
  base: string | null
  reason: string | null
}

export interface PackageReport {
  id: string
  /** `kit`: held to the kit's manifest; `plugin`: an installed plugin's, held to its own. */
  kind?: 'kit' | 'plugin' | null
  /** A plugin package: its id and the version its manifest (or the lock) names. */
  plugin?: { id: string; version: string | null }
  /** `app-owned`: a plugin package the app wrote itself, never checked. */
  state: 'sealed' | 'patched' | 'ejected' | 'missing' | 'unknown' | 'app-owned'
  /** A patched package: its patch is saved (`patches/<id>.patch`), or opened and not yet saved. */
  patch?: 'saved' | 'none'
  /** A patched package: its files the release does not list (a saved patch adds them). */
  added?: number
  files: number
  differences: Difference[]
}

export interface DependencyDifference {
  package: string | null
  name: string | null
  expected: string | null
  actual: string | null
  /** Drift, reported and never a difference. `version`: not the release's; `override`: not the version `.rocketflare.json` `overrides` records. */
  kind: 'version' | 'override' | 'lockfile-missing'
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
  /** The held files among `packages`' differences, listed apart. */
  held?: HeldFile[]
  /** The plugin packages of `packages`, in short. */
  plugins?: { id: string; package: string; version: string | null; state: PackageReport['state'] }[]
  dependencies?: DependencyDifference[]
  manifest?: { path: string; ok: boolean; expected: string | null; actual: string } | null
  ms?: number
  /** Not enumerable: what `saveLock` needs. */
  readonly patchedDigests?: Record<string, string | null>
  readonly manifestText?: string
  readonly releaseManifest?: ReleaseManifest
  readonly lock?: Record<string, unknown> | null
}

export function verifyTree(
  root: string,
  options?: { lister?: 'git' | 'walk'; strict?: boolean }
): VerifyReport
export function renderReport(report: VerifyReport): string
export function saveLock(root: string, report: VerifyReport): { written: string } | { error: string }
