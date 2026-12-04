/** Types for `kit-guard-rules.mjs` (no `allowJs`). */
export type GuardTier = 'generated' | 'sealed' | 'open' | 'steer'
export interface GuardRule {
  id: string
  tier: GuardTier
  paths: string[]
  why: string
  /** steer: the seam to reach for first (or a plain "there is no seam"). */
  instead?: string
  /** generated: the command that regenerates the file. */
  regenerate?: string
}
/** The seam advice the sealed refusal quotes for a path inside a package. */
export interface SeamAdvice {
  id: string
  paths: string[]
  instead: string
}
export const SEALED_PACKAGE_GLOBS: readonly string[]
export const GUARD_RULES: GuardRule[]
export const TIER_ORDER: GuardTier[]
export const SEAM_ADVICE: SeamAdvice[]
