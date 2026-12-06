/** Hand-written types for `plugins-job.mjs` (no `allowJs`). */
export const PLUGINS_JOB_PATHS: readonly string[]
export interface PluginsJobVerdict {
  run: boolean
  reason: string
  matched: string[]
}
export function pluginsJobVerdict(changed: string[] | null): PluginsJobVerdict
export function changedFiles(
  base: string | null | undefined,
  head?: string,
  options?: { cwd?: string }
): string[] | null
