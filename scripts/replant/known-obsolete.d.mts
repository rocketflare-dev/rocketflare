/** Hand-written types for `known-obsolete.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export interface KnownObsolete {
  id: string
  /** The 0.x path of the kit file the copy edited. */
  path: RegExp
  /** A sign in the lines the copy added. */
  added: RegExp
  /** The 1.0 API that does what the edit did. */
  use: string
  /** Where the finding came from. */
  from: string
}
export const KNOWN_OBSOLETE: readonly KnownObsolete[]
export function addedLines(diffText: string | null | undefined): string[]
export function knownObsolete(
  oldPath: string | null | undefined,
  diffText: string | null | undefined,
  table?: readonly KnownObsolete[]
): { id: string; use: string; from: string }[]
export interface KnownChange {
  id: string
  /** A sign in the copy's text. */
  sign: RegExp
  /** What 1.0 does instead, and where its porting note is. */
  note: string
  /** Where the finding came from. */
  from: string
}
export const KNOWN_CHANGES: readonly KnownChange[]
export function knownChanges(
  text: string | null | undefined,
  table?: readonly KnownChange[]
): { id: string; note: string }[]
