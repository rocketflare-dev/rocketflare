/** Hand-written types for `verify-lib.mjs` (the workspace has no `allowJs`). */
import type { ReleaseManifest } from './release-manifest.d.mts'

export const REPORT_FORMAT: number
export const EXIT: { readonly clean: 0; readonly differences: 1; readonly cannotVerify: 2 }
export const OWNERSHIP_MODES: readonly ['copy-out', 'patch', 'eject']

export interface OwnershipRecord {
  mode: 'copy-out' | 'patch' | 'eject'
  kind?: 'fix' | 'change'
  reason?: string
  since?: string
  to?: string
  [key: string]: unknown
}

export function readOwnership(kitManifest: unknown): {
  packages: Record<string, OwnershipRecord>
  files: Record<string, OwnershipRecord>
  notes: string[]
}
export function overriddenNames(root: string, kitManifest: unknown): Set<string>

export type DifferenceKind =
  | 'changed'
  | 'missing'
  | 'extra'
  | 'line-endings'
  | 'package-missing'
  | 'unknown-package'
  | 'patch-missing'
  | 'patch-unreadable'

export interface Difference {
  path: string
  kind: DifferenceKind
  detail?: string
}

export interface PackageReport {
  id: string
  state: 'sealed' | 'patched' | 'ejected' | 'missing' | 'unknown'
  files: number
  differences: Difference[]
}

export interface DependencyDifference {
  package: string | null
  name: string | null
  expected: string | null
  actual: string | null
  kind: 'version' | 'lockfile-missing'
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
  readonly patchedDigests?: Record<string, string>
  readonly manifestText?: string
  readonly releaseManifest?: ReleaseManifest
}

export function verifyTree(root: string, options?: { lister?: 'git' | 'walk' }): VerifyReport
export function waysOut(pkg: PackageReport): { way: string; command: string }[]
export function renderReport(report: VerifyReport): string
export function saveLock(root: string, report: VerifyReport): { written: string } | { error: string }
