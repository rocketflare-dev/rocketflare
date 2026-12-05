/** Hand-written types for `carry-assembly.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const ASSEMBLY: readonly string[]
/** The spellings an example id takes in code. */
export function exampleForms(id: string): string[]
export function assemblyOf(file: string, text: string): any
export function carryAssembly(args: {
  file: string
  base: string | null
  ours: string | null
  theirs: string | null
  /** The ids of the pin's example surfaces. */
  examples?: readonly string[]
}): {
  text?: string
  how: 'unchanged' | 'whole' | 'examples' | 'merged' | 'proposal'
  added: string[]
  leftovers: Leftover[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
