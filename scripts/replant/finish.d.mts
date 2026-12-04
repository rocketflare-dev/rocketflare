/** Hand-written types for `finish.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { ReplantState } from './state.mjs'

export const USAGE: string
export function reportPathOf(version: string): string
export function finishProblem(state: ReplantState, wt: string): Promise<string | null>
export function main(argv: readonly string[], io?: Io): Promise<number>
