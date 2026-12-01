/**
 * Hand-written types for `ui-build-report.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */
import type { Plugin } from 'vite'

/** Where the report is written, relative to the app's folder. */
export const UI_BUILD_REPORT: string

/** A ceiling on what a set of loaded files may weigh. */
export interface UiBudget {
  files: number
  gzipBytes: number
}

/** A signed-in view: the app-relative modules whose lazy imports it loads, and its ceiling. */
export interface UiViewBudget extends UiBudget {
  modules: string[]
}

export function uiBuildReport(options: {
  webDir: string
  startUp?: UiBudget
  views?: Record<string, UiViewBudget>
}): Plugin
