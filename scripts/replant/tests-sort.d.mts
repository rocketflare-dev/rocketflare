/** Hand-written types for `tests-sort.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command (`replant tests`): its exit code. */
export function main(argv: readonly string[], io?: Io): Promise<number>
