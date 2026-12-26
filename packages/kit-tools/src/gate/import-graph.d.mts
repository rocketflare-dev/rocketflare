/** Hand-written types for `import-graph.mjs` (the workspace has no `allowJs`). */
export function testsReaching(
  root: string,
  changed: string[],
  input?: { files?: string[] }
): { tests: Set<string> } | { fallback: string }
