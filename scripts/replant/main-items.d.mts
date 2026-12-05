/** Hand-written types for `main-items.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Item } from './state.mjs'

export function mainItemId(sha: string, rel: string): string
export function mainItems(
  cwd: string,
  base: string,
  mainTip: string | null,
  branch?: string
): { items: Omit<Item, 'state'>[]; commits: { sha: string; subject: string; merge: boolean }[]; problem?: string }
