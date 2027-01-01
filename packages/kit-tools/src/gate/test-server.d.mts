/** Hand-written types for `test-server.mjs` (the workspace has no `allowJs`). */
export function localTestUrl(
  envTestText: string,
  env?: Record<string, string | undefined>
): string | null
export function openTestPostgres(root: string): Promise<{ lines: string[] } | { problem: string }>
