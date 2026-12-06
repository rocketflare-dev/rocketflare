/** Hand-written types for `carry-dev-vars.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const EXAMPLE: string
export const DEV_VARS: string
export const COMPOSE_TEST: string
export const ENV_TEST: string
export function envKeys(text: string): string[]
/** The keys a plugin manifest declares in `vars` (`key`, or `name`). */
export function manifestVarKeys(text: string | null | undefined): string[]
/** The `[vars]` keys of a toml text (none when it is absent or does not parse). */
export function tomlVarKeys(text: string | null | undefined): string[]
/** Per test file, whether the app changed only its test ports there; empty when it kept the kit's. */
export function onlyTestPorts(texts: {
  old: Record<string, string | null>
  pin: Record<string, string | null>
}): Record<string, boolean>
/** The app's test ports onto 1.0's compose file and `.env.test`. */
export function carryTestPorts(texts: {
  old: Record<string, string | null>
  pin: Record<string, string | null>
  now: Record<string, string | null>
}): {
  map: Record<string, number>
  writes: { path: string; text: string; format: false }[]
  onlyPorts: Record<string, boolean>
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
