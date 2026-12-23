/** Hand-written types for `package-merge.mjs` (the workspace has no `allowJs`). */

/** A file as read from a tree or a release. */
export interface FileEntry {
  kind: 'file' | 'exec' | 'symlink' | 'directory'
  bytes: Buffer
}

/** Another release to merge a file from: its entry there (null: not shipped then). */
export interface BaseOverride {
  version: string
  entry: FileEntry | null
}

export const PACKAGE_DIFFS: string
export const CONFLICTS_DIR: string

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
  kind: 'declares' | 'exports' | 'properties' | 'members' | 'tables' | 'keys'
  /** The container, in words (`the object at \`vars › z.object()\``); empty at the top level. */
  where: string
  /** The merged file's lines that hold the name. */
  lines: number[]
}

/** What a clean merge of a code, TOML or JSON file broke that neither side had. */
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

/** Whether the app's change to a file since `base` is already in the release's (lines, whitespace ignored). */
export function changeInRelease(
  base: { bytes: Buffer },
  mine: { bytes: Buffer },
  release: { bytes: Buffer }
): boolean

/** A three-way merge never written with markers (the scaffold's). */
export function mergeOrKeep(
  rel: string,
  input: {
    dir: string
    base: Buffer
    ours: Buffer
    theirs: Buffer
    labels?: [string, string, string]
    parse?: ((filename: string, text: string, options: object) => any) | null
    missing?: string
  }
):
  | { state: 'same' }
  | { state: 'clean'; bytes: Buffer; lineCountOnly?: string }
  | { state: 'kept'; why: string; conflict: Buffer | null; lineCountOnly?: string }

/**
 * A package file whose merge conflicted: `conflict` (written with its markers) or `conflict-kept`
 * (the app's file kept; the merge, `conflict`, and the release's file, `kit`, beside the report).
 */
export interface PackageConflict {
  path: string
  kind: 'conflict' | 'conflict-kept'
  base: string
  why: string
  diff: string
  conflict?: string
  kit?: string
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
  baseOverride?: (rel: string) => BaseOverride | null
  scratch: string
  /** Replaces the parser of clean merges (null: none, and `missing` says why). */
  parse?: ((filename: string, text: string, options: object) => any) | null
  missing?: string
}): {
  writes: { path: string; entry: FileEntry }[]
  deletes: string[]
  merged: { path: string; base: string }[]
  conflicts: PackageConflict[]
  deletedByApp: { path: string; diff: string }[]
  keptRemovedByKit: { path: string; diff: string }[]
  appFileThere: { path: string; kit: string }[]
  notes: { path: string; note: string }[]
  /** Clean merges of code files checked by the top-level line count alone, and why. */
  lineCountOnly: { path: string; why: string }[]
  diffs: { path: string; text?: string; bytes?: Buffer }[]
}
