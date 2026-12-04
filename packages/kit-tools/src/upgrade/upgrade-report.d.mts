/** Hand-written types for `upgrade-report.mjs` (the workspace has no `allowJs`). */
import type { UpgradePlan } from './upgrade-plan.mjs'

export interface RunInfo {
  summary: string
  resume?: string | null
  commands: { id: string; command: string; status: string }[]
  installed: boolean
}

export const UNDO: string
export const AUTHENTICATION: string
export function reportJson(plan: UpgradePlan, extra?: Record<string, unknown>): Record<string, unknown>
export function reportMarkdown(plan: UpgradePlan, options: { diffDir: string; run?: RunInfo | null }): string
export function writeReport(
  workDir: string,
  plan: UpgradePlan,
  options?: { run?: RunInfo | null; rootRel?: string }
): { md: string; json: string }
