/** Hand-written types for `carry-tomls.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const TOMLS: readonly string[]
export const TYPES: string
/** A toml block whose every value is the app's: `[vars]`, and an environment's. */
export function appValueBlock(key: string | null): boolean
/** The `[triggers] crons` of a toml text, or [] when it has none or does not parse. */
export function cronsOf(text: string | null): string[]
/** Put back each cron of 1.0's toml that `text` lacks, with 1.0's line for it. */
export function restoreCrons(text: string, theirs: string): { text: string; restored: string[] }
export function carryToml(texts: { base: string | null; ours: string; theirs: string }): {
  text: string
  report: ReturnType<typeof import('./carry-lib.mjs').mergeKeyed>
  problem: string | null
  restored: string[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
