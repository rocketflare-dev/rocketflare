/** Hand-written types for `data-steps.mjs` (the workspace has no `allowJs`). Keep in step with the exports there. */

export interface DataStep {
  id: string
  /** The release whose porting note asks for it. */
  version: string
  /** What it does to the rows, for the report. */
  what: string
  /** The generated statement it belongs to. */
  after: RegExp
  /** The porting note's step it does. */
  step: RegExp
  statements: string[]
}

export const DATA_STEPS: readonly DataStep[]
export function appendDataSteps(sql: string): { sql: string; steps: DataStep[] }
