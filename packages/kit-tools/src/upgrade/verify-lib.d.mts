/** Hand-written types for `verify-lib.mjs` (the workspace has no `allowJs`). */
import type { ReleaseManifest } from './release-manifest.d.mts'

export const REPORT_FORMAT: number
export const EXIT: { readonly clean: 0; readonly differences: 1; readonly cannotVerify: 2 }
export const OWNERSHIP_MODES: readonly ['copy-out', 'patch', 'eject']
export const OWN_APPLY_LINE: string

export function appOverrides(
  root: string,
  overrides: Record<string, { version: string }> | null | undefined
): { recorded: Record<string, string>; pnpm: Set<string> }

export type DifferenceKind =
  | 'changed'
  | 'missing'
  | 'extra'
  | 'line-endings'
  | 'package-missing'
  | 'unknown-package'
  | 'patch-unreadable'

export interface Difference {
  path: string
  kind: DifferenceKind
  detail?: string
}

export interface PackageReport {
  id: string
  state: 'sealed' | 'patched' | 'ejected' | 'missing' | 'unknown'
  /** A patched package: its patch is saved (`patches/<id>.patch`), or opened and not yet saved. */
  patch?: 'saved' | 'none'
  files: number
  differences: Difference[]
}

export interface DependencyDifference {
  package: string | null
  name: string | null
  expected: string | null
  actual: string | null
  /** `version`: not the release's; `override`: not the version `.rocketflare.json` `overrides` records. */
  kind: 'version' | 'override' | 'lockfile-missing'
  group?: 'dependencies' | 'devDependencies'
}

export interface VerifyReport {
  format: number
  mode: 'app' | 'kit'
  status: 'clean' | 'differences' | 'cannot-verify'
  exitCode: 0 | 1 | 2
  notes: string[]
  error?: string
  release?: { name: string | null; version: string | null }
  lister?: 'git' | 'walk'
  checked?: { packages: number; files: number }
  packages?: PackageReport[]
  dependencies?: DependencyDifference[]
  manifest?: { path: string; ok: boolean; expected: string | null; actual: string } | null
  ms?: number
  /** Not enumerable: what `saveLock` needs. */
  readonly patchedDigests?: Record<string, string | null>
  readonly manifestText?: string
  readonly releaseManifest?: ReleaseManifest
}

export function verifyTree(root: string, options?: { lister?: 'git' | 'walk' }): VerifyReport
export function waysOut(pkg: PackageReport): { way: string; command: string }[]
export function renderReport(report: VerifyReport): string
export function pinCommand(d: DependencyDifference): string
export function saveLock(root: string, report: VerifyReport): { written: string } | { error: string }
