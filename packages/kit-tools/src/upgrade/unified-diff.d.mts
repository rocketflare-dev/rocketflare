/** Hand-written types for `unified-diff.mjs` (the workspace has no `allowJs`). */

export function splitLines(text: string): string[]
export const CONTEXT_LINES: number
export function isBinary(bytes: Uint8Array): boolean
export function createFilePatch(
  rel: string,
  oldText: string | null,
  newText: string | null,
  options?: { context?: number }
): string
export function formatPatch(parts: string[]): string
