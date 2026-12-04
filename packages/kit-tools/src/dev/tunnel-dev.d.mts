/** Hand-written types for `tunnel-dev.mjs` (the workspace has no `allowJs`). */
export function tunnelChildren(
  publicUrl: string,
  processes?: ReadonlyArray<{ bin: string; args: string[] }>
): [string, string[]][]
