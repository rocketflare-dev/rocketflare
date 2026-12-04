/** Hand-written types for `next-done.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'
import type { Item } from './state.mjs'

export const USAGE: string
/** Why closing `item` is refused, or null. */
export function closeProblem(
  item: Item,
  facts: {
    changed: readonly string[]
    nothing: boolean
    rung?: string
    ownership: Record<string, { mode?: string } | undefined>
    patchFiles: ReadonlySet<string>
  }
): string | null
export function main(argv: readonly string[], io?: Io): Promise<number>
