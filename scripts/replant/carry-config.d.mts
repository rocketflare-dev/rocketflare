/** Hand-written types for `carry-config.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Dependency, Leftover } from './carry-lib.mjs'

export const SECTIONS: readonly string[]
export function carryPackageJson(texts: {
  base: string | null
  ours: string
  theirs: string
  /** The kit's file at earlier releases, in the app's names. */
  history?: readonly string[]
}): {
  text: string
  added: string[]
  items: { key: string; title: string; dependency?: Dependency }[]
  /** Fields whose value was an earlier kit release's: no item, 1.0's kept. */
  stale: string[]
}
/** Whether the app's only change to a JSON file is its `$schema` URL. */
export function onlySchemaChanged(base: string | null, ours: string | null): boolean
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
