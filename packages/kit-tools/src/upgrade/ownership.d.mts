/** Hand-written types for `ownership.mjs` (the workspace has no `allowJs`). */

export type OwnershipMode = 'copy-out' | 'patch' | 'eject'

export interface OwnershipRecord {
  mode: OwnershipMode
  kind?: 'fix' | 'change'
  reason?: string
  /** The kit version the record was made at. */
  since: string
  /** copy-out: the app path the file was copied to. */
  to?: string
  [field: string]: unknown
}

export interface OverrideRecord {
  version: string
  reason: string
  since?: string
  [field: string]: unknown
}

export const OWNERSHIP_MODES: readonly ['copy-out', 'patch', 'eject']
export const PACKAGE_MODES: readonly ['patch', 'eject']
export const KINDS: readonly ['fix', 'change']
export const REASON_MIN: number
export const OWNERSHIP_NOTE: string
export const OVERRIDES_NOTE: string

export function parseOwnershipKey(key: unknown): { id: string; file: string | null } | null
export function appPathProblem(rel: unknown): string | null
export function ownershipProblems(ownership: unknown, packages?: string[] | null): string[]
export function reasonProblems(reason: unknown): string[]
export function overridesProblems(overrides: unknown): string[]
export function readOwnership(
  kitManifest: unknown,
  options?: { packages?: string[] | null }
): {
  records: Record<string, OwnershipRecord>
  packages: Record<string, OwnershipRecord>
  files: Record<string, OwnershipRecord>
  overrides: Record<string, OverrideRecord>
  problems: string[]
}
export function packageMode(kitManifest: unknown, id: string): 'patch' | 'eject' | null
export function leftTheKit(kitManifest: unknown, packages: readonly string[]): boolean
export const LEFT_THE_KIT_LINE: string
export function orderRecord<T extends Record<string, unknown>>(record: T): T
export function orderOwnership(
  ownership: Record<string, OwnershipRecord>
): Record<string, OwnershipRecord>
export function withOwnership(
  manifest: Record<string, unknown>,
  ownership: Record<string, OwnershipRecord>,
  overrides?: Record<string, OverrideRecord>
): Record<string, unknown>
export function readKitManifestFile(root: string): Record<string, unknown>
export function writeKitManifestFile(root: string, manifest: Record<string, unknown>): void
export function convertLocalEdits(
  localEdits: unknown,
  options: {
    since: string
    packageOf?: (p: string) => { id: string } | null
    existing?: Record<string, OwnershipRecord>
  }
): {
  ownership: Record<string, OwnershipRecord>
  converted: { path: string; id: string }[]
  dropped: { path: string; kind: 'fix' | 'change'; reason: string }[]
  skipped: { entry: unknown; why: string }[]
}
