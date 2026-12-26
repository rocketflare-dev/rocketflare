/**
 * Hand-written types for `ui-build-report.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */
import type { Plugin } from 'vite'

/** Where the report is written, relative to the app's folder. */
export const UI_BUILD_REPORT: string

/**
 * A ceiling on what a set of loaded files may weigh: their count (the plugins' own chunk left
 * out) and the gzip bytes of the app's and the kit's JavaScript among them. Either may be left
 * out. A ceiling crossed only warns (`check-ui-bundle.mjs`), in the kit repository too.
 */
export interface UiBudget {
  files?: number
  jsGzipBytes?: number
}

/** A signed-in view: the app-relative modules whose lazy imports it loads, and its ceiling. */
export interface UiViewBudget extends UiBudget {
  modules: string[]
}

/**
 * The build's report (`dist/ui-build.json`), and the app's theme list written onto `index.html`
 * in dev and in the build (`src/ui/themes.ts`, `./theme-list.mjs`). It also dedupes the database
 * drivers beside the app's own `resolve.dedupe`, and fails a build whose Worker bundles a driver
 * other than the copy the app resolves (`./driver-dedupe.mjs`), and gives the Worker
 * pino's browser build.
 */
export function uiBuildReport(options: {
  webDir: string
  startUp?: UiBudget
  views?: Record<string, UiViewBudget>
  /**
   * Libraries (package names) no file `index.html` loads may carry, beside the kit's own
   * (`recharts`, `drizzle-cube`, `react-markdown`). Chunk discipline: a warning in an app.
   */
  eagerForbidden?: string[]
}): Plugin
