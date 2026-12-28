/** Hand-written types for `anchored-edits.mjs` (the workspace has no `allowJs`). */

export type AnchoredEditOutcome =
  | { state: 'applied'; text: string }
  | { state: 'present' }
  | { state: 'differs'; why: string }

export interface AnchoredEditContext {
  /** Whether `apps/web/src/app-prompts.ts` exports `appPrompts` once the upgrade is written. */
  appPrompts?: boolean
  /** The file's path in the app, for an edit made in files of two shapes. */
  path?: string
  /** The app's text of the file before the upgrade, for an edit that keeps something of the app's. */
  before?: string
  /** Files the app changed and the release no longer ships: they stay. */
  kept?: ReadonlySet<string>
}

export interface AnchoredEdit {
  id: string
  version: string
  step: RegExp
  files: readonly string[]
  /** It keeps something of the app's: made in a file the upgrade writes whole too. */
  keeps?: boolean
  what: string
  apply(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
}

export const ANCHORED_EDITS: readonly AnchoredEdit[]
export function workerFirstInternal(text: string): AnchoredEditOutcome
export function securityGuidePath(text: string): AnchoredEditOutcome
export function kitAiAppPrompts(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
export function kitIntegrationsUnit(text: string): AnchoredEditOutcome
export function integrationsConfigSlice(text: string): AnchoredEditOutcome
export function featuresDisabledVar(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
export function testkitIntegrationsAlias(text: string): AnchoredEditOutcome
export function ownTenantScopeMode(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
export function ownSearchPage(text: string, ctx?: AnchoredEditContext): AnchoredEditOutcome
