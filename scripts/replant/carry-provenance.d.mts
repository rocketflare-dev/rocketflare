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
  /** Whether the 1.0 tree has the file now; null when not known. */
  treeHas?: (path: string) => boolean | null
}): { data: any; leftovers: Leftover[]; notes: string[] }
/** The tsconfig includes and Biome skip list the carried tree needs, as the test tiers write them. */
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
