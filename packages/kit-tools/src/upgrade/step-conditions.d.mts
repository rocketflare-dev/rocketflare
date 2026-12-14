/** Hand-written types for `step-conditions.mjs` (the workspace has no `allowJs`). */
export interface StepCondition {
  kind: 'always' | 'info' | 'edited' | 'exists' | 'grep' | 'absent'
  /** The condition as written, after `applies:`. */
  source: string
  path?: string
  glob?: string
  regex?: string
  resolve?: 'take-kit'
}
export const CONDITION_KINDS: readonly string[]
export const RESOLUTIONS: readonly string[]
export function parseCondition(source: string): StepCondition | { error: string }
export function splitStepCondition(stepText: string): {
  text: string
  condition: StepCondition | null
  error: string | null
}
export function stepTexts(section: string | null | undefined): string[]
export function conditionProblems(howToApply: string): string[]
