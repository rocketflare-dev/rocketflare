/** Hand-written types for `plugin-api-range.mjs` (the workspace has no `allowJs`). */
import type { ApiRange } from '../packages/kit-tools/src/plugins/internal/api-table.mjs'

export function tablesFromTags(): Array<{ version: string; text: string }>
export function rangeOf(
  manifest: { uses?: Record<string, string[]>; hashes?: Record<string, string> },
  sources: ReadonlyArray<{ version: string; text: string }>,
  options?: { acceptChanged?: boolean }
): ApiRange
export function formatRange(id: string, range: ApiRange): string[]
