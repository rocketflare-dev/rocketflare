/** Hand-written types for `review-size.mjs` (the workspace has no `allowJs`). Keep in step with the exports there. */

export interface DiffSize {
  files: number
  added: number
  deleted: number
}
/** The upgrade's diff in parts; `rest` is what a person reviews. */
export interface ReviewSize {
  total: DiffSize
  snapshots: DiffSize
  kit: DiffSize
  rest: DiffSize
}
export function readNumstat(output: string): { path: string; added: number; deleted: number }[]
export function reviewSize(root: string): ReviewSize | null
export function reviewSizeLines(size: ReviewSize | null | undefined): string[]
