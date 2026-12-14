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

/** Names a merged text declares or exports (top level, outside conflict markers) more often than either side. */
export function duplicatedDeclarations(
  rel: string,
  merged: Buffer,
  mine: Buffer,
  theirs: Buffer
): { name: string; count: number; kind: 'declares' | 'exports' }[]

/** A name a merged file repeats in one container more often than either side does. */
export interface MergeDuplicate {
  name: string
  count: number
  kind: 'declares' | 'exports' | 'properties' | 'members'
  /** The container, in words (`the object at \`vars › z.object()\``); empty at the top level. */
  where: string
  /** The merged file's lines that hold the name. */
  lines: number[]
}

/** What a clean merge of a code file broke that neither side had (the parser's view). */
export function mergeBreaks(
  rel: string,
  merged: Buffer,
  mine: Buffer,
  theirs: Buffer,
  options?: {
    parse?: ((filename: string, text: string, options: object) => any) | null
    /** Why the parser is absent, when `parse` is null. */
    missing?: string
  }
): {
  twice: (MergeDuplicate | { name: string; count: number; kind: 'declares' | 'exports' })[]
  unparsable: string | null
  /** Why the file was checked by the top-level line count alone; null when it was parsed. */
  lineCountOnly: string | null
}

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
  /** Replaces the parser of clean merges (null: none, and `missing` says why). */
  parse?: ((filename: string, text: string, options: object) => any) | null
  missing?: string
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
  /** Clean merges of code files checked by the top-level line count alone, and why. */
  lineCountOnly: { path: string; why: string }[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
}
