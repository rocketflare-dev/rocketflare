/** Hand-written types for `carry-brand.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { Leftover } from './carry-lib.mjs'

export const OLD: Readonly<Record<string, string>>
export const NEW: Readonly<Record<string, string>>
export const PUBLIC: readonly string[]
/** The doc comment right before `at` in `text`, or null. */
export function docCommentBefore(
  text: string,
  at: number
): { start: number; end: number; text: string } | null
/** The carried mark's doc comment when the app wrote none of its own. */
export const NEUTRAL_MARK_COMMENT: string
export function brandValues(kind: string, file: string, text: string): any
export function setObjectStrings(
  file: string,
  text: string,
  constName: string,
  values: Record<string, string>
): { text: string; changed: string[]; missing: string[] }
type Texts = Record<string, string | null | undefined>
/** The app's production toml (`apps/web/wrangler.toml`). */
export const APP_TOML: string
/** The sign-in panel's values the app's toml [vars] changed from the kit's at the pin: APP_TAGLINE, LOGIN_PANEL_ART. */
export function brandVars(
  tomlText: string | null | undefined,
  pinToml?: string | null
): {
  tagline?: string
  loginPanelArt?: 'rocket' | 'type' | 'none'
}
export function carryBrand(args: {
  old: Texts
  pin: Texts
  now: Texts
  slug: string
  vars?: { tagline?: string; loginPanelArt?: string }
}): {
  files: Record<string, string>
  values: Record<string, string>
  leftovers: Leftover[]
  notes: string[]
}
export interface CarrySeam {
  id: string
  title: string
  run(ctx: any): { writes: any[]; leftovers: Leftover[]; notes: string[]; covers: string[] }
}
export const seam: CarrySeam
