/**
 * Hand-written types for `worker-build-report.mjs` (the workspace has no `allowJs`). Keep in step
 * with the exports there.
 */
import type { Plugin } from 'vite'

/** Where the report is written, relative to the app's folder. */
export const WORKER_BUILD_REPORT: string
/** The kit's never-at-startup list; an app adds to it with `neverAtStartup`. */
export const NEVER_AT_STARTUP: readonly string[]

/** The plugins `.rocketflare.json` at `repoRoot` records `appOwned`, sorted. */
export function appOwnedPluginIds(repoRoot: string): string[]

export function workerBuildReport(options: {
  webDir: string
  banMode?: 'report' | 'fail'
  neverAtStartup?: string[]
}): Plugin
