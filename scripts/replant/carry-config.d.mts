/** Hand-written types for `carry-config.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const SECTIONS: readonly string[]
export function carryPackageJson(texts: { base: string | null; ours: string; theirs: string }): {
  text: string
  added: string[]
  items: { key: string; title: string }[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
