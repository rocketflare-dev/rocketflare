/** Types for `kit-guard-lib.mjs` (no `allowJs`); `packages/kit-tools/tests/config/kit-guard-lib.test.ts` typechecks against this. */
import type { GuardRule, GuardTier, SeamAdvice } from './internal/kit-guard-rules.d.mts'
import type { UiFinding } from '../design/ui-lint.d.mts'

/** The slice of `.rocketflare.json` the guard reads. */
export interface GuardManifest {
  app?: unknown
  kit?: { repo?: string | null } | null
  guard?: { enabled?: boolean } | null
  surfaces?: Array<{ kind?: string; paths?: string[] }>
}
export interface GuardSettings {
  lint: boolean
  core: boolean
}
export interface GuardState {
  v: number
  steered: string[]
  post: Record<string, string>
  stopBlocked: string[]
  reflexAsked: string[]
}
export interface PorcelainChange {
  status: string
  path: string
}

export function guardSettings(
  manifest: GuardManifest | null,
  env?: Record<string, string | undefined>
): GuardSettings
export function toRepoPath(roots: string | readonly string[], filePath: unknown): string | null
export function classifyGuardPath(
  rel: string,
  manifest?: GuardManifest | null,
  rules?: readonly GuardRule[]
): { tier: GuardTier; rule: GuardRule | null }
export function sealedPieceOf(rel: string): { id: string; file: string } | null
export function seamAdviceFor(rel: string, advice?: readonly SeamAdvice[]): SeamAdvice | null
export const RETRY_LINE: string
/** `pnpm test --kit <id>`: a package's own tests over this app (the gate never runs them). */
export function packageTestCommand(id: string): string
/** The once-per-path note beside the first edit to a kit or plugin package file (never a refusal). */
export function packageNote(rel: string, options?: { repo?: string | null }): string
export function steerGuidance(
  rule: GuardRule,
  rel: string,
  options?: { repo?: string | null }
): string
export function generatedReason(rule: GuardRule, rel: string): string
export function sessionStartText(settings: { core: boolean }): string
export function postToolText(rel: string, findings: readonly UiFinding[]): string | null
export function normaliseState(raw: unknown): GuardState
export function stateName(sessionId: unknown): string
export function fingerprint(items: readonly string[]): string
export function parsePorcelain(text: unknown): PorcelainChange[]
export function coreStopProblems(
  changes: readonly PorcelainChange[],
  manifest: GuardManifest | null
): { notice: string | null; noticeKeys: string[] }
export function preToolDecision(input: {
  rel: string | null
  manifest: GuardManifest | null
  state: unknown
  settings: GuardSettings
  exists: boolean
}): {
  decision:
    | { kind: 'deny'; reason: string; context?: undefined; steer?: true }
    | { kind: 'note'; context: string; reason?: undefined; steer?: true }
    | null
  state: GuardState
}
export function postToolDecision(input: {
  rel: string | null
  findings: readonly UiFinding[]
  state: unknown
  settings: GuardSettings
}): { context: string | null; state: GuardState }
export function stopDecision(input: {
  changes: readonly PorcelainChange[]
  manifest: GuardManifest | null
  findings: readonly UiFinding[]
  state: unknown
  settings: GuardSettings
  stopHookActive: boolean
}): { block: string | null; notice: string | null; state: GuardState }
export function denyOutput(reason: string): string
export function guideOutput(event: string, context: string): string
export function blockOutput(reason: string): string
export function noticeOutput(text: string): string
