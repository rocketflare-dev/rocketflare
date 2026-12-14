/** Hand-written types for `upgrade-report.mjs` (the workspace has no `allowJs`). */
import type { UpgradePlan } from './upgrade-plan.mjs'

export interface RunInfo {
  summary: string
  resume?: string | null
  commands: { id: string; command: string; status: string }[]
  installed: boolean
  testDatabase?: string
}

export const UNDO: string
export const AUTHENTICATION: string
export const RUNS_CODE_HEADING: string
export const RUNS_CODE_INTRO: string
export const PLUGINS_HEADING: string
export const PLUGINS_INTRO: string
export function pluginLines(plan: Pick<UpgradePlan, 'plugins' | 'to'>): string[]
export function runsCodeLines(
  entries: UpgradePlan['runsCode'],
  at?: (path: string) => string
): string[]
/** Clean merges checked by line count alone, grouped by why: `[why, paths]`. */
export function lineCountGroups(entries: { path: string; why: string }[]): [string, string[]][]
export function howToApplyLines(note: UpgradePlan['notes'][number]): string[]
export function reportJson(plan: UpgradePlan, extra?: Record<string, unknown>): Record<string, unknown>
export function reportMarkdown(plan: UpgradePlan, options: { diffDir: string; run?: RunInfo | null }): string
export function writeReport(
  workDir: string,
  plan: UpgradePlan,
  options?: { run?: RunInfo | null; rootRel?: string }
): { md: string; json: string }
