/** Hand-written types for `check.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): number
export interface CheckResult {
  id: string
  ok: boolean
  text: string
  ways: string[]
}
/** Every check in order; `stage.dir` must be dropped by the caller (`dropStage`). */
export function runChecks(options: {
  copy: string
  to: string
  kit: string
  branch: string
  worktree?: string | null
  main: string
  workDir?: string
  fetch?: boolean
}): { results: CheckResult[]; notes: string[]; stage: { dir: string } | null; worktree?: string }
/** The examples 1.0 brings that the copy does not have, and the ones it kept that 1.x copies in. */
export function examplesToRemove(
  releaseManifest: unknown,
  copy: unknown,
  ref: string
): { remove: string[]; keep: string[]; add: string[] }
