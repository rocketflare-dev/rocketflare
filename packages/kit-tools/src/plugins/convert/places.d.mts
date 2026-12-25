/**
 * Hand-written types for `places.mjs` (no `allowJs`). Keep in step with its exports.
 */

type Manifest = Record<string, unknown> & { id?: string }

export const DEFAULT_SCOPE: string
export const pluginPackageDir: (id: string) => string
export function pluginPackageName(id: string, scope?: string): string
export function pluginTrees(id: string): { web: string; shared: string; cli: string }
export function pluginSourceDirs(manifest: Manifest): {
  server: string
  serverEntry: string
  contracts: string
}

export function pluginAppFolder(id: string): string
export function packageScaffoldRoots(id: string): string[]
export const pluginDocsRoot: (id: string) => string
export function packagePluginRoots(id: string): string[]
export function packageSurfacePaths(id: string, appPaths: readonly string[]): string[]
export function pathMoves(
  placed: readonly { from: string; to?: string | null; copy?: boolean }[],
  trees: readonly string[]
): [string, string][]
export function repointPaths(text: string, moves: readonly (readonly [string, string])[]): string
