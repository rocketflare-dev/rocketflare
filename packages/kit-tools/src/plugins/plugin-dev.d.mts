import type { Plugin } from 'vite'

/**
 * Hand-written types for `plugin-dev.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */
export interface PluginDevProcess {
  name: string
  color?: string
  dev?: string[]
  build?: string[]
}
export interface PluginDevBlock {
  aliases?: Record<string, string>
  processes?: PluginDevProcess[]
  /** Names of functions the package exports from `./build`: `(options: { webDir: string }) => Plugin`. */
  browserPlugins?: string[]
}
export interface InstalledPluginDev {
  id: string
  /** Relative to `apps/web`: `src/plugins/<id>`. */
  dir: string
  apiPrefixes: string[]
  dev: PluginDevBlock
}
export interface ResolvedDevProcess {
  id: string
  name: string
  color: string
  bin: string
  args: string[]
}
export interface DevProblem {
  field: string
  problem: string
  fix: string
}
export const PLUGINS_DIR: 'src/plugins'
export const PLUGIN_DIR_TOKEN: '<pluginDir>'
export const RETIRED_DEV_FIELDS: readonly ['proxy', 'siteHosts']
export const DEV_PROCESS_COLORS: Readonly<Record<string, string>>
export const BROWSER_PLUGIN_HOOKS: readonly string[]
export function pluginDevProblems(dev: unknown): DevProblem[]
export function pluginDevWarnings(dev: unknown): DevProblem[]
export function withoutRetiredDevFields<T>(dev: T): T
export function readPluginDevs(options: { webDir: string }): InstalledPluginDev[]
export function devAliases(
  plugins: InstalledPluginDev[],
  options: { webDir: string }
): Record<string, string>
export function devProcesses(
  plugins: InstalledPluginDev[],
  mode: 'dev' | 'build'
): ResolvedDevProcess[]
export function browserPluginModule(
  packageDir: string
): { file: string; problem?: undefined } | { problem: string; file?: undefined }
export function missingBrowserPlugins(source: string, names: readonly string[]): string[]
export function browserPlugins(
  plugins: InstalledPluginDev[],
  options: { webDir: string }
): Promise<Plugin[]>
