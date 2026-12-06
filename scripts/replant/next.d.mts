/** Hand-written types for `next.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
export function main(argv: readonly string[], io?: Io): Promise<number>
/** An item's `source.detail` as one line: a record as its fields, never `[object Object]`. */
export function detailText(detail: unknown): string
/** Where a moved symbol goes: the rewriter's path, or inside the importer's domain. */
export function moveHome(finding: { file?: string; moveTo?: string }): string | undefined
