/** Hand-written types for `carry-names.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const OLD_CONFIG: string
export const OLD_HASH: string
export const CLI_PACKAGE: string
export const CLI_TS: string
export function cliConfigNames(text: string): { envPrefix: string | null; configDir: string | null }
export function binName(text: string): string | null
type Texts = Record<string, string | null | undefined>
export function carryNames(args: { old: Texts; pin: Texts; now: Texts }): {
  files: Record<string, string>
  names: Record<string, string>
  leftovers: Leftover[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
