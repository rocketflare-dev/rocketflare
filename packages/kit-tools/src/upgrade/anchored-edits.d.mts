/** Hand-written types for `anchored-edits.mjs` (the workspace has no `allowJs`). */

export type AnchoredEditOutcome =
  | { state: 'applied'; text: string }
  | { state: 'present' }
  | { state: 'differs'; why: string }

export interface AnchoredEditContext {
  /** Whether `apps/web/src/app-prompts.ts` exports `appPrompts` once the upgrade is written. */
  appPrompts?: boolean
}

export interface AnchoredEdit {
  id: string
  version: string
  step: RegExp
  files: readonly string[]
  what: string
  apply(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
}

export const ANCHORED_EDITS: readonly AnchoredEdit[]
export function workerFirstInternal(text: string): AnchoredEditOutcome
export function securityGuidePath(text: string): AnchoredEditOutcome
export function kitAiAppPrompts(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
export function kitIntegrationsUnit(text: string): AnchoredEditOutcome
export function integrationsConfigSlice(text: string): AnchoredEditOutcome
