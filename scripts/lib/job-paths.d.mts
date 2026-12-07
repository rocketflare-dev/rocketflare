/** Hand-written types for `job-paths.mjs` (no `allowJs`). */
export type CopyJob = 'renamed' | 'examples-removed' | 'exit' | 'plugins'
export type PathEntry = { glob: string; why: string } | { kitOnly: true; why: string }
export interface JobPathRule {
  proves: string
  run: PathEntry[]
  skip: PathEntry[]
  otherwise: 'run' | 'skip'
}
export interface JobVerdict {
  run: boolean
  reason: string
  matched: string[]
}
export const JOB_PATHS: Readonly<Record<CopyJob, JobPathRule>>
export function kitOnlyGlobs(root: string): string[]
export function jobVerdict(
  job: CopyJob,
  changed: string[] | null,
  options: { kitOnly: string[] }
): JobVerdict
export function jobVerdicts(
  changed: string[] | null,
  options: { kitOnly: string[] }
): Record<CopyJob, JobVerdict>
export function changedFiles(
  base: string | null | undefined,
  head?: string,
  options?: { cwd?: string }
): string[] | null
