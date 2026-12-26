/** Hand-written types for `host-git.mjs` (the workspace has no `allowJs`). */
export function hostGitDir(host?: {
  platform?: string
  pathVar?: string
  exists?: (path: string) => boolean
  find?: () => string | null
}): string | null
