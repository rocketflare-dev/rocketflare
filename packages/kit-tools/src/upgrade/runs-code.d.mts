/** Hand-written types for `runs-code.mjs` (the workspace has no `allowJs`). */

export interface ScriptChange {
  script: string
  from: string | null
  to: string | null
}

export interface RunsCodeRule {
  id: string
  paths: readonly string[]
  trigger: string
  why: string
  changed?: (before: string | null, after: string | null) => Record<string, unknown> | null
}

export interface RunsCodeEntry {
  path: string
  rule: string
  trigger: string
  scripts?: ScriptChange[]
  build?: { from: string | null; to: string | null }
}

export const RUNS_CODE_RULES: readonly RunsCodeRule[]
export function scriptChanges(before: string | null, after: string | null): ScriptChange[]
export function buildTables(text: string | null): string
export function runsCodeRule(rel: string): RunsCodeRule | null
export function runsCodeEntry(
  rel: string,
  before: string | null,
  after: string | null
): RunsCodeEntry | null
