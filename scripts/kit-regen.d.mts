/** Types for `scripts/kit-regen.mjs`: every generated file of the kit repository, in one pass. */
export interface RegenStep {
  id: string
  /** The command that writes this step's files on its own. */
  command: string
  /** `'packages'`: under `--check`, stale too when an earlier step would change a package file. */
  after?: 'packages'
  /** `[[file, text]]`, relative to `root`: every file the step owns, as it should be. */
  outputs(root: string): Promise<[string, string][]>
}
export const STEPS: readonly RegenStep[]
export function regen(options: {
  root?: string
  check?: boolean
  steps?: readonly RegenStep[]
  log?: (line: string) => void
}): Promise<{ stale: { step: string; file: string }[] }>
