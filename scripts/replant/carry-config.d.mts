/** Hand-written types for `carry-config.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Dependency, Leftover } from './carry-lib.mjs'

export const SECTIONS: readonly string[]
/** Lint, format and type-check tools: never kept below the app's floor by rule. */
export const LINT_TOOLS: readonly string[]
export function isLintTool(name: string): boolean
/** Whether caret range `ten`'s floor is below caret range `app`'s. */
export function floorBelow(ten: string | null | undefined, app: string | null | undefined): boolean
/** Why a lint tool's 1.0 range below the app's floor stays an item, or null. */
export function lockedVersions(lockText: string | null | undefined, dir?: string): Record<string, string>
export function lintFloorNote(
  name: string,
  app: string,
  ten: string | null | undefined,
  locked?: string | null
): string | null
export function carryPackageJson(texts: {
  base: string | null
  ours: string
  theirs: string
  /** The kit's file at earlier releases, in the app's names. */
  history?: readonly string[]
  /** The versions the app's lockfile resolved for this file's importer. */
  locked?: Readonly<Record<string, string>>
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
