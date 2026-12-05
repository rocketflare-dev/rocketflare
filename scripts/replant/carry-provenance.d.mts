/** Hand-written types for `carry-provenance.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const PROVENANCE: string
export const NOT_CARRIED: readonly string[]
export function carryProvenance(args: {
  ours: any
  theirs: any
  pinManifest: any
  expected: { app: { slug: string; display: string; domain: string }; replanted: { from: string; legacyRole: string } }
  version: string
  movedTo: (path: string) => string | null
  /** The inventory's id for a file it classed `edited`, else null. */
  editedId?: (path: string) => string | null
  /** Whether the app's 0.x tree has the file: a surface whose anchor it has was not removed. */
  appHas?: (path: string) => boolean
}): { data: any; leftovers: Leftover[]; notes: string[] }
/** The tsconfig includes and Biome skip list the carried ownership needs, as `kit:own` writes them. */
export function tierWrites(args: {
  root: string
  data: any
  read: (path: string) => string | null
}): { path: string; text: string; why: string }[]
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
