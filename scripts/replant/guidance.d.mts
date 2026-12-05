/** Hand-written types for `guidance.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): Promise<number>
/** The item text for the copy's own text in a kit skill: not loaded any more, and where it can go. */
export function skillEditReason(skillPath: string, target: string): string
/** The plan's line about installed plugins' guidance written before the plugins step, or null. */
export function pluginGuidanceNote(files: readonly { kind: string; plugin?: string }[]): string | null
