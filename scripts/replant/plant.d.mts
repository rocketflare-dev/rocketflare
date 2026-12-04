/** Hand-written types for `plant.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): number
export const PLANT_STEPS: readonly string[]
/** The `replanted` record the provenance file carries from the plant on. */
export function replantedRecord(args: {
  from: string
  at: string
  names: { snake: string }
}): { from: string; at: string; legacyRole: string }
/** The provenance file's text with the release's commit and the `replanted` record. */
export function stampProvenance(
  text: string,
  args: { commit: string; replanted: { from: string; at: string; legacyRole: string } }
): string
