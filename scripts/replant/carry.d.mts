/** Hand-written types for `carry.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { CarrySeam } from './carry-own.mjs'

export const USAGE: string
export const SEAMS: readonly CarrySeam[]
export function seamItemId(id: string): string
export function leftoverId(seamId: string, key: string): string
export function planCarry(state: any, wt: string, options?: { only?: string | null }): Promise<{ seams: any[]; inventory: any }>
export function carry(
  options: { worktree: string; apply: boolean; json: boolean; only: string | null },
  io?: Io
): Promise<{ exitCode: number; plan?: { seams: any[] } }>
export function main(argv: readonly string[], io?: Io): Promise<number>
