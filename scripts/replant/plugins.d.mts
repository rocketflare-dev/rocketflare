/** Hand-written types for `plugins.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Io } from './common.mjs'

export const USAGE: string
export function parsePluginArgs(argv: readonly string[]):
  | { error: string }
  | {
      positional: string[]
      apply: boolean
      check: boolean
      json: boolean
      help: boolean
      sources: string[]
      own: string[]
    }
/** The command: its exit code. */
export function main(argv: readonly string[], io?: Io): Promise<number>
