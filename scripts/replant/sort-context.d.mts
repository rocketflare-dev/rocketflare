/** Hand-written types for `sort-context.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { PathMap } from './guidance-lib.mjs'
import type { ReplantState } from './state.mjs'

export function inventoryPathOf(state: ReplantState): string
export function loadSortInputs(
  wtPath: string,
  options?: { inventory?: string }
):
  | { problem: string }
  | {
      wt: string
      state: ReplantState
      // biome-ignore lint/suspicious/noExplicitAny: the inventory's JSON, typed in inventory.d.mts.
      report: any
      plant: string
      notes: string[]
      inventoryFile: string
    }
export const GUIDE_MOVES: Readonly<Record<string, string>>
export function pathMap(context: {
  moves: { renamed: Map<string, { to: string; score: number }>; deleted: Set<string> }
  layout: ((old: string) => string | string[] | null) | null
  pinFiles: readonly string[]
  exists(p: string): boolean
}): PathMap
export interface Write {
  path: string
  content: string | Buffer
  from: string[]
  action?: 'write' | 'unchanged' | 'conflict' | 'removed'
}
export function judgeWrites(
  wt: string,
  writes: readonly Write[],
  trees: { plantTree: Map<string, { oid: string }>; headTree: Map<string, { oid: string }> }
): (Write & { action: 'write' | 'unchanged' | 'conflict' | 'removed' })[]
export function dirtyPaths(wt: string): string[]
export function commitWrites(
  wt: string,
  writes: readonly Write[],
  message: { subject: string; body: string[]; done: string[]; phase?: string }
): string | null
export const STEP_SUBJECT: RegExp
export function writeBesideState(stateDir: string, rel: string, text: string): string
