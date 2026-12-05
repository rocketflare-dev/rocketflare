/** Hand-written types for `tree-lock.mjs` (the workspace has no `allowJs`). Keep in step with it. */
export function lockedWorktree(command: string, argv: readonly string[]): string | null
export function holdTreeLock(
  root: string | null,
  words: string,
  options?: { env?: Record<string, string | undefined> }
): Promise<{ release: () => void; busy?: undefined } | { busy: string; release?: undefined }>
export const TREE_LOCK_MODULE: string
