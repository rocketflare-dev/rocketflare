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
export interface FailedHunk {
  /** 1-based, in the file part. */
  hunk: number
  /** `@@ -a,b +c,d @@` as the patch has it. */
  header: string
  /** The line its header names, on the side being matched. */
  at: number
}
export function applyFilePatchMoved(
  text: string,
  filePart: FilePart,
  options?: { reverse?: boolean }
): { text: string; offsets: number[] } | { error: string; failed: FailedHunk[] }
export const CONTEXT_LINES: number
export function isBinary(bytes: Uint8Array): boolean
export function createFilePatch(
  rel: string,
  oldText: string | null,
  newText: string | null,
  options?: { context?: number }
): string
export function formatPatch(parts: string[]): string
