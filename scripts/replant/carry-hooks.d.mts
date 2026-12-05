/** Hand-written types for `carry-hooks.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const SETTINGS: string
export function hooksOf(settings: any): { event: string; matcher: string | null; hook: { command: string } }[]
export function carryHooks(args: {
  base: string | null
  ours: string
  theirs: string
  exists: (rel: string) => boolean
}): { text: string; added: string[]; leftovers: Leftover[] }
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
