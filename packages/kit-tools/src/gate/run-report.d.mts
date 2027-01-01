/** Hand-written types for `run-report.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Plugin } from 'vite'

export const RUN_REPORTS_ENV: 'RF_TEST_REPORTS'
/** For a Vitest config's `plugins`: gives `pnpm test` the run's files and tests, and prints nothing. */
export function runReport(): Plugin
export function readRunReports(dir: string): unknown[]
