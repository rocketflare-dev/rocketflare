/** Hand-written types for `unified-diff.mjs` (the workspace has no `allowJs`). */

export interface DiffLine {
  op: ' ' | '-' | '+'
  /** The line with its newline, or without one when the diff marks it so. */
  text: string
}

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export interface FilePart {
  /** Null for a new file. */
  oldPath: string | null
  /** Null for a deleted file. */
  newPath: string | null
  hunks: Hunk[]
}

export function parsePatch(patch: string): { files: FilePart[] } | { error: string }
export function splitLines(text: string): string[]
export function applyFilePatch(
  text: string,
  filePart: FilePart,
  options?: { reverse?: boolean }
): { text: string } | { error: string }
