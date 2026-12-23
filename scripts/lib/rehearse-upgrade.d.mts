/** Hand-written types for `rehearse-upgrade.mjs`. Keep in step with the exports there. */

/** The rehearsal's figures from one upgrade report. */
export interface ReportMetrics {
  status: string | null
  from: string | null
  to: string | null
  refusals: number
  porting: { ungated: number; gated: number; steps: Record<string, number>; warnings: number }
  conflicts: string[]
  conflictKept: string[]
  packagesMerged: number
  scaffoldMerged: string[]
  scaffoldSuggestions: string[]
  takeKit: string[]
  items: number
  itemsByKind: Record<string, number>
}

/** One app's rehearsal. */
export interface AppRehearsal {
  name: string
  app: string
  head: string | null
  plan: ReportMetrics | null
  applied: ReportMetrics | null
  gate: { code: number; failures: string[] } | null
  error: string | null
  logs?: Record<string, string>
}

/** A whole run, as written to `rehearsal.json`. */
export interface Rehearsal {
  version: string
  from: string | null
  startedAt: string
  finishedAt?: string
  kit: { dir: string; version?: string; sha: string | null; built: boolean; commit?: string }
  options?: { gate: boolean; apply: boolean; keep: boolean }
  apps: AppRehearsal[]
}

export interface CheckoutState {
  head: string
  branch: string
  status: string
  refs: string
}

export const SKIP_REASON: string
export function outRefusal(out: string, options: { kitRoot: string; apps: string[] }): string | null
export function scratchReleaseSteps(options: {
  version: string
  date: string
}): { cmd: string; args: string[] }[]
export function buildScratchRelease(options: {
  kitRoot: string
  dir: string
  version: string
  date: string
  env?: NodeJS.ProcessEnv
  say?: (line: string) => void
}): { dir: string; version: string; sha: string; commit: string }
export function givenRelease(
  dir: string,
  version: string
): { dir: string; version: string; sha: string; commit: string; built: false }
export function checkoutState(app: string): CheckoutState
export function appSpec(
  arg: string,
  options?: { isDir?: (p: string) => boolean }
): { app: string; ref: string }
export function envPairs(list?: readonly string[]): Record<string, string>
export function refCommit(app: string, ref?: string): string
export function addWorktree(app: string, dir: string, ref?: string): string
export function removeWorktree(app: string, dir: string): void
export function stripConditions(text: string): string
/** A report.json as written (the plan's fields, read loosely). */
export type Report = Record<string, unknown>
export function takenFrom(report: Report): (rel: string) => 'written' | 'kit' | 'merged' | false
export function reportMetrics(report: Report): ReportMetrics
export function readReport(checkout: string, version: string): Report | null
export function gateFailures(text: string): string[]
export function summaryMarkdown(run: Rehearsal): string
