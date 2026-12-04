/** Hand-written types for `carry-dev-vars.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const EXAMPLE: string
export const DEV_VARS: string
export function envKeys(text: string): string[]
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
