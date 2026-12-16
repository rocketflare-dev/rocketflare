/**
 * Hand-written types for `dev-worker.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */
import type { Plugin } from 'vite'

export const WRANGLER_CONFIG_VAR: 'CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH'
export const WORKER_ENVIRONMENT: 'worker'
export const CLIENT_OUT_DIR: 'dist/ui'
export const WORKER_OUT_DIR: 'dist/api'
export const BUILT_WORKER_CONFIG: 'dist/api/wrangler.json'
export interface WorkerPluginOptions {
  configPath: string
  viteEnvironment: { name: string }
  persistState: { path: string }
  remoteBindings: boolean
  config?: (config: { ai?: unknown }) => void
}
export function wranglerConfigPath(options: {
  webDir: string
  env?: Record<string, string | undefined>
}): string
export interface WorkerBuildOptions {
  outDir: string
  emptyOutDir: true
  rolldownOptions: { output: { entryFileNames: string } }
}
export function workerBuildOptions(options: {
  webDir: string
  env?: Record<string, string | undefined>
}): WorkerBuildOptions
export function workerPluginOptions(options: {
  webDir: string
  command: 'serve' | 'build'
  env?: Record<string, string | undefined>
  devVars?: Record<string, string | undefined>
}): WorkerPluginOptions
export function devWatchIgnored(options: { webDir: string }): (filePath: string) => boolean
export function stripBuiltDevVars(): Plugin
export function pluginBuildDirs(distEntries: string[], publicEntries?: string[]): string[]
export function pluginBuildFile(distDir: string, dirs: string[], urlPath: string): string | null
export function servePluginBuilds(options: { webDir: string; root?: string }): Plugin
export const HOST_PUBLIC_DIR: 'public'
export function hostPublicPathAllowed(rel: string, deny?: readonly string[]): boolean
export function hostPublicFile(
  publicDir: string,
  urlPath: string,
  deny?: readonly string[]
): string | null
export function hostPublicFiles(
  publicDir: string,
  deny?: readonly string[]
): { files: string[]; skipped: string[]; symlinks: string[] }
export function serveHostPublic(options: { webDir: string }): Plugin
export const BUILD_ID_DEFINE: '__RF_BUILD_ID__'
export const BUILD_ID_META: 'rf-build'
export const DEV_BUILD_ID: 'dev'
export function buildId(options: {
  webDir: string
  env?: Record<string, string | undefined>
  now?: Date
}): string
export function buildIdentity(options: {
  webDir: string
  env?: Record<string, string | undefined>
}): Plugin
