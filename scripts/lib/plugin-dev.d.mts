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
  proxy?: string[]
  aliases?: Record<string, string>
  siteHosts?: boolean
  processes?: PluginDevProcess[]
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
export const KIT_DEV_PATHS: readonly string[]
export const DEV_PROCESS_COLORS: Readonly<Record<string, string>>
export function shadowsKitPath(prefix: string): boolean
export function pluginDevProblems(dev: unknown): DevProblem[]
export function readPluginDevs(options: { webDir: string }): InstalledPluginDev[]
export function devProxyPrefixes(plugins: InstalledPluginDev[]): string[]
export function devAliases(
  plugins: InstalledPluginDev[],
  options: { webDir: string }
): Record<string, string>
export function devSiteHosts(plugins: InstalledPluginDev[]): boolean
export function isSiteHost(host: string | undefined | null): boolean
export function siteHostBypass(req: {
  headers?: { host?: string }
  url?: string
}): string | undefined
export function viteDevProxy<T>(
  plugins: InstalledPluginDev[],
  options: { proxyTo: (target?: string, extra?: Record<string, unknown>) => T; api: string }
): Record<string, T>
export function devProcesses(
  plugins: InstalledPluginDev[],
  mode: 'dev' | 'build'
): ResolvedDevProcess[]
