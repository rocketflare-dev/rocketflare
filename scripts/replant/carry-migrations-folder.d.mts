/** Hand-written types for `carry-migrations-folder.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const DIR: string
export function rewriteMigrations(
  files: Record<string, string>,
  legacyRole: string
): { files: Record<string, string>; rewritten: number; refused: { file: string; line: number; what: string }[] }
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
