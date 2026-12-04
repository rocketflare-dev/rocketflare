/** Hand-written types for `next.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
export function main(argv: readonly string[], io?: Io): Promise<number>
/** Where a moved symbol goes: the rewriter's path, or inside the importer's domain. */
export function moveHome(finding: { file?: string; moveTo?: string }): string | undefined
