export interface BaseCheck {
  /** Files that are another kit commit's, byte for byte, with the newest commit that wrote them. */
  other: { path: string; commit: string }[]
  /** Files that are no kit commit's, or that the app does not have. */
  own: { path: string; missing: boolean }[]
  /** Whether the base is in the release's history. */
  ancestor: boolean
  /** The commit most like the app, when `other` names a file. */
  holds: string | null
}
export function checkBase(input: {
  root: string
  gitDir: string
  declared: readonly string[]
  base: { dir: string; commit: string }
  target: { dir: string; commit: string }
}): BaseCheck
