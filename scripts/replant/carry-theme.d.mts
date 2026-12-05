/** Hand-written types for `carry-theme.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const TOKENS: string
export const INDEX_CSS: string
export const THEME_CSS: string
export const WHOLE: readonly string[]
type Texts = Record<string, string | null | undefined>
export function carryTheme(args: { old: Texts; pin: Texts; now: Texts; slug: string }): {
  files: Record<string, string>
  applied: string[]
  leftovers: Leftover[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
