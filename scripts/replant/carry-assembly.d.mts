/** Hand-written types for `carry-assembly.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const ASSEMBLY: readonly string[]
export function assemblyOf(file: string, text: string): any
export function carryAssembly(args: {
  file: string
  base: string | null
  ours: string | null
  theirs: string | null
}): {
  text?: string
  how: 'unchanged' | 'whole' | 'merged' | 'proposal'
  added: string[]
  leftovers: Leftover[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
