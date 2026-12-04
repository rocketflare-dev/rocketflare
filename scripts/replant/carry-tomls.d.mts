/** Hand-written types for `carry-tomls.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const TOMLS: readonly string[]
export const TYPES: string
export function carryToml(texts: { base: string | null; ours: string; theirs: string }): {
  text: string
  report: ReturnType<typeof import('./carry-lib.mjs').mergeKeyed>
  problem: string | null
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
