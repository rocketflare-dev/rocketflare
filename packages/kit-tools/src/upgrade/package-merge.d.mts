/** Hand-written types for `package-merge.mjs` (the workspace has no `allowJs`). */

/** A file as read from a tree or a release. */
export interface FileEntry {
  kind: 'file' | 'exec' | 'symlink' | 'directory'
  bytes: Buffer
}

/** A held file at the release it was held at: its entry (null: not shipped then), or why not. */
export type HeldBaseResult = { entry: FileEntry | null } | { error: string }
export type HeldBaseReader = (version: string, rel: string) => HeldBaseResult

export const PACKAGE_DIFFS: string

/** Names a merged text declares (at a line's start, outside conflict markers) more often than either side. */
export function duplicatedDeclarations(
  rel: string,
  merged: Buffer,
  mine: Buffer,
  theirs: Buffer
): { name: string; count: number }[]

export function mergeFile(
  dir: string,
  input: { base: Buffer; ours: Buffer; theirs: Buffer; labels?: [string, string, string] }
):
  | { state: 'same' }
  | { state: 'clean'; bytes: Buffer }
  | { state: 'conflict'; bytes: Buffer }
  | { state: 'binary' }

/** A package file the merge kept as the app's against a conflict. */
export interface HeldConflict {
  path: string
  base: string
  why: string
  conflict: string | null
  diff: string
  heldSince?: string
  /** The reason the record carried into this hold, and the release it was written at. */
  reason?: string
  reasonAt?: string
}

export function decidePackageFiles(input: {
  prefix: string
  files: string[]
  base: {
    version: string
    hash(file: string): string | null
    read(file: string): FileEntry | { unknown: true } | null
  }
  target: {
    version: string
    hash(file: string): string | null
    read(file: string): FileEntry | null
  }
  app: (file: string) => FileEntry | null
  held?: Record<string, { base: string; reason?: string; reasonAt?: string }>
  heldBase?: HeldBaseReader
  scratch: string
}): {
  writes: { path: string; entry: FileEntry }[]
  deletes: string[]
  merged: { path: string; base: string }[]
  conflicts: HeldConflict[]
  held: Record<string, { base: string; reason: string; reasonAt?: string }>
  deletedByApp: { path: string; diff: string }[]
  keptRemovedByKit: { path: string; diff: string }[]
  appFileThere: { path: string; kit: string }[]
  notes: { path: string; note: string }[]
  /** Held files whose recorded base release cannot be read: not merged, so nothing is lost. */
  heldBaseMissing: { path: string; base: string; error: string }[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
}
